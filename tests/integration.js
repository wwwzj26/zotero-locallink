const z = Services.wm.getMostRecentWindow("navigator:browser").Zotero;
await z.uiReadyPromise;
const wait = async (condition, label, timeout = 14000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await condition();
    if (result) return result;
    await z.Promise.delay(100);
  }
  throw new Error(label + " | " + JSON.stringify(z.LocalLink?.log));
};
const app = await wait(() => z.LocalLink?.ready && z.LocalLink, "LocalLink startup");
const main = z.getMainWindow();
const test = [];
const assert = (condition, label) => {
  if (!condition) throw new Error(label);
  test.push(label);
  z.debug("LocalLink test passed: " + label);
};
const dataPath = () => PathUtils.join(values[0], "ids.json");
if (values[1]) {
  const ids = await IOUtils.readJSON(dataPath());
  assert(app.index.docs.get(ids.aPDF)?.status === "parsed", "restart: PDF cache loaded without reparsing");
  assert(app.index.links(ids.a, "outgoing").some(link => link.id === ids.b), "restart: directed citation restored");
  if (ids.hierarchy) {
    await main.ZoteroPane.collectionsView.selectCollection(ids.hierarchy.collection);
    await wait(() => app.hierarchy.visible && app.hierarchy.scopeKey === ids.hierarchy.scopeKey &&
      app.hierarchy.rows.some(row => row.key === ids.hierarchy.path), "restart: hierarchy and category expansion restored");
    assert(app.hierarchy.hierarchyMode.getAttribute("aria-pressed") === "true" &&
      app.hierarchy.listMode.getAttribute("aria-pressed") === "false", "restart: mode selection restored on the buttons");
    if (ids.hierarchy.piece) {
      assert(app.hierarchy.rowByKey.has(ids.hierarchy.piece), "restart: inline attachment expansion restored");
    }
    assert(app.hierarchy.graph.pinned.has(ids.hierarchy.pinned), "restart: pinned core item restored");
    const ui = ids.hierarchy.ui;
    if (ui) {
      await wait(() => {
        const headings = [...app.hierarchy.columnHeader.children];
        const year = headings.find(heading => heading.dataset.column === "year");
        return app.hierarchy.pinTitleControl.getAttribute("aria-pressed") === "true" && year &&
          Math.abs(year.getBoundingClientRect().width - ui.width) < 1 &&
          !headings.some(heading => heading.dataset.column === ui.hidden) &&
          headings.map(heading => heading.dataset.column).filter(key => ui.order.includes(key)).join() === ui.order.join();
      }, "restart restores width, order, hidden columns, and pinned title preference");
      test.push("restart: column layout and title pin restored");
    }
    test.push("restart: hierarchy mode, category and expansion restored");
  }
  const manager = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager;
  await (await manager.getAddonByID("locallink@zotero-local")).uninstall();
  await wait(() => !z.LocalLink, "uninstall releases plugin instance");
  await wait(() => !main.document.getElementById("locallink-hierarchy-switch"), "uninstall clears hierarchy controls");
  assert((await z.Items.getAsync(ids.a)).isRegularItem(), "uninstall: test library remains accessible");
  return { test, logs: app.log };
}
z.setOffline?.();
Services.io.offline = true;
assert(Services.io.offline, "actual Gecko offline mode active");
const add = async (title, author, year, doi) => {
  const item = new z.Item("journalArticle");
  item.libraryID = z.Libraries.userLibraryID;
  item.setField("title", title);
  item.setCreators([{ firstName: "R.", lastName: author, creatorType: "author" }]);
  if (year) item.setField("date", String(year));
  if (doi) item.setField("DOI", doi);
  await item.saveTx();
  return item;
};
const attach = async (parent, name) => z.Attachments.importFromFile({
  file: PathUtils.join(values[0], name), parentItemID: parent.id
});
const a = await add("Example source with numbered references", "Example", 2022);
const b = await add("Vibrotactile controls in vehicle cabins", "Silva", 2019, "10.1234/silva");
const aPDF = await attach(a, "numbered.pdf");
const bPDF = await attach(b, "target.pdf");
const unnumbered = await add("Example source with unnumbered references", "Example", 2023);
const unnumberedPDF = await attach(unnumbered, "unnumbered.pdf");
const outside = await add("Outside article", "Outside", 2023, "10.1234/outside");
const blank = await add("Image-only stand-in", "Example", 2022);
const blankPDF = await attach(blank, "blank.pdf");
const noisy = await add("Feedback for driving displays", "Unrelated", 2022);
await wait(() => app.index.items.get(a.id)?.pdfIDs.includes(aPDF.id), "initial attachment indexed");
app.resume(); app.enqueue([a.id, unnumbered.id, blank.id], true, true);
await wait(() => [aPDF.id, unnumberedPDF.id, blankPDF.id].every(id => app.index.docs.has(id)), "PDF extraction", 26000);
assert(app.index.docs.get(aPDF.id).refs.length === 3, "numbered references and appendix boundary");
assert(app.index.docs.get(unnumberedPDF.id).refs.length === 2, "unnumbered references");
assert(app.index.docs.get(blankPDF.id).status === "ocr-required", "PDF without text safely flagged");
assert(app.index.links(a.id, "outgoing").length === 1 && app.index.links(a.id, "outgoing")[0].id === b.id,
  "only real citation linked; body DOI and similar title excluded");
assert(app.index.links(b.id, "incoming").some(link => link.id === a.id), "reverse index");
assert(app.index.links(unnumbered.id, "outgoing").some(link => link.id === b.id), "exact title with no PDF DOI");
await main.ZoteroPane.selectItem(a.id);
await wait(() => main.document.querySelector('[data-locallink-direction="outgoing"]')?.querySelector(`[data-locallink-item="${b.id}"]`),
  "outgoing sidebar UI");
await main.ZoteroPane.selectItem(b.id);
await wait(() => main.document.querySelector('[data-locallink-direction="incoming"]')?.querySelector(`[data-locallink-item="${a.id}"]`),
  "incoming sidebar UI");
test.push("both directions shown in actual Zotero Item Pane");

const reader = await z.Reader.open(aPDF.id);
const overlay = await wait(() => app.reader.sessions.get(reader)?.views?.values().next().value, "reader attached");
function count(id) { return overlay.doc.querySelectorAll(`[data-locallink-target="${id}"]`).length; }
await wait(() => count(b.id) >= 2, "multi-line PDF marks render");
assert(!count(outside.id) && !count(noisy.id) && new Set([...overlay.doc.querySelectorAll("[data-locallink-target]")].map(mark => mark.dataset.locallinkTarget)).size === 1,
  "only the enrolled reference produces reader marks");
let target = overlay.doc.querySelector(`[data-locallink-target="${b.id}"]`);
target.scrollIntoView({ block: "center", inline: "center" });
await z.Promise.delay(250);
target = overlay.doc.querySelector(`[data-locallink-target="${b.id}"]`);
const region = target.getBoundingClientRect();
const x = region.left + region.width / 2, y = region.top + region.height / 2;
assert(region.width > 10 && region.height > 4, "highlight has a measurable text rectangle");
const page = target.closest(".page");
assert(overlay.hit({ target: page, clientX: x, clientY: y }) === b.id,
  "coordinate hit test resolves the expected target: " + JSON.stringify({
    pointer: overlay.inPointerMode(), page: page.getAttribute("data-page-number"),
    selected: overlay.doc.getSelection()?.toString().length, layers: [...overlay.layers.keys()]
  }));
const destination = overlay.doc.elementFromPoint(x, y);
if (page.contains(destination) && overlay.win.windowUtils) {
  overlay.win.windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
  overlay.win.windowUtils.sendMouseEvent("mouseup", x, y, 0, 1, 0);
  test.push("real reader mouse events dispatched through Gecko");
} else {
  for (const type of ["mousedown", "click"]) page.dispatchEvent(new overlay.win.MouseEvent(type,
    { clientX: x, clientY: y, bubbles: true, button: 0, detail: 1 }));
  assert(Math.abs(overlay.down?.[0] - x) < 1, "the isolated reader received its delegated pointer event");
}
const bReader = await wait(() => z.Reader._readers.find(candidate => candidate.itemID === bPDF.id), "click opens referenced PDF");
test.push("click opens referenced PDF");
await app.openItem(b.id, true);
assert(z.Reader._readers.filter(candidate => candidate.itemID === bPDF.id && !candidate._isTabClosed).length === 1,
  "navigation reuses existing target tab");
main.Zotero_Tabs.select(reader.tabID);

const c = await add("Feedback for a driving display", "Chen", 2021, "10.1234/chen");
await wait(() => app.index.links(a.id, "outgoing").some(link => link.id === c.id), "new Zotero record auto matches");
await wait(() => count(c.id) > 0, "open tab updates after import");
test.push("open tab updates after library import");
await app.openItem(c.id, true);
await wait(() => main.ZoteroPane.getSelectedItems().some(item => item.id === c.id), "no PDF falls back to selecting the item");
test.push("no PDF falls back to selecting the item");
main.Zotero_Tabs.select(reader.tabID);
c.deleted = true;
await c.saveTx();
await wait(() => !app.index.links(a.id, "outgoing").some(link => link.id === c.id) && !count(c.id), "trash removes match and reader layer");
test.push("trash removes match and reader layer");

b.setField("DOI", "10.1234/replacement");
await b.saveTx();
await wait(() => !app.index.links(a.id, "outgoing").some(link => link.id === b.id) && !count(b.id),
  "editing a DOI removes the previous match");
b.setField("DOI", "10.1234/silva");
await b.saveTx();
await wait(() => app.index.links(a.id, "outgoing").some(link => link.id === b.id) && count(b.id),
  "restoring a DOI restores the previous match");
test.push("metadata edits rematch the already-open PDF");

const viewer = overlay.viewer.pdfViewer;
viewer.currentScaleValue = "1.25";
await wait(() => {
  const mark = overlay.doc.querySelector(`[data-locallink-target="${b.id}"]`);
  return mark && Math.abs(mark.getBoundingClientRect().width - region.width) > 5;
}, "zoom repositions highlights");
viewer.pagesRotation = 90;
await wait(() => {
  const mark = overlay.doc.querySelector(`[data-locallink-target="${b.id}"]`);
  const bounds = mark?.getBoundingClientRect();
  return bounds && bounds.height > bounds.width;
}, "rotation repositions highlights");
viewer.pagesRotation = 0;
test.push("reader zoom and 90-degree rotation");

await z.Utilities.Internal.openPreferences("locallink-settings");
const preferenceWindow = await wait(() => {
  const windows = Services.wm.getEnumerator(null);
  while (windows.hasMoreElements()) {
    const win = windows.getNext();
    if (win.document?.getElementById("locallink-status")) return win;
  }
}, "LocalLink preferences pane rendered");
const status = preferenceWindow.document.getElementById("locallink-status");
await wait(() => status.textContent.includes("已缓存"), "preferences bound to real scan status");
assert(preferenceWindow.document.getElementById("locallink-concurrency") !== null, "settings exposes parser concurrency");
preferenceWindow.close();

// Keep an unrelated manual relationship in place while testing native synchronization.
a.addRelatedItem(outside);
await a.saveTx();
let checkStyleGraph;
if (values[2]) {
  const container = await wait(() => main.document.getElementById("graph"), "Style graph container");
  const renderer = await wait(() => Cu.waiveXrays(container.querySelector("iframe").contentWindow)?.renderer, "Style graph renderer");
  const button = await wait(() => main.document.querySelector("#zoterostyle[tooltiptext='Graph View']"), "Style graph toolbar");
  main.Zotero_Tabs.select("zotero-pane");
  if (container.style.display === "none") button.click();
  await wait(() => container.getBoundingClientRect().width > 0, "Style graph opened");
  await main.ZoteroPane.selectItem(a.id);
  await wait(() => [a, b].every(item => main.ZoteroPane.getSortedItems().some(row => row.id === item.id)), "Style items visible");
  const graphErrors = [];
  const refresh = async () => {
    try {
      await z.ZoteroStyle.api.refreshGraphView();
    } catch (error) {
      if (!String(error).includes("node.text is undefined")) throw error;
      graphErrors.push(String(error));
    }
  };
  const edge = (source, target) => renderer.links.find(link => Number(link.source.id) === source && Number(link.target.id) === target);
  await refresh();
  assert(renderer.nodeLookup[a.id] && renderer.nodeLookup[b.id] && !edge(a.id, b.id) && !edge(b.id, a.id),
    "Style graph contains the nodes without a citation edge before sync");
  checkStyleGraph = async () => {
    await refresh();
    await wait(() => edge(a.id, b.id) && edge(b.id, a.id), "Style graph reads both sides of the synced relation");
    await wait(() => edge(a.id, b.id)?.line?.visible || edge(b.id, a.id)?.line?.visible, "Style graph edge is visible");
    test.push({ styleGraph: "native relation rendered as a visible edge", graphErrors });
  };
}
app.setSetting("sync", true);
await wait(() => a.relatedItems.includes(b.key) && b.relatedItems.includes(a.key), "Zotero native relation saved in both directions");
test.push("native relation was saved in both directions");
await checkStyleGraph?.();
assert(a.relatedItems.includes(outside.key), "manual native relation preserved");
await wait(async () => {
  if (!await IOUtils.exists(app.ownershipFile)) return false;
  return (await IOUtils.readJSON(app.ownershipFile)).owned.some(([, pair]) => pair.source === a.key && pair.target === b.key);
}, "ownership ledger written");
test.push("ownership ledger written");
app.setSetting("sync", false);
await app.save();
await IOUtils.writeJSON(dataPath(), { a: a.id, aPDF: aPDF.id, b: b.id });

const manager = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager;
const style = await manager.getAddonByID("zoterostyle@polygon.org");
const addon = await manager.getAddonByID("locallink@zotero-local");
if (style) assert(style.isActive && addon.isActive, "LocalLink and Ethereal Style enabled simultaneously");
const originalConfirm = main.confirm;
try {
  main.confirm = () => true;
  await app.undoNative([a.id]);
} finally { main.confirm = originalConfirm; }
assert(!a.relatedItems.includes(b.key) && !b.relatedItems.includes(a.key) && a.relatedItems.includes(outside.key),
  "undo removes only the plugin-owned relation from both directions");
main.Zotero_Tabs.select("zotero-pane");
await exerciseModeSwitch({ app, main, wait, assert, work: values[0] });
const hierarchy = await exerciseHierarchy({ z, app, main, wait, assert, test, add, attach, reader });
await IOUtils.writeJSON(dataPath(), { a: a.id, aPDF: aPDF.id, b: b.id, hierarchy });
await addon.disable();
await wait(() => !z.LocalLink && !overlay.doc.querySelector(".locallink-reference-layer")
  && !main.document.getElementById("locallink-hierarchy-switch")
  && main.getComputedStyle(main.document.getElementById("zotero-items-tree")).visibility === "visible",
  "disable clears hierarchy controls and cleans reader UI");
test.push("disable cleans reader UI");
test.push("disable restores native item tree");
assert(a.relatedItems.includes(outside.key), "disable retains user's native relationship");
await addon.enable();
await wait(() => z.LocalLink?.ready, "re-enable");
z.LocalLink.setSetting("background", false);
await z.LocalLink.save();
return { test, logs: z.LocalLink.log, style: style?.version };
