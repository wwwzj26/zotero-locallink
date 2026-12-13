async function exerciseHierarchy({ z, app, main, wait, assert, test, add, attach }) {
  main.Zotero_Tabs.select("zotero-pane");
  const pane = main.ZoteroPane;
  const view = app.hierarchy;
  const native = main.document.getElementById("zotero-items-tree");
  const newCol = async name => {
    const collection = new z.Collection({ name, libraryID: z.Libraries.userLibraryID });
    await collection.saveTx();
    return collection;
  };
  const first = await newCol("LocalLink Hierarchy Main");
  const other = await newCol("LocalLink Hierarchy Other");
  const addTo = async (letter, collection) => {
    const suffix = letter === "c" ? " TungstenUnique" : "";
    const item = await add("LL Hierarchy " + letter.toUpperCase() + suffix, "Researcher", 2020, "10.5555/ll-" + letter);
    item.addToCollection(collection.id);
    await item.saveTx();
    return item;
  };
  const inCategory = async collection => {
    await pane.collectionsView.selectCollection(collection.id);
    await wait(() => pane.itemsView.collectionTreeRows[0]?.ref?.id === collection.id, "switch native collection");
  };
  const node = (...items) => view.rows?.find(row => row.key === items.map(item => item.id).join("/"));
  const rendered = row => row && view.canvas.querySelector(`[data-path="${row.key}"]`);
  const piece = (parent, item) => view.rowByKey?.get(parent.key + "/piece-" + item.id);
  const clip = (...items) => rendered(node(...items))?.querySelector(".ll-pieces");
  const set = (control, value) => {
    control.value = value;
    control.dispatchEvent(new main.Event("change", { bubbles: true }));
  };
  const a = await addTo("a", first);
  const aPDF = await attach(a, "hierarchy-a.pdf");
  const c = await addTo("c", first);
  const j = await addTo("j", first);
  const q = await addTo("q", other);
  const qPDF = await attach(q, "hierarchy-q.pdf");
  await inCategory(first);
  await wait(() => app.index.docs.has(aPDF.id) && app.index.docs.has(qPDF.id), "background parsed hierarchy fixtures");
  view.hierarchyMode.click();
  await wait(() => view.visible && node(a) && node(c) && node(j) && rendered(node(j)), "isolated and uncited items are roots in live view");
  test.push("unrelated items are roots");
  assert(main.getComputedStyle(native).visibility === "hidden" && view.panel.getBoundingClientRect().width > 0,
    "separate tree occupies the actual central pane");
  assert(!node(q), "default scope excludes a different collection");
  assert(!view.rows.some(row => row.depth > 1), "a not-yet-imported citation has no placeholder");
  assert(clip(j)?.disabled && clip(j).textContent === "0", "paper with no children shows a disabled zero count");
  set(view.depthControl, "all");

  const b = await addTo("b", first);
  await wait(() => node(a, b), "late Zotero import places the cited item under its citer");
  assert(!node(b) && node(a, b).depth === 2, "A cites B, which appears at depth two");
  const bPDF = await attach(b, "hierarchy-b.pdf");
  await wait(() => node(a, b, c), "new PDF is parsed and produces the third level");
  assert(node(a, b, c).depth === 3, "B cites C, forming the third level");
  await wait(() => rendered(node(a, b, c)), "third-level row rendered");
  const boxA = rendered(node(a)).querySelector(".ll-title").getBoundingClientRect();
  const boxC = rendered(node(a, b, c)).querySelector(".ll-title").getBoundingClientRect();
  assert(boxC.left > boxA.left + 20, "visual indent aligns with hierarchy depth");
  rendered(node(a, b, c)).querySelector(".ll-title").click();
  await wait(() => pane.itemPane.data[0]?.id === c.id, "clicking deep row selects real Zotero item");
  assert(pane.getSelectedItems()[0]?.id === c.id, "selected citation is the actual native item");
  await wait(() => main.document.querySelector(`[data-locallink-direction="incoming"] [data-locallink-item="${b.id}"]`),
    "real native sidebar keeps LocalLink incoming list");
  rendered(node(a, b)).querySelector(".ll-title").dispatchEvent(new main.MouseEvent("dblclick", { bubbles: true }));
  await wait(() => z.Reader._readers.some(r => r.itemID === bPDF.id), "double click opens the cited item's own PDF");
  test.push("double click opens the cited item's own PDF");
  main.Zotero_Tabs.select("zotero-pane");
  const bNote = new z.Item("note");
  bNote.libraryID = b.libraryID;
  bNote.parentID = b.id;
  bNote.setNote("<p>LocalLink hierarchy test note</p>");
  await bNote.saveTx();
  await wait(() => clip(a, b)?.textContent === "2", "paperclip count includes the real PDF and note");
  assert(!piece(node(a, b), bPDF), "own children are collapsed by default");
  clip(a).click();
  clip(a, b).click();
  await wait(() => rendered(piece(node(a), aPDF)) && rendered(piece(node(a, b), bNote)), "paperclip expands children at both levels");
  const beforeC = () => view.rows.slice(view.rows.indexOf(node(a, b)) + 1, view.rows.indexOf(node(a, b, c)));
  assert(beforeC().map(row => row.id).join() === [bPDF.id, bNote.id].join() &&
    beforeC().every(row => row.depth === 3 && row.parentID === b.id),
  "native child rows appear directly under their own paper before its citations");
  assert(rendered(piece(node(a, b), bPDF)).querySelector(".icon-item-type").dataset.itemType === "attachmentPDF" &&
    rendered(piece(node(a, b), bNote)).querySelector(".icon-item-type").dataset.itemType === "note",
  "child entries use Zotero PDF and note icons");
  rendered(node(a, b)).querySelector(".ll-expand").click();
  assert(!node(a, b, c) && piece(node(a, b), bPDF), "folding citations leaves the paper's own children open");
  await wait(() => rendered(node(a, b)).getAttribute("aria-expanded") === "false", "citation arrow collapsed");
  rendered(node(a, b)).querySelector(".ll-expand").click();
  await wait(() => rendered(node(a, b, c)), "citations expanded again");
  clip(a, b).click();
  assert(node(a, b, c) && !piece(node(a, b), bPDF) && piece(node(a), aPDF),
    "folding own children leaves citations and another paper's children open");
  await wait(() => clip(a, b)?.getAttribute("aria-expanded") === "false", "paperclip collapsed");
  clip(a, b).click();

  const translated = await attach(b, "target.pdf");
  translated.setField("title", "中文译版");
  await translated.saveTx();
  const textAttachment = await attach(b, "hierarchy-extra.txt");
  await wait(() => clip(a, b)?.textContent === "4" && rendered(piece(node(a, b), translated)) &&
    rendered(piece(node(a, b), textAttachment)), "adding a translated PDF and an ordinary file updates the open branch");
  assert(beforeC().length === 4, "all own attachments and notes precede citations");
  translated.setField("title", "中文译版（修订）");
  await translated.saveTx();
  assert(await translated.renameAttachmentFile("translated-renamed.pdf"), "fixture PDF renamed through Zotero");
  await wait(() => {
    const row = rendered(piece(node(a, b), translated));
    return row?.textContent.includes("中文译版（修订）") && row.textContent.includes("translated-renamed.pdf");
  }, "attachment title and filename refresh in-place");

  let translatedRow = rendered(piece(node(a, b), translated));
  translatedRow.querySelector(".ll-title").click();
  await wait(() => pane.getSelectedItems()[0]?.id === translated.id && pane.itemPane.data[0]?.id === translated.id,
    "attachment row selects the real child in Zotero and opens its details");
  await wait(() => rendered(piece(node(a, b), translated))?.getAttribute("aria-selected") === "true",
    "attachment remains selected after Zotero redraws");
  translatedRow = rendered(piece(node(a, b), translated));
  translatedRow.dispatchEvent(new main.MouseEvent("contextmenu", { bubbles: true, button: 2, screenX: 210, screenY: 210 }));
  const nativeMenu = main.document.getElementById("zotero-itemmenu");
  await wait(() => nativeMenu.state === "open", "attachment uses Zotero's native context menu");
  assert(pane.getSelectedItems()[0]?.id === translated.id, "native context menu targets the exact attachment");
  nativeMenu.hidePopup();
  rendered(piece(node(a, b), translated)).querySelector(".ll-title")
    .dispatchEvent(new main.MouseEvent("dblclick", { bubbles: true }));
  await wait(() => z.Reader._readers.some(r => r.itemID === translated.id), "translation opens its exact PDF in the native reader");
  test.push("double-click opens the translated PDF and not the original");
  main.Zotero_Tabs.select("zotero-pane");
  rendered(piece(node(a, b), bNote)).querySelector(".ll-title").click();
  await wait(() => pane.getSelectedItems()[0]?.id === bNote.id && pane.itemPane.data[0]?.id === bNote.id,
    "note row selects the real Zotero note");
  z.Prefs.set("openNoteInNewWindow", false);
  rendered(piece(node(a, b), bNote)).querySelector(".ll-title")
    .dispatchEvent(new main.MouseEvent("dblclick", { bubbles: true }));
  await wait(() => main.Zotero_Tabs.selectedType === "note" &&
    main.Zotero_Tabs.getTabInfo(main.Zotero_Tabs.selectedID)?.data?.itemID === bNote.id, "double-click opens the native note tab");
  test.push("double-click opens the exact native note");
  main.Zotero_Tabs.select("zotero-pane");

  translated.deleted = true;
  await translated.saveTx();
  await textAttachment.eraseTx();
  await wait(() => clip(a, b)?.textContent === "2" && !piece(node(a, b), translated) &&
    !piece(node(a, b), textAttachment), "trash and permanent deletion update the open branch");
  assert(node(a, b, c) && translated.parentItemID === b.id && bPDF.parentItemID === b.id && bNote.parentItemID === b.id,
    "child operations preserve citation rows and Zotero parent IDs");
  test.push("inline children update after import, title and file rename, trash and permanent deletion");
  clip(a, b).click();
  clip(a).click();

  const d = await addTo("d", first);
  const dPDF = await attach(d, "hierarchy-d.pdf");
  await wait(() => app.index.docs.has(dPDF.id) && node(d, a, b, c), "new citer moves complete subtree down by one level");
  assert(node(d, a, b, c).depth === 4 && !node(a), "new D is the root above A");
  const stableDocument = app.index.docs.get(aPDF.id);
  d.deleted = true;
  await d.saveTx();
  await wait(() => node(a, b, c) && !node(d), "trashing the citer promotes A and retains the descendants");
  test.push("trashing the citer promotes A and retains its descendants");
  d.deleted = false;
  await d.saveTx();
  await wait(() => node(d, a, b, c), "restored citer reattaches A and its descendants");
  test.push("restoring the citer automatically reattaches its descendants");
  assert(app.index.docs.get(aPDF.id) === stableDocument, "library changes reuse previously parsed PDFs");

  const cPDF = await attach(c, "hierarchy-c.pdf");
  await wait(() => app.index.docs.has(cPDF.id) && node(d, a, b, c, b)?.cycle, "PDF-derived cycle has a terminal marked entry");
  assert(view.rows.length < 10 && !node(d, a, b, c, b).expandable, "cycle stays finite with its relation preserved");
  cPDF.deleted = true;
  await cPDF.saveTx();
  await wait(() => !node(d, a, b, c, b), "removing PDF removes its outgoing edge");

  set(view.scopeControl, "library");
  await wait(() => node(q, c) && node(d, a, b, c), "wide scope includes shared citation from a second collection");
  assert([node(q, c), node(d, a, b, c)].filter(row => row.alias).length === 1, "default shared mode keeps one canonical slot and one alias");
  set(view.strategyControl, "multi");
  assert([node(q, c), node(d, a, b, c)].every(row => !row.alias), "multi-branch mode makes both entries full nodes");
  assert(view.rows.filter(row => row.id === c.id).length === 2 &&
    (await z.Items.getAll(z.Libraries.userLibraryID, true, false)).filter(item =>
      item.isRegularItem() && item.getField("DOI") === c.getField("DOI")).length === 1,
    "both virtual nodes share one real Zotero item");
  view.scrollTo(node(q).key);
  await wait(() => rendered(node(q)), "cross-collection citation root rendered");
  assert(rendered(node(q)).textContent.includes(other.name), "wide scope labels real collection membership");
  rendered(node(q)).querySelector(".ll-title").click();
  await wait(() => pane.itemPane.data[0]?.id === q.id, "cross-collection node shows native details");
  assert(pane.getSelectedCollection().id === first.id, "clicking a cross-collection node keeps current category");
  assert([a, b, c, d, q, j].every(item => !item.parentItemID) &&
    c.getCollections().join() === String(first.id) && q.getCollections().join() === String(other.id) &&
    bPDF.parentItemID === b.id && bNote.parentItemID === b.id,
  "all originals, collection memberships, and attachment and note parents remain intact");
  set(view.scopeControl, "current");
  set(view.strategyControl, "dedup");
  await wait(() => !node(q), "returns to current category scope");

  await pane.itemsView.setFilter("search", "TungstenUnique");
  await wait(() => node(d, a, b, c)?.match && node(d) && !node(d).match && !node(j), "quick search keeps ancestors and distinguishes matches");
  assert(!node(d, a).match && !node(d, a, b).match, "nonmatching ancestors are contextual rows");
  await wait(() => rendered(node(d)), "context path row rendered");
  rendered(node(d)).querySelector(".ll-title").click();
  await wait(() => pane.itemPane.data[0]?.id === d.id, "filter-only ancestor shows native details");
  assert(view.matches.has(c.id) && !view.matches.has(d.id), "clicking an ancestor preserves the filter");
  await pane.itemsView.setFilter("search", "");
  c.addTag("LocalLink-Hierarchy-Focus");
  await c.saveTx();
  await pane.itemsView.setFilter("tags", new Set(["LocalLink-Hierarchy-Focus"]));
  await wait(() => node(d, a, b, c)?.match && !node(d).match && !node(j), "tag filter keeps only matching items and their citation paths");
  test.push("tag filter retains only matches and citation paths");
  await pane.itemsView.setFilter("tags", new Set());
  await wait(() => node(j), "clearing filters restores other branches");

  view.pin(b.id, true);
  await wait(() => node(b, c) && node(d, a, b)?.alias, "a pinned core appears as root plus shared entry");
  set(view.depthControl, "1");
  assert(!node(b, c), "collapsed mode renders roots only");
  view.toggle(node(b));
  assert(node(b, c), "individual branch expansion is remembered");
  await inCategory(other);
  await wait(() => node(q) && !node(b), "switching categories shows only the appropriate hierarchy");
  view.toggle(node(q));
  await inCategory(first);
  await wait(() => node(b, c), "returning to category restores previous expansion");

  view.listMode.click();
  await wait(() => !view.visible && main.getComputedStyle(native).visibility === "visible", "return to untouched ordinary item list");
  assert(pane.getSortedItems().some(item => item.id === j.id), "ordinary Zotero list works after switching");
  view.hierarchyMode.click();
  await wait(() => view.visible && node(b, c), "reopen hierarchy with expansion intact");
  await wait(() => clip(b), "root paperclip rendered");
  clip(b).click();
  assert(piece(node(b), bPDF) && node(b, c), "pinned root's children and citations stay independent");
  await exerciseColumns({ z, app, main, wait, assert, test, parent: b, child: c, outside: q, childPath: node(b, c).key });
  const ui = await exerciseHierarchyUI({ z, app, main, wait, assert, test, collection: first, paper: b, attachment: bPDF });
  await view.save();
  test.push("hierarchy preferences and core pin saved separately");
  return { collection: first.id, scopeKey: view.scopeKey, path: node(b, c).key, piece: piece(node(b), bPDF).key, pinned: b.id, ui };
}
