/* global IOUtils, PathUtils, Services, LocalLinkHierarchyModel, LocalLinkHierarchyColumns */
(function (global) {
  "use strict";
  const HTML = "http://www.w3.org/1999/xhtml";
  const ROW_HEIGHT = 30;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const preference = () => ({ depth: 2, wide: false, multi: false, sort: "title", descending: false,
    open: new Set(), closed: new Set(), branches: new Set(), pieces: new Set() });

  class Hierarchy {
    constructor(app) {
      this.app = app;
      this.win = app.win;
      this.doc = this.win.document;
      this.pane = this.win.ZoteroPane;
      this.tree = this.pane.itemsView;
      this.states = new Map();
      this.pins = new Set();
      this.rendered = new Map();
      this.writer = Promise.resolve();
      this.selectionTask = Promise.resolve();
      this.onRefresh = () => { this.columns?.invalidate(); this.schedule(true); };
      this.onUpdate = () => this.schedule();
      this.file = PathUtils.join(app.dir, "hierarchy.json");
    }

    async start() {
      try {
        if (await IOUtils.exists(this.file)) {
          const saved = await IOUtils.readJSON(this.file);
          if (saved.schema !== 1) throw new Error("未知的引文层级设置版本");
          this.enabled = !!saved.enabled;
          this.pins = new Set(saved.pins);
          for (const [key, value] of saved.scopes || []) {
            this.states.set(key, { ...preference(), ...value,
              open: new Set(value.open), closed: new Set(value.closed), branches: new Set(value.branches),
              pieces: new Set(value.pieces) });
          }
        }
      } catch (error) {
        this.app.addLog(error);
      }
      if (this.stopped) return;
      const host = this.doc.getElementById("zotero-items-pane");
      const toolbar = this.doc.getElementById("zotero-items-toolbar");
      const nativeHost = host?.querySelector("#zotero-items-tree");
      if (!toolbar || !nativeHost || !this.tree?.onRefresh) {
        this.app.addLog("引文层级无法连接此 Zotero 文献列表");
        return;
      }
      this.style = this.element("link");
      this.style.rel = "stylesheet";
      const sheetInstance = Services.uuid.generateUUID().toString().slice(1, -1);
      this.style.href = "chrome://zotero-locallink/content/hierarchy.css?instance=" + sheetInstance;
      this.doc.documentElement.append(this.style);
      this.switch = this.buildSwitch();
      host.before(this.switch);

      this.panel = this.element("section", "", "locallink-hierarchy");
      this.panel.setAttribute("aria-label", "引文层级");
      this.panel.hidden = true;
      this.controls = this.buildControls();
      this.scroller = this.element("div", "", "", "ll-scroll");
      this.scroller.tabIndex = 0;
      this.scroller.setAttribute("role", "tree");
      this.scroller.setAttribute("aria-label", "引文层级");
      this.columnHeader = this.element("div", "", "", "ll-column-head");
      this.columnHeader.setAttribute("role", "row");
      this.canvas = this.element("div", "", "", "ll-rows");
      this.scroller.append(this.columnHeader, this.canvas);
      this.status = this.element("div", "", "locallink-hierarchy-status", "ll-status");
      this.status.setAttribute("role", "status");
      this.panel.append(this.controls, this.scroller, this.status);
      host.append(this.panel);
      this.popup = this.doc.createXULElement("menupopup");
      this.popup.id = "locallink-hierarchy-popup";
      this.doc.querySelector("popupset").append(this.popup);
      this.columns = new LocalLinkHierarchyColumns(this, nativeHost);
      for (const type of ["mousedown", "click", "dblclick", "pointerover", "keydown", "contextmenu"]) {
        this.scroller.addEventListener(type, event => this.columns.guard(event, this.eventRow(event)), true);
      }
      this.scroller.addEventListener("scroll", () => this.requestPaint(), { passive: true });
      this.scroller.addEventListener("keydown", event => this.keydown(event));
      this.scroller.addEventListener("click", event => this.click(event));
      this.scroller.addEventListener("dblclick", event => {
        const row = this.eventRow(event);
        if (row && !event.target.closest("button")) this.run(() => this.activate(row, event));
      });
      this.scroller.addEventListener("contextmenu", event => {
        const row = this.eventRow(event);
        if (!row) return;
        event.preventDefault();
        const { screenX, screenY } = event;
        this.run(() => this.showRowMenu(row, event, screenX, screenY));
      });
      this.resize = new this.win.ResizeObserver(() => this.requestPaint());
      this.resize.observe(this.scroller);
      this.tree.onRefresh.addListener(this.onRefresh);
      this.tree.onUpdate?.addListener(this.onUpdate);
      this.schedule(true);
    }

    element(tag, text = "", id = "", className = "") {
      const node = this.doc.createElementNS(HTML, tag);
      if (text) node.textContent = text;
      if (id) node.id = id;
      if (className) node.className = className;
      return node;
    }

    run(action) {
      return Promise.resolve().then(action).catch(error => this.app.addLog(error));
    }

    buildSwitch() {
      const row = this.element("div", "", "locallink-hierarchy-switch");
      const group = this.element("div", "", "", "ll-mode-group");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "文献列表视图");
      const option = (name, type, enable) => {
        const button = this.element("button", "", "", "ll-mode-" + type);
        button.type = "button";
        button.title = "切换到" + name;
        button.setAttribute("aria-pressed", String(!enable));
        button.append(this.element("span", name));
        button.addEventListener("click", () => {
          if (!this.hierarchyMode.disabled && !!this.enabled !== enable) this.setEnabled(enable);
        });
        group.append(button);
        return button;
      };
      this.listMode = option("普通列表", "list", false);
      this.hierarchyMode = option("引文层级", "tree", true);
      row.append(group);
      return row;
    }

    buildControls() {
      const controls = this.element("div", "", "", "ll-toolbar");
      const picker = (id, name, options, change) => {
        const control = this.element("select", "", "locallink-hierarchy-" + id);
        control.setAttribute("aria-label", name);
        control.title = name;
        for (const [value, text] of options) {
          const option = this.element("option", text);
          option.value = value;
          control.append(option);
        }
        control.addEventListener("change", () => change(control.value));
        controls.append(control);
        return control;
      };
      const button = (id, text, cb) => {
        const control = this.element("button", text, "locallink-hierarchy-" + id);
        control.type = "button";
        control.addEventListener("click", () => this.run(cb));
        controls.append(control);
        return control;
      };
      this.scopeControl = picker("scope", "引文范围", [["current", "当前分类 / 书库"], ["library", "整个当前文献库"]], wide => {
        this.state.wide = wide === "library";
        this.updateState(true);
      });
      this.strategyControl = picker("strategy", "共享引用显示策略", [["dedup", "去重显示"], ["multi", "多分支显示"]], strategy => {
        this.state.multi = strategy === "multi";
        this.updateState();
      });
      this.sortControl = picker("sort", "同级文献排序", [
        ["title", "按标题"], ["author", "按作者"], ["year", "按年份"], ["dateAdded", "按添加日期"]
      ], sort => { this.state.sort = sort; this.updateState(); });
      this.directionControl = button("direction", "升序", () => {
        this.state.descending = !this.state.descending;
        this.updateState();
      });
      this.depthControl = picker("depth", "展开至指定层级", [
        ["1", "折叠全部（仅一级）"], ["2", "展开一级分支"], ["3", "展开至 3 级"], ["4", "展开至 4 级"],
        ["5", "展开至 5 级"], ["10", "展开至 10 级"], ["custom", "指定层级…"], ["all", "展开全部"]
      ], value => {
        const input = value === "custom" ? this.win.prompt("展开至第几级？", "6") : value;
        const depth = input === "all" ? input : Number(input);
        if (depth === "all" || Number.isSafeInteger(depth) && depth > 0) {
          this.state.depth = depth;
          this.state.open.clear();
          this.state.closed.clear();
          this.state.branches.clear();
        }
        this.updateState();
      });
      button("chain", "展开当前引用链", () => this.expand(this.rowByKey?.get(this.selectedKey)?.parentID || this.selectedID));
      button("locate", "定位选中文献", () => {
        if (this.rowByKey?.get(this.selectedKey)?.parentID) this.scrollTo(this.selectedKey);
        else this.reveal(this.selectedID || this.tree.getSelectedItems()[0]?.id);
      });
      this.pinTitleControl = button("pin-title", "固定标题列", () => this.columns.togglePin());
      this.pinTitleControl.title = "固定标题列，窗口较窄时暂时停用";
      return controls;
    }

    schedule(invalidate = false) {
      if (invalidate) this.base = null;
      if (this.stopped || !this.switch) return;
      this.pending = true;
      if (this.refreshTimer) return;
      this.refreshTimer = this.win.setTimeout(() => {
        this.refreshTimer = null;
        if (this.refreshing) return;
        this.pending = false;
        this.refreshing = this.run(() => this.refresh()).finally(() => {
          this.refreshing = null;
          if (this.pending) this.schedule();
        });
      }, 75);
    }

    setEnabled(enabled) {
      this.enabled = enabled;
      if (!enabled) this.setVisible(false);
      this.saveSoon();
      this.schedule(true);
    }

    setVisible(visible) {
      if (this.visible === visible) return;
      this.visible = visible;
      this.panel.hidden = !visible;
      if (visible && this.columns) this.columns.widthGeneration++;
      if (!visible) {
        this.selectionSerial = (this.selectionSerial || 0) + 1;
        this.selectionPending = false;
        if (this.virtualSelection) {
          this.virtualSelection = null;
          this.run(() => this.pane.itemSelected());
        }
      }
    }

    async refresh() {
      const groups = this.tree.collectionTreeRows;
      const supported = groups.length > 0 && groups.every(group => group.ref?.libraryID &&
        !group.isTrash() && !group.isDuplicates() && !group.isFeedsOrFeed() && !group.isShare() && !group.isBucket());
      const hierarchyActive = !!(this.enabled && supported);
      this.listMode.setAttribute("aria-pressed", String(!hierarchyActive));
      this.hierarchyMode.setAttribute("aria-pressed", String(hierarchyActive));
      this.hierarchyMode.disabled = !supported;
      this.hierarchyMode.title = supported ? "切换到引文层级" : "此视图仅支持普通列表";
      if (!this.enabled || !supported) { this.setVisible(false); return; }
      this.setVisible(true);
      const key = groups.map(group => group.id).join("|");
      if (key !== this.scopeKey) {
        this.scopeKey = key;
        if (!this.states.has(key)) this.states.set(key, preference());
        this.state = this.states.get(key);
        this.selectedKey = null;
        this.selectedID = null;
        this.virtualSelection = null;
        this.selectionSerial = (this.selectionSerial || 0) + 1;
        this.selectionPending = false;
        this.message = "";
        this.scroller.scrollTop = 0;
        this.scroller.scrollLeft = 0;
      }
      const filtered = groups.some(group => group.searchText || group.tags?.size || group.advancedSearch);
      const actual = this.tree.getSortedItems();
      const visible = new Set(actual.filter(item => item.isRegularItem?.() && !item.deleted).map(item => item.id));
      let matches = null;
      if (filtered) {
        matches = new Set();
        const resultIDs = this.tree.rowProvider.searchItemIDs;
        for (const id of resultIDs) {
          if (typeof id !== "number") continue;
          const item = this.app.z.Items.get(id);
          if (item?.isRegularItem?.()) matches.add(id);
          else if (item?.parentID && visible.has(item.parentID)) matches.add(item.parentID);
        }
      }
      let ids = visible;
      if (this.state.wide) {
        const libraries = new Set(groups.map(group => group.ref.libraryID));
        ids = new Set([...this.app.index.items.values()].filter(item => libraries.has(item.libraryID)).map(item => item.id));
      } else if (filtered) {
        if (this.base?.key !== key) {
          const items = await this.pane.getUnfilteredItems();
          if (this.stopped || this.tree.collectionTreeRows.map(group => group.id).join("|") !== key) return;
          this.base = { key, ids: new Set(items.filter(item => item.isRegularItem?.() && !item.deleted).map(item => item.id)) };
        }
        ids = this.base.ids;
      }
      const records = new Map();
      const pinned = new Set();
      for (const id of ids) {
        const record = this.app.index.items.get(id);
        if (!record) continue;
        records.set(id, record);
        if (this.pins.has(this.pinKey(record))) pinned.add(id);
      }
      const same = (a, b) => a && a.size === b.size && [...b.keys()].every(id => a.has(id));
      const edgesChanged = this.graph && this.version !== this.app.index.citationVersion && [...records.keys()].some(id =>
        this.app.index.citationChanges.get(id) > this.version
        && !same(new Set(this.graph.outgoing.get(id)), new Set(
          [...(this.app.index.citations.get(id)?.keys() || [])].filter(target => records.has(target))
        ))
      );
      if (edgesChanged || !same(this.graph?.ids, records) || !same(this.graph?.pinned, pinned)) {
        this.graph = new LocalLinkHierarchyModel.Forest(records, this.app.index.citations, pinned);
      }
      this.version = this.app.index.citationVersion;
      this.records = records;
      this.matches = matches;
      this.nativeIDs = visible;
      const actualSelection = this.tree.getSelectedItems()[0];
      const actualID = actualSelection?.id;
      if (actualID && actualID !== this.selectedID && !this.selectionPending) {
        this.selectedID = actualID;
        this.selectedKey = null;
        this.virtualSelection = null;
      }
      this.project();
      if (this.virtualSelection) {
        if (this.rows.some(row => row.id === this.virtualSelection)) await this.showDetails(this.virtualSelection);
        else if (!this.selectionPending) {
          this.virtualSelection = null;
          await this.pane.itemSelected();
        }
      }
    }

    project() {
      if (!this.visible || !this.graph || !this.state) return;
      this.scopeControl.value = this.state.wide ? "library" : "current";
      this.strategyControl.value = this.state.multi ? "multi" : "dedup";
      this.sortControl.value = this.state.sort;
      this.directionControl.textContent = this.state.descending ? "降序" : "升序";
      const depth = String(this.state.depth);
      this.depthControl.value = [...this.depthControl.options].some(option => option.value === depth) ? depth : "custom";
      const currentTop = this.rows?.[Math.floor(this.scroller.scrollTop / ROW_HEIGHT)];
      const field = this.state.sort;
      const compare = (a, b) => {
        const get = id => {
          const record = this.records.get(id);
          if (field === "year") return record.years[0] || "";
          if (field === "dateAdded") return this.app.z.Items.get(id)?.dateAdded || "";
          return record[field] || "";
        };
        const first = get(a), second = get(b);
        if (!first || !second) return Number(!!second) - Number(!!first) || a - b;
        return (this.state.descending ? -1 : 1) * collator.compare(first, second) || a - b;
      };
      const { rows: citations, truncated } = this.graph.visible({ state: this.state, compare, matches: this.matches });
      const rows = this.state.pieces.size ? citations.flatMap(row => {
        if (!this.state.pieces.has(row.key)) return [row];
        const item = this.app.z.Items.get(row.id);
        return [row, ...this.pieceIDs(item).map(id => ({
          id, key: row.key + "/piece-" + id, depth: row.depth + 1, parentID: row.id, match: row.match
        }))];
      }) : citations;
      this.rows = rows;
      this.rowByKey = new Map(rows.map(row => [row.key, row]));
      this.updateBranchGuides();
      if (!this.rowByKey.has(this.selectedKey)) {
        this.selectedKey = rows.find(row => row.id === this.selectedID && !row.alias)?.key
          || rows.find(row => row.id === this.selectedID)?.key;
      }
      if (currentTop && this.scroller.scrollTop > 0) {
        const index = rows.findIndex(row => row.key === currentTop.key);
        if (index >= 0 && rows[index] !== currentTop) {
          this.canvas.style.height = rows.length * ROW_HEIGHT + "px";
          this.scroller.scrollTop = index * ROW_HEIGHT + this.scroller.scrollTop % ROW_HEIGHT;
        }
      }
      const info = rows.length ? "" : this.matches ? "没有符合筛选条件的文献。" : "当前范围没有可显示的文献。";
      this.status.textContent = [info, truncated ? "当前展开内容太多。可折叠分支或切换为去重显示。" : "", this.message].filter(Boolean).join(" ");
      this.status.hidden = !this.status.textContent;
      this.requestPaint();
    }

    updateBranchGuides() {
      const markedParents = new Set();
      this.continuingBranches = new Set();
      this.deepest = 1;
      for (let i = this.rows.length - 1; i >= 0; i--) {
        const row = this.rows[i];
        this.deepest = Math.max(this.deepest, row.depth);
        if (row.depth === 1) continue;
        const parent = row.key.slice(0, row.key.lastIndexOf("/"));
        if (markedParents.has(parent)) this.continuingBranches.add(row.key);
        markedParents.add(parent);
      }
    }

    branchTracks(row) {
      const path = row.key.split("/");
      const tracks = [];
      let branch = path[0];
      for (let level = 1; level < path.length; level++) {
        branch += "/" + path[level];
        const elbow = level === path.length - 1;
        const continues = this.continuingBranches.has(branch);
        if (elbow || continues) tracks.push([level - 1, elbow, continues]);
      }
      return tracks;
    }

    pinKey(record) { return record.libraryID + "/" + record.key; }

    pieceIDs(item) {
      return item?.isRegularItem?.() ? [...item.getAttachments(), ...item.getNotes()] : [];
    }

    rowStatus(record) {
      if (!record.pdfIDs.length) return "无 PDF";
      const docs = record.pdfIDs.map(id => this.app.index.docs.get(id));
      if (docs.some(doc => !doc)) return "待分析";
      if (docs.some(doc => doc.status === "ocr-required")) return "需 OCR";
      if (docs.some(doc => doc.status === "error")) return "解析不完整";
      return "";
    }

    requestPaint() {
      if (!this.visible || this.frame) return;
      this.frame = this.win.requestAnimationFrame(() => {
        this.frame = null;
        try { this.paint(); } catch (error) { this.app.addLog(error); }
      });
    }

    paint() {
      if (!this.visible || !this.rows) return;
      this.columns.layout();
      this.canvas.style.height = this.rows.length * ROW_HEIGHT + "px";
      const start = Math.max(0, Math.floor(this.scroller.scrollTop / ROW_HEIGHT) - 5);
      const end = Math.min(this.rows.length, start + Math.ceil(this.scroller.clientHeight / ROW_HEIGHT) + 12);
      const nodes = new Map();
      let next = this.canvas.firstChild;
      for (let index = start; index < end; index++) {
        const row = this.rows[index];
        const record = this.records.get(row.id);
        const item = this.app.z.Items.get(row.id);
        let title, meta, icon, count;
        if (row.parentID) {
          if (!item || item.deleted) continue;
          title = item.getDisplayTitle();
          const filename = item.isFileAttachment() ? item.attachmentFilename : "";
          meta = filename !== title ? filename : "";
          icon = item.getItemTypeIconName();
        } else {
          title = record.title;
          count = this.pieceIDs(item).length;
          const labels = [row.cycle ? "循环引用" : row.shared ? "共享参考文献" : "",
            this.graph.pinned.has(row.id) ? "核心文献" : "",
            row.match ? "" : "路径", this.rowStatus(record)].filter(Boolean);
          const collections = this.state.wide && item ? item.getCollections()
            .map(id => this.app.z.Collections.get(id)?.name).filter(Boolean).join("、") || "未分类" : "";
          meta = [collections, ...labels].filter(Boolean).join(" · ");
        }
        const piecesOpen = !!count && this.state.pieces.has(row.key);
        const context = this.columns.context(item);
        const tracks = row.depth > 1 ? this.branchTracks(row) : null;
        const signature = JSON.stringify([context.signature, title, meta, icon, count, piecesOpen,
          row.expanded, row.expandable, row.alias, row.match, tracks]);
        let { node, signature: oldSignature } = this.rendered.get(row.key) || {};
        if (!node || oldSignature !== signature) {
          const replacement = this.createRow(row, { title, meta, icon, count, piecesOpen, context, tracks });
          if (node) {
            if (next === node) next = node.nextSibling;
            node.remove();
          }
          node = replacement;
        }
        if (node !== next) this.canvas.insertBefore(node, next);
        next = node.nextSibling;
        node.style.top = index * ROW_HEIGHT + "px";
        const selected = row.key === this.selectedKey;
        node.setAttribute("aria-selected", String(selected));
        if (selected) this.scroller.setAttribute("aria-activedescendant", node.id);
        nodes.set(row.key, { node, signature });
      }
      for (const [key, { node }] of this.rendered) if (!nodes.has(key)) node.remove();
      if (!nodes.has(this.selectedKey)) this.scroller.removeAttribute("aria-activedescendant");
      this.rendered = nodes;
    }

    createRow(row, { title, meta, icon, count, piecesOpen, context, tracks }) {
      const node = this.element("div", "", "locallink-row-" + row.key.replace(/\//g, "-"), "ll-row");
      node.setAttribute("role", "treeitem");
      node.setAttribute("aria-level", String(row.depth));
      node.dataset.path = row.key;
      node.dataset.itemId = row.id;
      node.dataset.depth = row.depth;
      if (row.parentID) node.dataset.piece = "";
      if (!row.match) node.dataset.context = "";
      if (row.alias) node.dataset.alias = "";
      if (row.cycle) node.dataset.cycle = "";
      const titleEntry = this.columns.entries.find(entry => entry.title);
      const titleColumn = this.element("div", "", "", "ll-column ll-title-column");
      titleColumn.dataset.column = titleEntry?.column.dataKey || "title";
      if (tracks) {
        const guides = this.element("span", "", "", "ll-tree-guides");
        guides.setAttribute("aria-hidden", "true");
        guides.style.setProperty("--ll-guide-count", row.depth - 1);
        for (const [level, elbow, continues] of tracks) {
          const line = this.element("span", "", "", "ll-guide-line");
          line.style.setProperty("--ll-guide-level", level);
          line.toggleAttribute("data-elbow", elbow);
          line.toggleAttribute("data-continues", continues);
          guides.append(line);
        }
        titleColumn.append(guides);
      }
      const expand = this.element(row.expandable ? "button" : "span", row.expandable ? (row.expanded ? "▾" : "▸") : "", "", "ll-expand");
      if (row.expandable) {
        node.setAttribute("aria-expanded", String(row.expanded));
        expand.type = "button";
        expand.tabIndex = -1;
        expand.dataset.action = "expand";
        expand.setAttribute("aria-label", row.expanded ? "折叠参考文献" : "展开参考文献");
        expand.title = expand.getAttribute("aria-label");
      }
      titleColumn.append(expand);
      if (row.cycle || row.shared) {
        const marker = this.element("span", row.cycle ? "↻" : "↗", "", "ll-branch-mark");
        marker.setAttribute("aria-hidden", "true");
        titleColumn.append(marker);
      }
      const label = titleEntry ? this.columns.cell(titleEntry, context, title) : this.element("span", title);
      if (icon && !label.querySelector(".icon-item-type")) {
        const itemIcon = this.element("span", "", "", "icon icon-css icon-16 icon-item-type ll-item-icon");
        itemIcon.dataset.itemType = icon;
        itemIcon.setAttribute("aria-hidden", "true");
        titleColumn.append(itemIcon);
      }
      const heading = this.element("span", "", "", "ll-heading");
      label.classList.add("ll-title");
      const displayedTitle = label.querySelector(".cell-text")?.textContent.trim();
      if (!label.title) label.title = displayedTitle && displayedTitle !== title ? displayedTitle + "\n" + title : title;
      heading.append(label);
      if (!row.parentID) {
        const pieces = this.element("button", "", "", "ll-pieces");
        const clip = this.element("span", "", "", "icon icon-css icon-16 icon-attachment");
        clip.setAttribute("aria-hidden", "true");
        pieces.append(clip, String(count));
        pieces.type = "button";
        pieces.tabIndex = -1;
        pieces.disabled = !count;
        pieces.dataset.action = "pieces";
        pieces.setAttribute("aria-expanded", String(piecesOpen));
        pieces.title = count ? `${piecesOpen ? "折叠" : "展开"}附件和笔记（${count}）` : "无附件或笔记";
        pieces.setAttribute("aria-label", pieces.title);
        heading.append(pieces);
      }
      titleColumn.append(heading);
      if (meta) {
        if (row.parentID && label.textContent.trim() === meta) meta = title;
      }
      if (meta && label.textContent.trim() !== meta) {
        const details = this.element("span", meta, "", "ll-meta");
        details.title = meta;
        titleColumn.append(details);
      }
      if (!titleEntry) node.append(titleColumn);
      for (const entry of this.columns.entries) {
        if (entry.title) node.append(titleColumn);
        else {
          const column = this.element("div", "", "", "ll-column");
          column.dataset.column = entry.column.dataKey;
          const value = this.columns.cell(entry, context, title);
          column.title = value.textContent.trim();
          column.append(value);
          node.append(column);
        }
      }
      return node;
    }

    eventRow(event) { return this.rowByKey?.get(event.target.closest?.("[data-path]")?.dataset.path); }

    click(event) {
      const row = this.eventRow(event);
      if (!row) return;
      this.scroller.focus({ preventScroll: true });
      const action = event.target.closest(".ll-expand, .ll-pieces")?.dataset.action;
      if (action === "expand") this.toggle(row);
      else if (action === "pieces") this.togglePieces(row);
      else this.run(() => this.select(row));
    }

    keydown(event) {
      const rows = this.rows;
      if (!rows?.length || event.defaultPrevented || event.target.closest?.("[data-ll-native-index]") ||
          event.altKey || event.ctrlKey || event.metaKey) return;
      const index = rows.findIndex(row => row.key === this.selectedKey);
      const row = rows[index];
      let select;
      switch (event.key) {
        case "ArrowUp": select = rows[Math.max(index - 1, 0)]; break;
        case "ArrowDown": select = rows[Math.min(index + 1, rows.length - 1)]; break;
        case "Home": select = rows[0]; break;
        case "End": select = rows.at(-1); break;
        case "ArrowLeft":
          if (row?.expanded) this.toggle(row);
          else if (row?.depth > 1) select = this.rowByKey.get(row.key.slice(0, row.key.lastIndexOf("/")));
          break;
        case "ArrowRight":
          if (row?.expanded) {
            let child = index + 1;
            while (rows[child]?.parentID === row.id) child++;
            select = rows[child];
          }
          else if (row?.expandable) this.toggle(row);
          break;
        case "Enter": if (row) this.run(() => this.activate(row, event)); break;
        case "ContextMenu":
        case "F10": {
          if (!row || event.key === "F10" && !event.shiftKey) return;
          const bounds = this.doc.getElementById(this.scroller.getAttribute("aria-activedescendant"))?.getBoundingClientRect();
          if (bounds) this.run(() => this.showRowMenu(row, event, this.win.mozInnerScreenX + bounds.left,
            this.win.mozInnerScreenY + bounds.bottom));
          break;
        }
        case " ":
          if (row?.expandable) this.toggle(row);
          break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (select) {
        this.scrollTo(select.key);
        this.run(() => this.select(select));
      }
    }

    select(row) {
      this.selectedKey = row.key;
      this.selectedID = row.id;
      this.message = "";
      this.requestPaint();
      const serial = this.selectionSerial = (this.selectionSerial || 0) + 1;
      this.selectionPending = true;
      const task = async () => {
        if (!this.visible || this.stopped || serial !== this.selectionSerial) return false;
        const item = this.app.z.Items.get(row.id);
        if (!item || item.deleted) return false;
        if (this.nativeIDs.has(row.parentID || row.id)) {
          const previous = this.virtualSelection;
          this.virtualSelection = null;
          const selected = await this.tree.selectItems([row.id], true, true);
          if (selected) {
            if (previous) await this.pane.itemSelected();
            return true;
          }
        }
        this.virtualSelection = row.id;
        if (this.tree.selection.count) {
          this.tree.selection.clearSelection();
          await this.pane.itemSelected();
        }
        if (this.visible && serial === this.selectionSerial) await this.showDetails(row.id);
        return false;
      };
      this.selectionTask = this.selectionTask.catch(error => this.app.addLog(error)).then(task)
        .finally(() => { if (serial === this.selectionSerial) this.selectionPending = false; });
      return this.selectionTask;
    }

    async showDetails(id) {
      const item = this.app.z.Items.get(id);
      if (!item || item.deleted || !this.visible) return;
      const itemPane = this.pane.itemPane;
      if (itemPane.data?.length === 1 && itemPane.data[0]?.id === id) return;
      itemPane.data = [item];
      itemPane.collectionTreeRows = this.tree.collectionTreeRows;
      itemPane.itemsView = this.tree;
      itemPane.editable = item.isEditable();
      itemPane.updateItemPaneButtons([item]);
      await itemPane.render();
    }

    async openPDF(id) {
      if (!(await this.app.openItem(id, true, false))) {
        this.message = "该文献没有可用的本机 PDF。";
        this.project();
      }
    }

    activate(row, event) {
      if (!row.parentID) return this.openPDF(row.id);
      const item = this.app.z.Items.get(row.id);
      if (item && !item.deleted) return this.pane.viewItems([item], event);
    }

    togglePieces(row) {
      if (!this.state.pieces.delete(row.key)) this.state.pieces.add(row.key);
      else if (this.selectedKey?.startsWith(row.key + "/piece-")) this.run(() => this.select(row));
      this.updateState();
    }

    fillPopup(actions) {
      this.popup.replaceChildren();
      for (const [label, run] of actions) {
        const entry = this.doc.createXULElement("menuitem");
        entry.setAttribute("label", label);
        entry.addEventListener("command", () => this.run(run), { once: true });
        this.popup.append(entry);
      }
    }

    showPopup(actions, x, y) {
      this.fillPopup(actions);
      this.popup.openPopupAtScreen(x + 1, y + 1, true);
    }

    async showRowMenu(row, event, x, y) {
      const native = await this.select(row);
      if (this.stopped || !this.visible || this.selectedID !== row.id) return;
      if (native && this.tree.getSelectedItems()[0]?.id === row.id) {
        await this.pane.onItemsContextMenuOpen(event, x, y);
      } else if (row.parentID) {
        this.showPopup([["打开", () => this.activate(row)],
          ["在文献库中定位", () => this.pane.selectItem(row.id, { inLibraryRoot: true })]], x, y);
      } else {
        this.showPopup(this.commands(row.id, row), x, y);
      }
    }

    commands(id, row) {
      return [
        ["打开文献条目", () => this.app.openItem(id)],
        ["打开 PDF", () => this.openPDF(id)],
        ["查看引用匹配详情", () => this.app.showDetails(id)],
        ...this.hierarchyCommands(() => id, row)
      ];
    }

    hierarchyCommands(getID, row) {
      return [
        ["设为核心文献", () => this.pin(getID(), true)],
        ["取消核心文献固定", () => this.pin(getID(), false)],
        ["查看上级引用文献", () => this.citers(getID())],
        ["展开全部下级参考文献", () => this.expand(getID(), row)],
        ["重新分析引用层级", () => this.reanalyze(getID())]
      ];
    }

    citers(id) {
      if (!id) return;
      const labels = this.app.index.links(id, "incoming").map(link => this.app.index.items.get(link.id)?.title).filter(Boolean);
      this.win.alert(labels.join("\n") || "当前索引还没有找到引用本文的库内文献。");
    }

    reanalyze(id) {
      if (!id) return;
      this.app.resume();
      this.app.enqueue([id], true, true);
      this.schedule(true);
    }

    pin(id, value) {
      const record = this.app.index.items.get(id);
      if (!record) return;
      const key = this.pinKey(record);
      if (value) this.pins.add(key);
      else this.pins.delete(key);
      this.saveSoon();
      this.schedule();
    }

    toggle(row) {
      if (!row.expandable) return;
      const { open, closed, branches } = this.state;
      if (row.expanded) {
        open.delete(row.key);
        branches.delete(row.key);
        closed.add(row.key);
      } else {
        open.add(row.key);
        closed.delete(row.key);
      }
      this.updateState();
    }

    async expand(id, row) {
      if (!id) return;
      if (!this.enabled) {
        this.setEnabled(true);
        await this.refresh();
      }
      const key = this.reveal(id, row);
      if (!key) return;
      for (const closed of this.state.closed) {
        if (closed === key || closed.startsWith(key + "/")) this.state.closed.delete(closed);
      }
      this.state.branches.add(key);
      this.updateState();
      this.scrollTo(key);
    }

    reveal(id, row) {
      if (!this.visible || !id) return;
      const path = row && !row.alias ? row.key.split("/") : this.graph.pathTo(id);
      if (!path.length || this.matches && !this.graph.included(this.matches).has(id)) return;
      let key = String(path[0]);
      for (const child of path.slice(1)) {
        this.state.open.add(key);
        this.state.closed.delete(key);
        key += "/" + child;
      }
      this.selectedID = id;
      this.selectedKey = key;
      this.updateState();
      this.scrollTo(key);
      return key;
    }

    scrollTo(key) {
      const index = this.rows.findIndex(row => row.key === key);
      if (index < 0) return;
      const top = index * ROW_HEIGHT;
      this.canvas.style.height = this.rows.length * ROW_HEIGHT + "px";
      const visibleHeight = this.scroller.clientHeight - this.columnHeader.offsetHeight;
      if (top < this.scroller.scrollTop || top + ROW_HEIGHT > this.scroller.scrollTop + visibleHeight) {
        this.scroller.scrollTop = Math.max(0, top - Math.floor(visibleHeight / 2));
      }
      this.requestPaint();
    }

    updateState(refresh = false) {
      this.message = "";
      this.saveSoon();
      if (refresh) this.schedule(true);
      else this.project();
    }

    saveSoon() {
      this.win.clearTimeout(this.saveTimer);
      this.saveTimer = this.win.setTimeout(() => this.save(), 300);
    }

    save() {
      const scopes = [...this.states].map(([key, state]) => [key, {
        ...state, open: [...state.open], closed: [...state.closed], branches: [...state.branches], pieces: [...state.pieces]
      }]);
      const data = { schema: 1, enabled: !!this.enabled, pins: [...this.pins], scopes };
      this.writer = this.writer.then(() => IOUtils.writeJSON(this.file, data, { tmpPath: this.file + ".tmp" }))
        .catch(error => this.app.addLog(error));
      return this.writer;
    }

    async stop() {
      this.stopped = true;
      this.win.clearTimeout(this.refreshTimer);
      this.win.clearTimeout(this.saveTimer);
      if (!this.panel) return;
      this.setVisible(false);
      if (this.frame) this.win.cancelAnimationFrame(this.frame);
      this.tree.onRefresh.removeListener(this.onRefresh);
      this.tree.onUpdate?.removeListener(this.onUpdate);
      this.resize.disconnect();
      this.columns.stop();
      this.popup.remove();
      this.panel.remove();
      this.switch.remove();
      this.style.remove();
      await this.save();
    }
  }

  global.LocalLinkHierarchy = Hierarchy;
})(globalThis);
