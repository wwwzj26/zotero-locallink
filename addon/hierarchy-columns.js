/* Zotero 10 native column adapter. The citation tree owns layout and selection. */
(function (global) {
  "use strict";

  const COLUMN_PREF = "extensions.zotero.locallink.columnLayout";
  const INDENT = 22;

  class HierarchyColumns {
    constructor(view, nativeHost) {
      this.view = view;
      this.tree = view.tree;
      this.host = nativeHost;
      this.manager = view.app.z.ItemTreeManager;
      this.window = view.win;
      this.adoptedWidths = new Map();
      this.savedWidths = new Map();
      this.widthGeneration = 0;
      try {
        const saved = JSON.parse(view.app.z.Prefs.get(COLUMN_PREF, true) || "{}");
        this.savedWidths = new Map(saved.widths || []);
        this.pinTitle = saved.pinTitle === true;
      } catch (error) {
        view.app.addLog(error);
      }
      view.pinTitleControl.setAttribute("aria-pressed", String(!!this.pinTitle));
      view.columnHeader.addEventListener("contextmenu", event => {
        event.preventDefault();
        this.tree._displayColumnPickerMenu?.(event);
      });
      this.revision = 0;
      this.clock = 0;
      this.itemRevisions = new Map();
      this.providerRedraws = new Set();
      this.badCells = new Set();
      this.requestPaint = () => view.requestPaint();
      this.headerResize = new this.window.ResizeObserver(this.requestPaint);
      this.headerChanges = new this.window.MutationObserver(this.requestPaint);
      try {
        this.NativeRow = this.window.require("zotero/itemTreeRow").ZoteroItemTreeRow;
      } catch (error) {
        view.app.addLog(error);
      }
      this.observer = view.app.z.Notifier.registerObserver({ notify: (event, type, ids) => {
        if (type === "itemtree" || event === "redraw" && !ids.length) this.invalidate(event === "redraw");
        else if (type === "item-tag" || ["add", "modify", "delete", "trash", "restore", "redraw", "refresh"].includes(event)) {
          // Some providers maintain display state outside Zotero's item data and only send redraw.
          // Mark just the affected items. A redraw with no IDs covers all rows.
          if (!ids.length) this.invalidate();
          else {
            for (const id of ids) {
              const itemID = Number(String(id).split("-")[0]);
              if (!Number.isInteger(itemID)) continue;
              this.itemRevisions.set(itemID, ++this.clock);
              if (event === "redraw") this.providerRedraws.add(itemID);
              else this.providerRedraws.delete(itemID);
            }
            this.requestPaint();
          }
        }
      } }, ["item", "item-tag", "itemtree"], "locallink-columns", 90);
    }

    invalidate(redraw = false) {
      this.revision++;
      this.redraw = redraw;
      this.itemRevisions.clear();
      this.providerRedraws.clear();
      this.requestPaint();
    }

    layout() {
      const nativeHeader = this.host.querySelector(".virtualized-table-header");
      const columns = this.tree.tree?._getColumns?.() || this.tree._getColumns?.() || [];
      const visible = columns.filter(column => !column.hidden && !column.disabled);
      const primary = visible.find(column => column.dataKey === "title") || visible.find(column => column.primary) || visible[0];
      const observed = [];
      const viewportWidth = this.view.panel.clientWidth;
      const entries = visible.map((column, index) => {
        const label = nativeHeader?.querySelector(".label." + this.window.CSS.escape(column.dataKey));
        const header = label?.closest(".cell");
        if (header) observed.push(header);
        const title = column === primary;
        const min = Math.max(title ? 156 : column.iconLabel ? 36 : 56, Number(column.minWidth) || 0);
        const scope = this.tree.viewType + "/" + column.dataKey;
        const nativePref = this.nativeWidth(column.dataKey);
        const measured = header?.getBoundingClientRect().width;
        let adopted = this.adoptedWidths.get(scope);
        if (measured > 0 && (!adopted || adopted.nativePref !== nativePref || adopted.generation !== this.widthGeneration ||
            viewportWidth >= adopted.viewportWidth)) {
          adopted = { width: measured, nativePref, viewportWidth, generation: this.widthGeneration };
          this.adoptedWidths.set(scope, adopted);
        }
        const saved = this.savedWidths.get(scope);
        const width = saved?.nativePref === nativePref && Number.isFinite(saved.width) ? saved.width :
          adopted?.width || measured || parseFloat(column.width) || (title ? 260 : 100);
        return { column, label, width: Math.max(min, width), min, scope, first: index === 0, title };
      });
      if (nativeHeader !== this.nativeHeader || observed.length !== this.observed?.length ||
          observed.some((node, i) => node !== this.observed[i])) {
        this.nativeHeader = nativeHeader;
        this.observed = observed;
        this.headerResize.disconnect();
        this.headerChanges.disconnect();
        for (const node of observed) this.headerResize.observe(node);
        if (nativeHeader) {
          this.headerChanges.observe(nativeHeader, { subtree: true, childList: true, characterData: true,
            attributes: true, attributeFilter: ["class", "title", "aria-label"] });
        }
      }
      const signature = JSON.stringify(entries.map(({ column, label, width }) =>
        [column.dataKey, column.label, column.sortDirection, column.className, label?.textContent]));
      if (signature !== this.signature) {
        this.signature = signature;
        const headings = entries.map(({ column, label, title }) => {
          const heading = this.view.element("div", "", "", "ll-column-header");
          heading.dataset.column = column.dataKey;
          heading.toggleAttribute("data-primary", title);
          heading.draggable = true;
          const name = label?.getAttribute("title") || label?.textContent || column.label || column.dataKey;
          heading.title = name;
          heading.setAttribute("role", "columnheader");
          heading.setAttribute("aria-label", name);
          if (column.sortDirection) heading.setAttribute("aria-sort", column.sortDirection === 1 ? "ascending" : "descending");
          if (label) {
            const copy = label.cloneNode(true);
            copy.inert = true;
            for (const node of [copy, ...copy.querySelectorAll("[id]")]) node.removeAttribute("id");
            heading.append(copy);
            const indicator = label.parentElement.querySelector(".sort-indicator");
            if (indicator) heading.append(indicator.cloneNode(true));
          } else heading.textContent = name;
          this.bindHeader(heading, name, column.dataKey);
          return heading;
        });
        this.view.columnHeader.replaceChildren(...headings);
        this.view.columnHeader.hidden = !entries.length;
      }
      this.entries = entries;
      this.applyWidths();
      this.sortedItems = this.tree.getSortedItems();
    }

    nativeWidth(key) {
      const value = parseFloat(this.tree._getColumnPrefs()?.[key]?.width);
      return Number.isFinite(value) ? value : null;
    }

    minWidth(entry) {
      return entry.title ? Math.max(entry.min, ((this.view.deepest || 1) - 1) * INDENT + 118) : entry.min;
    }

    applyWidths() {
      const { panel, scroller, columnHeader } = this.view;
      const widths = this.entries.map(entry => {
        const requested = this.resize?.key === entry.column.dataKey ? this.resize.width : entry.width;
        return Math.max(this.minWidth(entry), requested);
      });
      const titleWidth = widths[this.entries.findIndex(entry => entry.title)] || 260;
      const grid = widths.map(width => width + "px").join(" ") || "1fr";
      if (grid !== this.grid) {
        this.grid = grid;
        panel.style.setProperty("--ll-columns", grid);
        panel.style.setProperty("--ll-table-width", widths.reduce((sum, width) => sum + width, 0) + "px");
      }
      const pin = !!this.pinTitle && titleWidth < scroller.clientWidth - 56;
      panel.toggleAttribute("data-pin-title", pin);
      for (let i = 0; i < widths.length; i++) {
        const grip = columnHeader.children[i]?.lastElementChild;
        if (!grip) continue;
        const value = String(Math.round(widths[i]));
        if (grip.getAttribute("aria-valuenow") !== value) grip.setAttribute("aria-valuenow", value);
        grip.setAttribute("aria-valuemin", String(this.minWidth(this.entries[i])));
      }
    }

    saveColumnLayout() {
      this.view.app.z.Prefs.set(COLUMN_PREF, JSON.stringify({
        pinTitle: !!this.pinTitle, widths: [...this.savedWidths]
      }), true);
    }

    togglePin() {
      this.pinTitle = !this.pinTitle;
      this.view.pinTitleControl.setAttribute("aria-pressed", String(this.pinTitle));
      this.saveColumnLayout();
      this.applyWidths();
    }

    entry(key) {
      return this.entries?.find(entry => entry.column.dataKey === key);
    }

    commitWidth(key, requested) {
      const entry = this.entry(key);
      if (!entry || !Number.isFinite(requested)) return;
      const width = Math.max(this.minWidth(entry), requested);
      const { column } = entry;
      // Fixed-width and third-party-only columns can still be resized in the
      // hierarchy. Native resizable columns also retain the edit in Zotero.
      if (!column.fixedWidth && column.zoteroPersist?.includes("width")) {
        try {
          this.tree.tree._columns.onResize({ [key]: width }, true);
        } catch (error) {
          this.warn(key, error);
        }
      }
      this.savedWidths.set(entry.scope, { width, nativePref: this.nativeWidth(key) });
      entry.width = width;
      this.saveColumnLayout();
      this.applyWidths();
    }

    bindHeader(heading, name, key) {
      const grip = this.view.element("span", "", "", "ll-resizer");
      grip.tabIndex = 0;
      grip.setAttribute("role", "separator");
      grip.setAttribute("aria-orientation", "vertical");
      grip.setAttribute("aria-label", "调整「" + name + "」列宽");
      grip.title = "拖动调整列宽，双击适应内容";
      grip.addEventListener("pointerdown", event => {
        if (event.button !== 0 || this.resize) return;
        event.preventDefault();
        grip.focus({ preventScroll: true });
        grip.setPointerCapture(event.pointerId);
        const width = heading.getBoundingClientRect().width;
        const direction = this.window.getComputedStyle(heading).direction === "rtl" ? -1 : 1;
        this.resize = { key, id: event.pointerId, start: event.clientX, original: width, width, direction };
        this.view.panel.setAttribute("data-resizing-column", "");
      });
      grip.addEventListener("pointermove", event => {
        const drag = this.resize;
        if (drag?.id !== event.pointerId) return;
        const entry = this.entry(key);
        if (!entry) return;
        drag.width = Math.max(this.minWidth(entry), drag.original + (event.clientX - drag.start) * drag.direction);
        this.applyWidths();
      });
      const finish = (event, commit) => {
        const drag = this.resize;
        if (drag?.id !== event.pointerId) return;
        this.resize = null;
        this.view.panel.removeAttribute("data-resizing-column");
        if (commit && drag.width !== drag.original) this.commitWidth(key, drag.width);
        else this.applyWidths();
      };
      grip.addEventListener("pointerup", event => finish(event, true));
      grip.addEventListener("lostpointercapture", event => finish(event, false));
      grip.addEventListener("dblclick", event => {
        event.stopPropagation();
        this.fitWidth(key);
      });
      grip.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Enter"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Enter") this.fitWidth(key);
        else this.commitWidth(key, heading.getBoundingClientRect().width + (event.key === "ArrowLeft" ? -12 : 12));
      });
      heading.append(grip);
      heading.addEventListener("dragstart", event => {
        if (event.target.closest(".ll-resizer") || this.resize) { event.preventDefault(); return; }
        this.draggedColumn = key;
        event.dataTransfer.setData("text/plain", name);
        event.dataTransfer.effectAllowed = "move";
      });
      heading.addEventListener("dragover", event => {
        if (!this.draggedColumn || this.draggedColumn === key) return;
        event.preventDefault();
        const rect = heading.getBoundingClientRect();
        const rtl = this.window.getComputedStyle(heading).direction === "rtl";
        heading.dataset.drop = (event.clientX > rect.left + rect.width / 2) !== rtl ? "after" : "before";
        event.dataTransfer.dropEffect = "move";
      });
      heading.addEventListener("dragleave", () => delete heading.dataset.drop);
      heading.addEventListener("drop", event => {
        if (!this.draggedColumn || !heading.dataset.drop) return;
        event.preventDefault();
        const table = this.tree.tree;
        const columns = table._getColumns();
        const source = columns.findIndex(column => column.dataKey === this.draggedColumn);
        const target = columns.findIndex(column => column.dataKey === key);
        if (source >= 0 && target >= 0) table._columns.setOrder(source, target + Number(heading.dataset.drop === "after"));
        delete heading.dataset.drop;
        this.draggedColumn = null;
        this.requestPaint();
      });
      heading.addEventListener("dragend", () => { this.draggedColumn = null; });
    }

    fitWidth(key) {
      const view = this.view;
      const cells = [view.columnHeader, ...view.canvas.children].map(row =>
        [...row.children].find(cell => cell.dataset.column === key)).filter(Boolean);
      const measure = view.element("div", "", "", "ll-column-measure");
      const copies = cells.map(cell => {
        const copy = cell.cloneNode(true);
        copy.removeAttribute("data-primary");
        copy.querySelector(".ll-resizer")?.remove();
        for (const node of copy.querySelectorAll("[id]")) node.removeAttribute("id");
        return copy;
      });
      measure.inert = true;
      measure.append(...copies);
      view.panel.append(measure);
      const width = Math.max(0, ...copies.map(copy => copy.getBoundingClientRect().width));
      measure.remove();
      this.commitWidth(key, Math.ceil(width + 12));
    }

    nativeIndex(item, sorted = this.sortedItems) {
      if (!item || this.window.Zotero_Tabs.selectedType !== "library") return null;
      const index = this.tree.getRowIndexByID(item.treeViewID);
      // Some renderers use getRow(index), others use getSortedItems()[index].
      if (!Number.isInteger(index) || this.tree.getRow(index)?.ref?.id !== item.id ||
          sorted?.[index]?.id !== item.id) return null;
      return index;
    }

    context(item) {
      const index = this.nativeIndex(item);
      const revision = this.itemRevisions.get(item?.id) || 0;
      return { item, index, data: null,
        signature: [this.revision, revision, this.manager.customColumnUpdateID, index, this.signature].join("|") };
    }

    warn(key, error) {
      if (this.badCells.has(key)) return;
      this.badCells.add(key);
      this.view.app.addLog(`引文层级的 ${key} 列已降级：${error?.message || error}`);
    }

    dataFor(context, column, fallbackTitle, nativeRow) {
      const { item, index } = context;
      const key = column.dataKey;
      if (!item) return "";
      if (index !== null && context.data === null) {
        try {
          context.cached = !!this.tree._rowCache?.[item.treeViewID];
          context.data = this.tree._getRowData(index);
        } catch (error) {
          context.data = {};
          this.warn("原生行数据", error);
        }
      }
      if (this.manager.isCustomColumn(key)) {
        // Rich callbacks can depend on the native row, which may not exist in a different scope.
        if (index === null && column.renderCell) return "";
        const redraw = context.cached && (this.redraw || this.providerRedraws.has(item.id));
        if (!redraw && key in (context.data || {})) return context.data[key];
        return this.manager.getCustomCellData(item, key) ?? "";
      }
      if (key in (context.data || {})) return context.data[key];
      if (key === "title") return fallbackTitle;
      if (key === "year") return nativeRow?.getField("date", true)?.slice(0, 4).replace(/^0000$/, "") || "";
      if (key === "itemType") return nativeRow?.getTypeLabel() || "";
      if (key === "numNotes") return nativeRow?.numNotes() || "";
      if (key === "addedBy") return nativeRow?.getAddedBy() || "";
      if (key === "lastModifiedBy") return nativeRow?.getLastModifiedBy() || "";
      if (key === "lastRead") {
        const date = item.getItemLastRead();
        return date ? new Date(date * 1000).toLocaleString() : "";
      }
      if (key === "hasAttachment" || key === "feed") return "";
      return nativeRow?.getField(key) ?? "";
    }

    cell(entry, context, fallbackTitle) {
      const { column, first } = entry;
      const { item, index } = context;
      const nativeRow = index !== null ? this.tree.getRow(index) : item && this.NativeRow ? new this.NativeRow(item, 0, false) : null;
      let value = entry.title ? fallbackTitle : "";
      try {
        if (item) value = this.dataFor(context, column, fallbackTitle, nativeRow);
        if (index !== null) {
          const cell = this.tree._renderCell(index, value, column, first);
          if (cell?.nodeType === 1) {
            cell.dataset.llNativeIndex = index;
            return cell;
          }
        }
        if (nativeRow && !this.manager.isCustomColumn(column.dataKey)) {
          const cell = nativeRow.renderCell(null, String(value ?? ""), { ...column, renderCell: null }, first, { includeTrashed: false });
          if (first) cell.prepend(nativeRow.getIcon());
          return cell;
        }
      } catch (error) {
        this.warn(column.dataKey, error);
      }
      const cell = this.view.element("span", typeof value === "string" || typeof value === "number" ? String(value) : "", "", "cell");
      if (first && nativeRow) cell.prepend(nativeRow.getIcon());
      return cell;
    }

    guard(event, row) {
      const original = event.target.closest?.("[data-ll-native-index]");
      if (!original || !row) return;
      const index = Number(original.dataset.llNativeIndex);
      const item = this.view.app.z.Items.get(row.id);
      const realRow = item && this.tree.getRow(index)?.ref?.id === item.id;
      if (!realRow || this.nativeIndex(item, this.tree.getSortedItems()) !== index) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.requestPaint();
        return;
      }
      // Native cells run after selection in Zotero. Preserve that ordering for handlers
      // that read the selected item, e.g. journal tags or rating controls.
      if (event.type === "mousedown" || event.type === "click") {
        const selection = this.tree.selection;
        if (this.view.selectedKey !== row.key) {
          this.view.selectedKey = row.key;
          this.view.selectedID = row.id;
          this.view.virtualSelection = null;
          this.requestPaint();
        }
        if (selection.count !== 1 || !selection.isSelected(index)) selection.select(index);
      }
    }

    stop() {
      this.headerResize.disconnect();
      this.headerChanges.disconnect();
      this.view.app.z.Notifier.unregisterObserver(this.observer);
    }
  }

  global.LocalLinkHierarchyColumns = HierarchyColumns;
})(globalThis);
