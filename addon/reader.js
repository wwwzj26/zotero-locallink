/* Zotero 10 PDF viewer adapter. Uses ephemeral DOM only. */
(function (global) {
  "use strict";
  const HTML = "http://www.w3.org/1999/xhtml";
  const PAGE_EVENTS = ["pagesinit", "pagerendered", "scalechanging", "rotationchanging", "textlayerrendered"];
  class LocalLinkReader {
    constructor(app) { this.app = app; this.sessions = new Map(); this.retries = new Map(); }
    start() {
      this.toolbar = ({ reader }) => this.attach(reader);
      this.app.z.Reader.registerEventListener("renderToolbar", this.toolbar, this.app.pluginID);
      this.discover();
    }
    discover() {
      if (!this.app.settings.highlight) {
        for (const reader of this.sessions.keys()) this.detach(reader);
        for (const retry of this.retries.values()) clearTimeout(retry.timer);
        this.retries.clear();
        return;
      }
      for (const reader of this.app.z.Reader._readers || []) this.attach(reader);
    }
    tabChanged(event, ids) {
      if (event === "close") for (const reader of this.sessions.keys()) if (ids.includes(reader.tabID)) this.detach(reader);
      if (["add", "select", "load"].includes(event)) setTimeout(() => { if (!this.app.stopped) this.discover(); }, 100);
    }
    detach(reader) {
      const session = this.sessions.get(reader);
      if (!session) return;
      for (const view of session.views.values()) view.stop();
      this.sessions.delete(reader);
    }
    refresh() {
      this.discover();
      for (const [reader, session] of this.sessions) {
        if (reader._isTabClosed || reader._window?.closed || reader._iframeWindow?.closed) this.detach(reader);
        else for (const view of session.views.values()) view.rebuild();
      }
    }
    retry(reader) {
      const retry = this.retries.get(reader) || { tries: 0 };
      if (retry.timer || retry.tries >= 22) return;
      retry.tries++;
      retry.timer = setTimeout(() => {
        retry.timer = null;
        if (!this.app.stopped) this.attach(reader);
      }, 400);
      this.retries.set(reader, retry);
    }
    attach(reader) {
      if (this.app.stopped || !this.app.settings.highlight || !reader || reader._isTabClosed || reader._window?.closed
        || reader._type !== "pdf") return;
      const internal = reader._internalReader;
      const attachment = this.app.z.Items.get(reader.itemID);
      const source = attachment?.parentID;
      if (!source) return;
      const windows = [internal?._primaryView?._iframeWindow, internal?._secondaryView?._iframeWindow].filter(Boolean);
      if (!windows.length) { this.retry(reader); return; }
      let session = this.sessions.get(reader);
      if (!session) {
        session = { views: new Map(), queued: false };
        this.sessions.set(reader, session);
      }
      for (const [win, view] of session.views) if (!windows.includes(win)) {
        view.stop(); session.views.delete(win);
      }
      for (const win of windows) {
        try {
          const pageWindow = win.wrappedJSObject || win;
          const viewer = pageWindow.PDFViewerApplication;
          if (!viewer?.pdfViewer || !viewer.eventBus || !viewer.pdfDocument) {
            this.retry(reader); continue;
          }
          if (session.views.has(win)) continue;
          const view = new PDFOverlay(this.app, reader, win, viewer);
          session.views.set(win, view);
          view.rebuild();
        } catch (error) { this.app.addLog("阅读器适配：" + error.message); }
      }
      if (session.views.size) {
        clearTimeout(this.retries.get(reader)?.timer);
        this.retries.delete(reader);
      }
      if (!session.queued && this.app.ready) {
        session.queued = true;
        this.app.enqueue([source], false, true);
      }
    }
    stop() {
      this.app.z.Reader.unregisterEventListener("renderToolbar", this.toolbar);
      for (const reader of this.sessions.keys()) this.detach(reader);
      for (const retry of this.retries.values()) clearTimeout(retry.timer);
      this.retries.clear();
    }
  }
  class PDFOverlay {
    constructor(app, reader, win, viewer) {
      this.app = app; this.reader = reader; this.win = Cu.unwaiveXrays(win); this.viewer = viewer;
      this.doc = win.document; this.layers = new Map(); this.pages = new Map(); this.down = null;
      this.schedule = () => {
        if (!this.frame && !this.closed) this.frame = this.win.requestAnimationFrame(() => {
          this.frame = null;
          try { this.draw(); } catch (error) { this.app.addLog("阅读器显示：" + error.message); }
        });
      };
      this.mouseDown = event => {
        this.down = [event.clientX, event.clientY];
        this.selectionAtStart = !!this.doc.getSelection()?.toString();
      };
      this.mouseMove = event => this.hover(event);
      this.click = event => this.activate(event);
      this.leave = () => this.hide();
      this.systemCapture = { capture: true, mozSystemGroup: true };
      this.win.addEventListener("mousedown", this.mouseDown, this.systemCapture, true);
      this.win.addEventListener("mousemove", this.mouseMove, this.systemCapture, true);
      this.win.addEventListener("click", this.click, this.systemCapture, true);
      this.doc.addEventListener("scroll", this.leave, true);
      this.doc.addEventListener("mouseleave", this.leave, true);
      this.win.addEventListener("pagehide", this.leave);
      this.listeners = [];
      for (const name of PAGE_EVENTS) {
        const handler = Cu.exportFunction(() => this.schedule(), this.win.wrappedJSObject || this.win);
        viewer.eventBus.on(name, handler);
        this.listeners.push([name, handler]);
      }
    }
    rebuild() {
      const docID = this.reader.itemID;
      const doc = this.app.index.docs.get(docID);
      this.pages.clear();
      if (doc && this.app.settings.highlight) {
        doc.refs.forEach((ref, index) => {
          const match = this.app.index.refs.get(`${docID}:${index}`)?.match;
          const record = this.app.index.items.get(match?.id);
          if (!record) return;
          for (const [page, ...position] of ref.positions) {
            if (!this.pages.has(page)) this.pages.set(page, []);
            this.pages.get(page).push({ record, position, index });
          }
        });
      }
      this.schedule();
    }
    draw() {
      if (this.closed) return;
      for (const layer of this.layers.values()) layer.remove();
      this.layers.clear();
      const color = /^#[a-f0-9]{6}$/i.test(this.app.settings.color) ? this.app.settings.color : "#82dba1";
      for (const [index, lines] of this.pages) {
        const page = this.viewer.pdfViewer.getPageView(index);
        const div = page?.div;
        if (!div?.isConnected || !page.viewport || !page.pdfPage) continue;
        const layer = this.doc.createElementNS(HTML, "div");
        layer.className = "locallink-reference-layer";
        layer.setAttribute("aria-hidden", "true");
        layer.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:3";
        const scaleX = div.clientWidth / page.viewport.width || 1;
        const scaleY = div.clientHeight / page.viewport.height || 1;
        for (const { record, position, index: ref } of lines) {
          const rect = Cu.cloneInto(position, this.win.wrappedJSObject || this.win);
          const [x1, y1, x2, y2] = page.viewport.convertToViewportRectangle(rect);
          const mark = this.doc.createElementNS(HTML, "span");
          mark.className = "locallink-reference-mark";
          mark.dataset.locallinkTarget = record.id;
          mark.dataset.locallinkReference = ref;
          mark.style.cssText = `position:absolute;left:${Math.min(x1, x2) * scaleX}px;top:${Math.min(y1, y2) * scaleY}px;width:${Math.abs(x1 - x2) * scaleX}px;height:${Math.abs(y1 - y2) * scaleY}px;border-radius:2px;background:${color}55;pointer-events:none`;
          layer.append(mark);
        }
        div.append(layer);
        this.layers.set(index, layer);
      }
    }
    inPointerMode() {
      const reader = this.reader._internalReader;
      const tool = reader?._state?.tool?.type || reader?._primaryView?._annotationLayer?._tool?.type;
      return !tool || tool === "pointer";
    }
    hit(event) {
      const page = event.target?.closest?.(".page");
      if (!page || !this.inPointerMode() || event.target.closest("a, button, [contenteditable=true], .annotationLayer, .annotation")) return;
      const index = Number(page.getAttribute("data-page-number")) - 1;
      const layer = this.layers.get(index);
      if (!layer) return;
      for (const mark of layer.children) {
        const box = mark.getBoundingClientRect();
        if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) {
          return Number(mark.dataset.locallinkTarget);
        }
      }
    }
    hide() { if (this.tip) this.tip.hidden = true; }
    hover(event) {
      if (event.buttons || this.doc.getSelection()?.toString()) { this.hide(); return; }
      const record = this.app.index.items.get(this.hit(event));
      if (!record) { this.hide(); return; }
      if (!this.tip) {
        this.tip = this.doc.createElementNS(HTML, "div");
        this.tip.className = "locallink-reference-tooltip";
        this.tip.style.cssText = "position:fixed;z-index:2147480000;pointer-events:none;max-width:340px;padding:7px 10px;background:#172820;color:white;border-radius:5px;font:12px/1.45 system-ui;box-shadow:0 2px 10px #0004";
        this.doc.body.append(this.tip);
      }
      this.tip.textContent = [record.title, record.authors?.join("、") || record.author, record.years[0],
        record.pdfIDs.length ? "点击打开 PDF 或条目" : "点击定位条目"].filter(Boolean).join(" · ");
      this.tip.hidden = false;
      this.tip.style.left = Math.max(5, Math.min(event.clientX + 12, this.win.innerWidth - this.tip.offsetWidth - 5)) + "px";
      this.tip.style.top = Math.max(5, Math.min(event.clientY + 17, this.win.innerHeight - this.tip.offsetHeight - 5)) + "px";
    }
    activate(event) {
      clearTimeout(this.clickTimer);
      if (event.button || event.detail > 1 || event.ctrlKey || event.metaKey || event.altKey
        || event.shiftKey || this.selectionAtStart || this.doc.getSelection()?.toString() || !this.down
        || Math.hypot(event.clientX - this.down[0], event.clientY - this.down[1]) > 4) return;
      const id = this.hit(event);
      if (!id) return;
      this.hide();
      this.clickTimer = setTimeout(() => {
        if (!this.closed && !this.doc.getSelection()?.toString()) {
          this.app.openItem(id, true).catch(error => this.app.addLog(error));
        }
      }, 260);
    }
    stop() {
      this.closed = true;
      clearTimeout(this.clickTimer);
      try {
        if (this.frame) this.win.cancelAnimationFrame(this.frame);
        for (const [name, handler] of this.listeners) this.viewer.eventBus.off(name, handler);
        for (const layer of this.layers.values()) layer.remove();
        this.tip?.remove();
        this.win.removeEventListener("mousedown", this.mouseDown, this.systemCapture);
        this.win.removeEventListener("mousemove", this.mouseMove, this.systemCapture);
        this.win.removeEventListener("click", this.click, this.systemCapture);
        this.doc.removeEventListener("scroll", this.leave, true);
        this.doc.removeEventListener("mouseleave", this.leave, true);
        this.win.removeEventListener("pagehide", this.leave);
      } catch {}
      this.layers.clear();
    }
  }
  global.LocalLinkReader = LocalLinkReader;
})(globalThis);
