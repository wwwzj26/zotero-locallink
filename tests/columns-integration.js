async function exerciseColumns({ z, app, main, wait, assert, test, parent, child, outside, childPath }) {
  const view = app.hierarchy;
  const tree = main.ZoteroPane.itemsView;
  const native = main.document.getElementById("zotero-items-tree");
  const custom = () => z.ItemTreeManager.getCustomColumns("main");
  const pluginKey = (pluginID, suffix) => custom().find(column =>
    column.pluginID === pluginID && (column.dataKey === suffix || column.dataKey.endsWith("-" + suffix)))?.dataKey;
  const columns = () => tree.tree._getColumns();
  const position = key => columns().findIndex(column => column.dataKey === key);
  const nativeLabel = key => native.querySelector(".virtualized-table-header .label." + main.CSS.escape(key));
  const heading = key => [...view.columnHeader.children].find(node => node.dataset.column === key);
  const layerRow = (path = childPath) => view.canvas.querySelector(`[data-path="${path}"]`);
  const layerCell = (key, path) => [...(layerRow(path)?.children || [])].find(node => node.dataset.column === key);
  const nativeCell = (key, item = child) => {
    const index = tree.getRowIndexByID(item.treeViewID);
    const row = main.document.getElementById(tree.tree.props.id + "-row-" + index);
    return row?.querySelector(".cell." + main.CSS.escape(key));
  };
  const text = node => node?.textContent.trim();
  const enable = async key => {
    await wait(() => position(key) >= 0, "native column registered: " + key);
    if (columns()[position(key)].hidden) tree.tree._columns.toggleHidden(position(key));
    await wait(() => nativeLabel(key), "native column visible: " + key);
  };
  const mode = async expanded => {
    if (view.enabled !== expanded) (expanded ? view.hierarchyMode : view.listMode).click();
    await wait(() => view.visible === expanded, "switching actual list display mode");
  };
  const initialDisplay = "local badge";
  let display = initialDisplay;
  let clicked;
  const probe = await z.ItemTreeManager.registerColumn({
    pluginID: app.pluginID,
    dataKey: "llColumnProbe",
    label: "LocalLink colored test column",
    width: "130",
    dataProvider: item => item.isRegularItem() ? `${item.id}:${display}` : "",
    renderCell(index, value, column, first, doc) {
      const cell = doc.createElement("span");
      cell.className = "cell " + column.className;
      const item = tree.getRow(index)?.ref;
      if (value) {
        const button = doc.createElement("button");
        button.className = "cell-text";
        button.dataset.testItem = item.id;
        button.style.backgroundColor = "rgb(188, 233, 215)";
        button.textContent = value;
        button.addEventListener("click", () => { clicked = main.ZoteroPane.getSelectedItems()[0]?.id; });
        cell.append(button);
      }
      return cell;
    }
  });
  assert(typeof probe === "string", "test renderer registered with ItemTreeManager");
  try {
    await mode(false);
    for (const key of [probe, "title", "firstCreator", "year", "publicationTitle"]) await enable(key);
    await tree.selectItems([child.id], true);
    const flatButton = await wait(() => nativeCell(probe)?.querySelector("button"), "custom button rendered by native table");
    assert(Number(flatButton.dataset.testItem) === child.id, "flat renderer receives the actual item index");
    const nativeWidth = nativeLabel(probe).closest(".cell").getBoundingClientRect().width;
    const titleWidth = nativeLabel("title").closest(".cell").getBoundingClientRect().width;
    tree.tree._columns.onResize({ [probe]: nativeWidth + 26, title: Math.max(110, titleWidth - 26) }, true);
    await wait(() => Math.abs(nativeLabel(probe).closest(".cell").getBoundingClientRect().width - nativeWidth) > 3,
      "change native column width through Zotero");
    tree.tree._columns.setOrder(position(probe), 0);
    await wait(() => columns().filter(column => !column.hidden)[0].dataKey === probe, "change native column order through Zotero");
    await mode(true);
    try {
      await wait(() => heading(probe), "custom header appears in hierarchy", 3500);
      await wait(() => layerCell(probe)?.querySelector("button"), "custom button appears in hierarchy");
    } catch (error) {
      const index = tree.getRowIndexByID(child.treeViewID);
      throw new Error(error.message + " | " + JSON.stringify({
        probe, childPath, tab: main.Zotero_Tabs.selectedType, index, ref: tree.getRow(index)?.ref?.id,
        nativeColumns: columns().filter(column => !column.hidden).map(column => column.dataKey),
        layout: view.columns.entries?.map(entry => entry.column.dataKey),
        headerColumns: [...view.columnHeader.children].map(node => node.dataset.column),
        pendingFrame: view.frame, sameTree: view.tree === tree,
        sorted: tree.getSortedItems().map(item => item.id), rows: view.rows.map(row => row.key),
        context: view.columns.context(child).index, cell: layerCell(probe)?.outerHTML,
        visible: [...view.canvas.children].map(node => node.dataset.path)
      }));
    }
    const shown = columns().filter(column => !column.hidden && !column.disabled).map(column => column.dataKey);
    assert([...view.columnHeader.children].map(node => node.dataset.column).join() === shown.join(),
      "inherits visible column names and order after hiding and moving columns");
    try {
      await wait(() => heading(probe)?.title === "LocalLink colored test column" &&
        Math.abs(heading(probe).getBoundingClientRect().width - Math.max(view.columns.entry(probe).min,
          nativeLabel(probe).closest(".cell").getBoundingClientRect().width)) < 1,
      "native column width and label synchronize", 4500);
    } catch (error) {
      throw new Error(error.message + " | " + JSON.stringify({
        title: heading(probe)?.title, hierarchyWidth: heading(probe)?.getBoundingClientRect().width,
        nativeWidth: nativeLabel(probe)?.closest(".cell").getBoundingClientRect().width,
        adapterWidth: view.columns.entries?.find(entry => entry.column.dataKey === probe)?.width
      }));
    }
    test.push("inherits the measured native column width and label");
    const nested = layerCell(probe).querySelector("button");
    assert(nested.dataset.testItem === String(child.id) && nested.textContent === flatButton.textContent &&
      nested.style.backgroundColor === flatButton.style.backgroundColor,
    "reuses the native renderer with the same item, button and color");
    const rootCol = layerCell(probe, String(parent.id));
    assert(rootCol && Math.abs(rootCol.getBoundingClientRect().left - layerCell(probe).getBoundingClientRect().left) < 1 &&
      layerCell("title").querySelector(".ll-title").getBoundingClientRect().left >
      layerCell("title", String(parent.id)).querySelector(".ll-title").getBoundingClientRect().left,
    "indentation is confined to the title column even when another column is first");
    await tree.selectItems([parent.id], true);
    nested.click();
    assert(clicked === child.id, "reused click handler sees the nested item's real selection");

    const stale = layerCell(probe).querySelector("button");
    const staleCell = stale.closest("[data-ll-native-index]");
    const savedIndex = staleCell.dataset.llNativeIndex;
    staleCell.dataset.llNativeIndex = String(tree.getRowIndexByID(parent.treeViewID));
    clicked = null;
    stale.click();
    assert(clicked === null, "out-of-date native index is blocked before the renderer's action");
    staleCell.dataset.llNativeIndex = savedIndex;

    display = "refreshed badge";
    await z.Notifier.trigger("redraw", "item", [child.id]);
    await wait(() => text(layerCell(probe)) === `${child.id}:${display}`, "custom data updates from a native redraw");
    await mode(false);
    tree.tree._columns.toggleHidden(position(probe));
    await wait(() => !nativeLabel(probe), "hide custom column in the flat view");
    await mode(true);
    await wait(() => !heading(probe) && !layerCell(probe), "hidden custom column disappears in hierarchy");
    test.push("column order, width, labels, visibility, native controls, stale-index protection and redraw passed");

    const manager = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager;
    const translate = await manager.getAddonByID("zoteropdftranslate@euclpts.com");
    const style = await manager.getAddonByID("zoterostyle@polygon.org");
    const ccf = await manager.getAddonByID("ccf-rank@euclpts.com");
    const translation = translate?.isActive && await wait(() => pluginKey(translate.id, "titleTranslation"), "real translation column registered");
    const ccfKey = ccf?.isActive && await wait(() => pluginKey(ccf.id, "ccfRank"), "real CCF column registered");
    const styleKeys = {};
    if (style?.isActive) {
      for (const key of ["readTime", "publicationTags", "IF", "status", "rating"]) {
        styleKeys[key] = await wait(() => pluginKey("zoterostyle", key), "real Style column registered: " + key);
      }
      z.Prefs.set("zoterostyle.titleColumn.tags", true);
      z.Prefs.set("zoterostyle.titleColumn.emojiTags", true);
      z.Prefs.set("zoterostyle.titleColumn.translate", false);
      const storage = await wait(() => z.ZoteroStyle?.api?.storage, "Style local reading storage available");
      await storage.set(child, "readingTime", { page: 1, data: { 0: 92 } });
      await z.Tags.setColor(child.libraryID, "/LocalLink reading", "#6040af");
      await z.Tags.setColor(child.libraryID, "LocalLink violet", "#5030a0");
      child.addTag("/LocalLink reading");
      child.addTag("LocalLink violet");
    }
    const chinese = "用于兼容测试的已保存译文";
    child.setField("extra", `titleTranslation: ${chinese}\nrate: 4`);
    child.setField("publicationTitle", "LocalLink Compatibility Journal");
    await child.saveTx();
    if (ccfKey) {
      parent.setField("publicationTitle", "IEEE Transactions on Pattern Analysis and Machine Intelligence");
      await parent.saveTx();
    }
    await mode(false);
    for (const key of [translation, ccfKey, ...Object.values(styleKeys)].filter(Boolean)) await enable(key);
    await tree.selectItems([child.id], true);
    await wait(() => text(nativeCell("title"))?.includes("LL Hierarchy C"), "ordinary list displays the original title");
    const targets = [["title", child], ["firstCreator", child], ["year", child], ["publicationTitle", child]];
    if (translation) {
      await wait(() => text(nativeCell(translation)) === chinese, "Translate for Zotero reads the stored translation in the native list");
      targets.push([translation, child]);
    }
    if (ccfKey) {
      await wait(() => nativeCell(ccfKey, parent)?.querySelector(".ccf-rank-cell:not(.ccf-rank-cell-empty)") ||
        nativeCell(ccfKey, parent)?.classList.contains("ccf-rank-cell") && text(nativeCell(ccfKey, parent)) !== "-",
      "CCF Rank resolves a journal through its own native registry");
      targets.push([ccfKey, parent]);
    }
    if (style?.isActive) {
      await wait(() => text(nativeCell(styleKeys.readTime)) && text(nativeCell(styleKeys.IF))?.includes("3.25") &&
        /Q2/.test(text(nativeCell(styleKeys.publicationTags))) && text(nativeCell(styleKeys.status))?.includes("LocalLink reading") &&
        nativeCell("title")?.querySelector(".colored-tag-swatches") && nativeCell("title")?.querySelector('[aria-label="4/5"]'),
      "Style native cells show real reading, rating, colored tags and journal renderers against isolated data");
      for (const key of Object.values(styleKeys)) targets.push([key, child]);
    }
    const baseline = targets.map(([key, item]) => ({ key, item, value: text(nativeCell(key, item)) }));
    await mode(true);
    const differences = () => baseline.map(({ key, item, value }) => {
      const cell = layerCell(key, item === child ? childPath : String(item.id));
      const actual = text(key === "title" ? cell?.querySelector(".ll-title") : cell);
      return { key, value, actual };
    }).filter(({ value, actual }) => value !== actual);
    try {
      await wait(() => !differences().length, "real plugin cells match ordinary view in the same category");
    } catch (error) {
      throw new Error(error.message + " | " + JSON.stringify(differences()));
    }
    if (style?.isActive) {
      assert(layerCell("title").querySelector(".colored-tag-swatches") && layerCell("title").querySelector('[aria-label="4/5"]') &&
        layerCell(styleKeys.readTime).querySelector('[style*="opacity"]'),
      "Style reading bars, native colored tags and star markup survive the hierarchy");
      z.Prefs.set("zoterostyle.titleColumn.translate", true);
      await tree.refreshAndMaintainSelection();
      await wait(() => text(layerCell("title"))?.includes(chinese), "Style's patched native title can show translated title inline");
      await mode(false);
      await wait(() => text(nativeCell("title"))?.includes(chinese), "Style title patch matches ordinary list");
      await mode(true);
      const status = layerCell(styleKeys.status);
      assert(status.querySelector("[style]"), "Style status renderer keeps its DOM styling");
      z.Prefs.set("zoterostyle.titleColumn.translate", false);
      await tree.refreshAndMaintainSelection();
      test.push("actual Style columns match native journal tags, IF/JCR fixture, reading progress/status, rating, and title decoration");
    }
    if (translation) test.push("actual Translate for Zotero column matches the saved Chinese title");
    if (ccfKey) test.push("actual CCF Rank cell matches its native rendered rank");

    view.scopeControl.value = "library";
    view.scopeControl.dispatchEvent(new main.Event("change", { bubbles: true }));
    await wait(() => layerCell("title", String(outside.id)), "cross-category item renders in wide scope");
    assert(!layerCell("title", String(outside.id)).querySelector("[data-ll-native-index]"),
      "out-of-scope row uses safe fallback without an unrelated native index");
    view.scopeControl.value = "current";
    view.scopeControl.dispatchEvent(new main.Event("change", { bubbles: true }));
  } finally {
    await z.ItemTreeManager.unregisterColumn(probe);
  }
}
