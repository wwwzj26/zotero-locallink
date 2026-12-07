async function exerciseHierarchyUI({ z, app, main, wait, assert, test, collection, paper, attachment }) {
  const view = app.hierarchy;
  const { columnHeader, canvas, scroller, columns } = view;
  const heading = key => [...columnHeader.children].find(node => node.dataset.column === key);
  const width = key => heading(key).getBoundingClientRect().width;
  const row = path => canvas.querySelector(`[data-path="${path}"]`);
  const cell = (node, key) => [...node.children].find(child => child.dataset.column === key);
  const align = () => [...canvas.children].every(node => [...node.children].every(body => {
    const head = heading(body.dataset.column);
    if (!head) return false;
    const a = head.getBoundingClientRect(), b = body.getBoundingClientRect();
    return Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1;
  }));
  const expose = async element => {
    element.scrollIntoView({ block: "nearest", inline: "center" });
    await z.Promise.delay(70);
    const { left, top, width, height } = element.getBoundingClientRect();
    return [Math.max(left + 2, Math.min(left + width / 2, scroller.getBoundingClientRect().right - 3)), top + height / 2];
  };
  const mouse = (event, x, y, count = 1) => main.windowUtils.sendMouseEvent(event, x, y, 0, count, 0);
  const dragWidth = async (key, delta) => {
    const grip = heading(key).querySelector(".ll-resizer");
    const [x, y] = await expose(grip);
    const original = width(key);
    mouse("mousemove", x, y, 0);
    mouse("mousedown", x, y);
    try {
      assert(columns.resize?.key === key, "real mouse captures divider for " + key);
      const destination = x + delta;
      mouse("mousemove", destination, y + columnHeader.offsetHeight, 0);
      const expected = Math.max(columns.minWidth(columns.entry(key)), original + delta);
      await wait(() => Math.abs(width(key) - expected) < 2 && align(), "live header and body alignment for " + key, 3000);
    } finally {
      mouse("mouseup", x + delta, y + columnHeader.offsetHeight);
    }
    assert(!columns.resize && width(key) !== original, "releasing pointer preserves width for " + key);
  };

  await wait(() => columnHeader.children.length >= 4 && align(), "ordinary and hierarchy column metrics ready");
  const keys = [...columnHeader.children].map(node => node.dataset.column);
  for (const key of keys) await dragWidth(key, 20);
  await dragWidth("year", -(Math.ceil(width("year")) + 18));
  assert(Math.abs(width("year") - columns.minWidth(columns.entry("year"))) < 1, "column cannot be dragged past its minimum width");

  const originalFit = width("publicationTitle");
  const fit = heading("publicationTitle").querySelector(".ll-resizer");
  const [fitX, fitY] = await expose(fit);
  mouse("mousedown", fitX, fitY);
  mouse("mouseup", fitX, fitY);
  mouse("mousedown", fitX, fitY, 2);
  mouse("mouseup", fitX, fitY, 2);
  await wait(() => Math.abs(width("publicationTitle") - originalFit) > 3, "double click measures and applies content width");
  assert(align(), "auto-fit keeps heading and body aligned");
  assert([...canvas.children].some(node => cell(node, "publicationTitle")?.title?.includes("LocalLink Compatibility Journal")),
    "metadata cell provides the full value as a hover tooltip");

  const source = heading("firstCreator");
  const target = heading("title");
  const transfer = new main.DataTransfer();
  const drag = (node, type, x) => node.dispatchEvent(new main.DragEvent(type, { dataTransfer: transfer,
    clientX: x, bubbles: true, cancelable: true }));
  const before = [...columnHeader.children].map(node => node.dataset.column).join();
  const x = target.getBoundingClientRect().left + (Array.from(columnHeader.children).indexOf(source) <
    Array.from(columnHeader.children).indexOf(target) ? target.clientWidth - 4 : 4);
  drag(source, "dragstart", 0);
  drag(target, "dragover", x);
  drag(target, "drop", x);
  drag(source, "dragend", 0);
  await wait(() => [...columnHeader.children].map(node => node.dataset.column).join() !== before && align(), "header drag changes native order");
  assert([...columnHeader.children].map(node => node.dataset.column).join() ===
    view.tree.tree._getColumns().filter(column => !column.hidden && !column.disabled).map(column => column.dataKey).join(),
  "native layout and hierarchy use the same column order");

  heading("publicationTitle").dispatchEvent(new main.MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, screenX: 240, screenY: 190, button: 2
  }));
  const picker = await wait(() => main.document.getElementById("zotero-column-picker"), "native column menu opens in hierarchy");
  const index = view.tree._getColumns().findIndex(column => column.dataKey === "publicationTitle");
  const pickerItem = [...picker.querySelectorAll('menuitem[colindex]')].find(item => Number(item.getAttribute("colindex")) === index);
  assert(!!pickerItem, "native picker contains the journal column");
  pickerItem.doCommand();
  picker.hidePopup();
  await wait(() => !heading("publicationTitle"), "hiding a column in the hierarchy updates native visibility");

  view.depthControl.value = "all";
  view.depthControl.dispatchEvent(new main.Event("change", { bubbles: true }));
  view.scrollTo(String(paper.id));
  const third = await wait(() => view.rows.find(candidate => candidate.depth === 3 && !candidate.parentID && row(candidate.key)),
    "a real three-level path is mounted");
  const second = third.key.slice(0, third.key.lastIndexOf("/"));
  const first = second.split("/")[0];
  const offset = path => row(path).querySelector(".ll-expand").getBoundingClientRect().left;
  scroller.scrollLeft = 0;
  assert(Math.abs(offset(second) - offset(first) - 22) < 1 && Math.abs(offset(third.key) - offset(second) - 22) < 1,
    "each citation level advances exactly 22 pixels");
  const rootText = row(first).querySelector(".ll-title .cell-text");
  assert(rootText && Number(main.getComputedStyle(rootText).fontWeight) >= 600, "root titles are visually emphasized");
  const piece = row(paper.id + "/piece-" + attachment.id);
  const branchLine = piece?.querySelector(".ll-guide-line[data-elbow]");
  assert(branchLine && main.getComputedStyle(branchLine, "::after").borderBlockStartStyle === "dashed" &&
    piece.querySelector(".icon-item-type"), "attachment uses a dashed branch and the native file icon");
  row(String(paper.id)).querySelector(".ll-pieces").click();
  await wait(() => !row(paper.id + "/piece-" + attachment.id) && row(third.key), "folding attachments keeps citation connectors");
  row(String(paper.id)).querySelector(".ll-pieces").click();
  await wait(() => row(paper.id + "/piece-" + attachment.id)?.querySelector(".ll-guide-line[data-elbow]"),
    "reopening attachments restores their connectors");

  await z.DB.executeTransaction(async () => {
    for (let n = 0; n < 34; n++) {
      const item = new z.Item("journalArticle");
      item.libraryID = collection.libraryID;
      item.setField("title", `LocalLink scroll fixture ${n + 1}`);
      item.addToCollection(collection.id);
      await item.save();
    }
  });
  await wait(() => scroller.scrollHeight > scroller.clientHeight + 100 && scroller.scrollWidth > scroller.clientWidth + 100,
    "vertical and horizontal scroll ranges both exist");
  view.pinTitleControl.click();
  await wait(() => view.panel.hasAttribute("data-pin-title"), "title pin toggle enabled");
  scroller.scrollTop = 175;
  scroller.scrollLeft = scroller.scrollWidth - scroller.clientWidth;
  await wait(() => Math.abs(columnHeader.getBoundingClientRect().top - scroller.getBoundingClientRect().top) < 2 &&
    Math.abs(heading("title").getBoundingClientRect().left - scroller.getBoundingClientRect().left) < 2 && align(),
  "header sticks vertically and frozen title stays aligned during both scroll directions");
  const right = scroller.getBoundingClientRect().right;
  const end = columnHeader.lastElementChild.getBoundingClientRect().right;
  assert(end <= right + 1, "horizontal scrolling exposes the rightmost column");
  const precedingWidth = width("title");
  if (main.windowState === main.STATE_MAXIMIZED) main.restore();
  const ownWidth = main.outerWidth;
  main.resizeTo(ownWidth - 80, main.outerHeight);
  await wait(() => main.outerWidth < ownWidth - 20, "resize the actual Zotero window");
  assert(Math.abs(width("title") - precedingWidth) < 1 && align(), "window resize does not squeeze the existing columns");
  main.resizeTo(ownWidth, main.outerHeight);

  const themePref = "browser.theme.toolbar-theme";
  const surfaces = new Set();
  for (const [value, dark] of [[0, true], [1, false]]) {
    Services.prefs.setIntPref(themePref, value);
    await wait(() => main.matchMedia("(prefers-color-scheme: dark)").matches === dark && align(),
      "native theme preserves layout and header alignment");
    surfaces.add(main.getComputedStyle(view.panel).backgroundColor);
  }
  Services.prefs.clearUserPref(themePref);
  assert(surfaces.size === 2, "layer follows light and dark native background colors");
  test.push("all visible dividers, auto-fit, drag ordering, native visibility, tree guides, scrolling, title pin, and both themes passed");
  return { width: width("year"), order: ["title", "firstCreator", "year"].sort((a, b) =>
    view.tree.tree._getColumns().findIndex(column => column.dataKey === a) -
    view.tree.tree._getColumns().findIndex(column => column.dataKey === b)), hidden: "publicationTitle" };
}
