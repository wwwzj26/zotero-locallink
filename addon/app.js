/* global IOUtils, PathUtils, Services, ChromeUtils */
(function (global) {
  "use strict";
  const HTML = "http://www.w3.org/1999/xhtml";
  const SCHEMA = 1;
  const DEFAULTS = {
    highlight: true, live: true, background: true, sync: false,
    color: "#82dba1", strictness: "strict", concurrency: 1
  };
  const PREF = "extensions.zotero.locallink.";
  const MAX_PDF_SIZE = 160 * 1024 * 1024;
  const errorText = error => String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 240);
  const nativeKey = (libraryID, source, target) => `${libraryID}:${source}:${target}`;
  const nativePair = (libraryID, a, b) => a < b ? nativeKey(libraryID, a, b) : nativeKey(libraryID, b, a);

  class LocalLinkApp {
    constructor(zotero, core, Reader, id, root) {
      this.z = zotero; this.core = core; this.pluginID = id; this.root = root;
      this.settings = { ...DEFAULTS };
      this.index = new core.Index(); this.Reader = Reader;
      this.attachmentOwners = new Map(); this.owned = new Map(); this.ownedBySource = new Map();
      this.suppressed = new Set();
      this.queue = new Map(); this.running = new Map(); this.pendingItems = new Map();
      this.views = new Map(); this.log = []; this.menuNodes = new Map(); this.preflisteners = [];
      this.prefBindings = new Map();
      this.progress = { total: 0, done: 0, paused: false, last: "" };
      this.generation = 0; this.writer = Promise.resolve(); this.nativeWriter = Promise.resolve();
      this.changeWriter = Promise.resolve(); this.ready = false; this.stopped = false;
    }
    readSetting(key) {
      try { return this.z.Prefs.get(PREF + key, true) ?? DEFAULTS[key]; }
      catch { return DEFAULTS[key]; }
    }
    setSetting(key, value) {
      if (key in DEFAULTS) this.z.Prefs.set(PREF + key, value, true);
    }
    addLog(message) {
      this.log.push({ time: new Date().toISOString(), message: errorText(message) });
      if (this.log.length > 80) this.log.shift();
      this.updatePreferenceStatus();
    }
    async start() {
      await this.z.initializationPromise;
      await this.z.uiReadyPromise;
      if (this.stopped) return;
      this.win = this.z.getMainWindow();
      this.dir = PathUtils.join(this.z.DataDirectory.dir, "locallink");
      this.file = PathUtils.join(this.dir, "state.json");
      this.ownershipFile = PathUtils.join(this.dir, "native-ownership.json");
      await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
      for (const key of Object.keys(DEFAULTS)) {
        this.settings[key] = this.readSetting(key);
        const observer = this.z.Prefs.registerObserver(PREF + key, () => this.settingChanged(key), true);
        this.preflisteners.push(observer);
      }
      this.index.strictness = this.settings.strictness;
      this.reader = new this.Reader(this, this.core);
      await this.registerUI();
      if (this.stopped) return;
      this.reader.start();
      this.observer = this.z.Notifier.registerObserver({ notify: (event, type, ids, extra) => {
        if (type === "item") this.notify(event, ids, extra);
        else if (type === "tab") this.reader.tabChanged(event, ids);
      } }, ["item", "tab"], "locallink");
      await this.loadIndex();
      if (this.stopped) return;
      this.hierarchy = new LocalLinkHierarchy(this);
      await this.hierarchy.start().catch(error => this.addLog(error));
      if (this.stopped) return;
      this.ready = true;
      this.changed(true);
      if (this.settings.background) this.enqueue([...this.index.items.keys()]);
      this.reader.discover();
      this.launchChanges();
    }
    async loadIndex() {
      let state;
      try {
        if (await IOUtils.exists(this.file)) {
          state = await IOUtils.readJSON(this.file);
          if (state.schema !== SCHEMA) {
            await IOUtils.copy(this.file, PathUtils.join(this.dir, "state-backup-" + Date.now() + ".json"));
            this.addLog("检测到旧版解析缓存，已备份并重建。");
            state = null;
          }
        }
      } catch (error) { this.addLog("读取缓存失败：" + errorText(error)); }
      try {
        if (await IOUtils.exists(this.ownershipFile)) {
          const saved = await IOUtils.readJSON(this.ownershipFile);
          if (saved.schema !== 1 || !Array.isArray(saved.owned)) throw new Error("无法识别原生关联归属文件");
          for (const [, relation] of saved.owned) this.rememberNative(relation);
          this.suppressed = new Set(saved.suppressed || []);
        }
      } catch (error) { this.ownershipBlocked = true; this.addLog(error); }
      let count = 0;
      for (const library of this.z.Libraries.getAll()) {
        if (["feed", "publications"].includes(library.libraryType)) continue;
        try {
          await library.waitForDataLoad("item");
          const items = await this.z.Items.getAll(library.libraryID, true, false);
          for (const item of items) {
            const record = this.record(item);
            if (!record) continue;
            this.index.putItem(item.id, record);
            for (const id of record.pdfIDs) this.attachmentOwners.set(id, record.id);
            if (++count % 100 === 0) await this.z.Promise.delay(1);
          }
        } catch (error) { this.addLog("加载文献库失败：" + errorText(error)); }
      }
      for (const [id, doc] of state?.documents || []) {
        const source = this.index.items.get(doc.source);
        if (!source || source.key !== doc.sourceKey || !source.pdfIDs.includes(id) || !Array.isArray(doc.refs)) continue;
        this.index.putDocument(id, doc);
        if (++count % 70 === 0) await this.z.Promise.delay(1);
      }
    }
    record(item) {
      if (!item?.isRegularItem?.() || item.deleted) return null;
      const creators = item.getCreators();
      const author = creators.find(c => c.creatorTypeID === this.z.CreatorTypes.getID("author")) || creators[0];
      const pdfIDs = item.getAttachments().filter(id => {
        const attachment = this.z.Items.get(id);
        return attachment?.isPDFAttachment() && !attachment.deleted;
      });
      return {
        id: item.id, key: item.key, libraryID: item.libraryID,
        title: item.getField("title") || this.z.getString("general.untitled"),
        author: author?.lastName || author?.name || "",
        authors: creators.filter(c => c.creatorTypeID === this.z.CreatorTypes.getID("author"))
          .slice(0, 5).map(c => [c.firstName, c.lastName].filter(Boolean).join(" ")),
        years: this.core.years(item.getField("date")),
        dois: this.core.doiKeys(item.getField("DOI") || (item.getField("extra") || "").match(/^DOI:\s*(.+)$/im)?.[1]),
        pdfIDs
      };
    }
    notify(event, ids, extra) {
      if (!["add", "modify", "trash", "delete", "restore"].includes(event)) return;
      let ownershipChanged = false;
      for (const id of ids) {
        this.pendingItems.set(Number(id), extra?.[id]?.parentID);
        const record = this.index.items.get(Number(id));
        const item = this.z.Items.get(Number(id));
        if (!record) continue;
        for (const target of this.ownedBySource.get(`${record.libraryID}:${record.key}`) || []) {
          if (!item || event === "delete" || !item.relatedItems.includes(target)) {
            this.forgetNative({ libraryID: record.libraryID, source: record.key, target });
            ownershipChanged = true;
          }
        }
      }
      if (ownershipChanged) {
        this.nativeWriter = this.nativeWriter.then(() => this.writeOwnership()).catch(error => this.addLog(error));
      }
      this.launchChanges();
    }
    launchChanges() {
      if (!this.ready || this.stopped || !this.pendingItems.size) return;
      clearTimeout(this.changeTimer);
      this.changeTimer = setTimeout(() => {
        const items = this.pendingItems;
        this.pendingItems = new Map();
        this.changeWriter = this.changeWriter.then(() => this.updateItems(items)).catch(error => this.addLog(error));
      }, 180);
    }
    async updateItems(items) {
      if (this.stopped) return;
      const sources = new Set();
      for (const [id, parent] of items) {
        const item = await this.z.Items.getAsync(id);
        const oldParent = this.attachmentOwners.get(id);
        for (const source of [parent, item?.parentID, oldParent]) if (source) sources.add(Number(source));
        if (item?.isRegularItem?.() || this.index.items.has(id)) sources.add(id);
      }
      let reindexed = false;
      for (const id of sources) {
        const item = await this.z.Items.getAsync(id);
        const previous = this.index.items.get(id);
        const record = this.record(item);
        for (const attachment of previous?.pdfIDs || []) {
          if (!record?.pdfIDs.includes(attachment)) {
            this.attachmentOwners.delete(attachment);
            this.index.removeDocument(attachment);
          }
        }
        for (const attachment of record?.pdfIDs || []) this.attachmentOwners.set(attachment, id);
        // Keep the metadata current even when automatic background parsing is paused.
        if (this.index.putItem(id, record, this.settings.live)) reindexed = true;
        if (record?.pdfIDs.length && this.settings.background && this.settings.live) this.enqueue([id]);
        if (!record) this.queue.delete(id);
      }
      if (sources.size) {
        this.hierarchy?.schedule(true);
        this.changed(reindexed);
      } else this.hierarchy?.schedule();
    }
    settingChanged(key) {
      this.settings[key] = this.readSetting(key);
      if (key === "strictness") {
        this.index.strictness = this.settings.strictness;
        for (const id of this.index.refs.keys()) this.index.rematch(id);
      }
      if (key === "background" && this.settings.background && this.ready) this.enqueue([...this.index.items.keys()]);
      if (key === "concurrency") this.pump();
      if (key === "live" && this.settings.live) {
        for (const id of this.index.refs.keys()) this.index.rematch(id);
        if (this.settings.background && this.ready) this.enqueue([...this.index.items.keys()]);
      }
      if (key === "live" || key === "highlight") this.reader?.discover();
      this.changed(key === "sync" || key === "live" || key === "strictness");
    }
    changed(graphChanged = false) {
      if (this.stopped) return;
      clearTimeout(this.changeViewTimer);
      this.changeViewTimer = setTimeout(() => {
        if (!this.stopped) {
          this.reader?.refresh();
          this.hierarchy?.schedule();
          for (const [body, view] of this.views) {
            if (body.isConnected) this.render(body, view);
            else this.views.delete(body);
          }
          this.updatePreferenceStatus();
        }
      }, 85);
      if (this.ready) {
        this.scheduleSave();
        if (this.settings.sync && graphChanged) this.scheduleNative();
      }
    }
    scheduleSave() {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.save().catch(error => this.addLog(error)), 700);
    }
    save() {
      if (!this.file) return this.writer;
      const state = { schema: SCHEMA, documents: [...this.index.docs] };
      this.writer = this.writer.catch(error => this.addLog(error)).then(() =>
        IOUtils.writeJSON(this.file, state, { tmpPath: this.file + ".tmp" }));
      return this.writer;
    }
    enqueue(ids, force = false, urgent = false) {
      if (this.stopped) return;
      if (this.queue.size === 0 && this.running.size === 0) this.progress = { ...this.progress, total: 0, done: 0 };
      for (const id of new Set(ids)) {
        if (!this.index.items.get(id)?.pdfIDs.length) continue;
        if (this.running.has(id) && !force || this.queue.has(id) && !force && !urgent) continue;
        if (!this.queue.has(id)) this.progress.total++;
        const job = { force: force || this.queue.get(id)?.force, urgent };
        this.queue.set(id, job);
      }
      this.pump();
      this.updatePreferenceStatus();
    }
    pump() {
      if (this.stopped || !this.ready || this.progress.paused) return;
      const limit = Math.max(1, Math.min(3, Number(this.settings.concurrency) || 1));
      while (this.running.size < limit && this.queue.size) {
        const [id, job] = [...this.queue].find(([id, job]) => job.urgent && !this.running.has(id))
          || [...this.queue].find(([id]) => !this.running.has(id)) || [];
        if (!id) return;
        this.queue.delete(id);
        const token = this.generation;
        const promise = this.scan(id, job.force, token).catch(error => {
          if (token === this.generation && !this.stopped) this.addLog(error);
        }).finally(() => {
          this.running.delete(id);
          if (this.stopped) return;
          if (token === this.generation) this.progress.done++;
          this.updatePreferenceStatus();
          this.changed();
          this.pump();
        });
        this.running.set(id, promise);
      }
    }
    pause() { this.progress.paused = true; this.updatePreferenceStatus(); }
    resume() { this.progress.paused = false; this.pump(); this.updatePreferenceStatus(); }
    cancel() {
      this.generation++;
      this.queue.clear();
      this.progress = { ...this.progress, paused: true, total: 0, done: 0, last: "扫描已取消" };
      this.updatePreferenceStatus();
    }
    async pdfBridge() {
      if (this.bridge) return this.bridge;
      if (this.bridgePromise) return this.bridgePromise;
      this.bridgePromise = new Promise((resolve, reject) => {
        const doc = this.win.document;
        const root = doc.documentElement;
        const script = doc.createElementNS(HTML, "script");
        const request = Services.uuid.generateUUID().toString().slice(1, -1);
        const clear = () => {
          root.removeEventListener("ZoteroLocalLinkPDFReady", receive);
          clearTimeout(timeout);
          script.remove();
          this.bridgeAbort = null;
        };
        const receive = event => {
          if (event.detail?.request !== request) return;
          clear();
          this.bridge = event.detail.bridge;
          resolve(this.bridge);
        };
        const fail = () => { clear(); reject(new Error("无法加载 Zotero 内置 PDF 引擎")); };
        const timeout = setTimeout(fail, 12000);
        this.bridgeAbort = fail;
        root.addEventListener("ZoteroLocalLinkPDFReady", receive);
        script.addEventListener("error", fail, { once: true });
        script.type = "module";
        // A Zotero window can outlive the plugin instance that loaded this module.
        script.src = "chrome://zotero-locallink/content/pdf-bridge.mjs?request=" + request;
        root.append(script);
      }).catch(error => { this.bridgePromise = null; throw error; });
      return this.bridgePromise;
    }
    async scan(id, force, token) {
      const source = this.index.items.get(id);
      if (!source) return;
      for (const attachmentID of source.pdfIDs) {
        if (token !== this.generation || this.stopped) break;
        const attachment = await this.z.Items.getAsync(attachmentID);
        let result, sig;
        let task;
        try {
          const path = await attachment?.getFilePathAsync();
          if (!path || !await IOUtils.exists(path)) {
            this.index.removeDocument(attachmentID);
            continue;
          }
          const stat = await IOUtils.stat(path);
          sig = [path, stat.size, stat.lastModified].join("|");
          const cached = this.index.docs.get(attachmentID);
          if (!force && cached?.signature === sig && cached.status !== "error") {
            if (!this.settings.live) {
              cached.refs.forEach((_, i) => this.index.rematch(`${attachmentID}:${i}`));
              this.changed(true);
            }
            continue;
          }
          if (stat.size > MAX_PDF_SIZE) throw new Error("PDF 大于 160 MB，已跳过");
          this.progress.last = source.title;
          const bridge = await this.pdfBridge();
          task = bridge.open(await IOUtils.read(path));
          const pdf = await task.promise;
          result = await this.core.extractPDF(pdf, (page, count) => {
            this.progress.last = `${source.title} · 读取第 ${page + 1}/${count} 页`;
            this.updatePreferenceStatus();
          }, () => token === this.generation && !this.stopped);
        } catch (error) {
          if (token !== this.generation || this.stopped) return;
          result = { status: "error", refs: [], error: errorText(error) };
          this.addLog(`${source.title}：${errorText(error)}`);
        } finally {
          await task?.destroy().catch(error => this.addLog(error));
        }
        if (!result || token !== this.generation || this.stopped || !this.index.items.get(id)?.pdfIDs.includes(attachmentID)) continue;
        this.index.putDocument(attachmentID, { source: id, sourceKey: source.key, libraryID: source.libraryID, signature: sig, ...result });
        this.changed(true);
        await this.z.Promise.delay(1);
      }
    }
    async clearCache() {
      if (!this.win.confirm("清理 LocalLink 的解析缓存和引文索引？")) return;
      this.cancel();
      for (const id of [...this.index.docs.keys()]) this.index.removeDocument(id);
      await this.save();
      this.changed();
    }
    async openItem(id, pdf = false, fallback = true) {
      const item = await this.z.Items.getAsync(id);
      if (!item || item.deleted) return false;
      if (pdf) {
        for (const attachment of await item.getBestAttachments()) {
          if (attachment.isPDFAttachment() && await attachment.fileExists()) {
            await this.z.Reader.open(attachment.id);
            return true;
          }
        }
      }
      if (!fallback) return false;
      const win = this.z.getMainWindow();
      win.Zotero_Tabs.select("zotero-pane");
      await win.ZoteroPane.selectItem(id);
      return true;
    }
    scheduleNative() {
      if (this.ownershipBlocked || this.nativeTimer) return;
      this.nativeTimer = setTimeout(() => {
        this.nativeTimer = null;
        this.nativeWriter = this.nativeWriter.then(() => this.syncNative()).catch(error => this.addLog(error));
      }, 1300);
    }
    writeOwnership() {
      return IOUtils.writeJSON(this.ownershipFile, { schema: 1, owned: [...this.owned], suppressed: [...this.suppressed] },
        { tmpPath: this.ownershipFile + ".tmp" });
    }
    rememberNative(relation) {
      const { libraryID, source, target } = relation;
      this.owned.set(nativeKey(libraryID, source, target), relation);
      const owner = `${libraryID}:${source}`;
      if (!this.ownedBySource.has(owner)) this.ownedBySource.set(owner, new Set());
      this.ownedBySource.get(owner).add(target);
    }
    forgetNative({ libraryID, source, target }) {
      this.owned.delete(nativeKey(libraryID, source, target));
      const owner = `${libraryID}:${source}`;
      const targets = this.ownedBySource.get(owner);
      targets?.delete(target);
      if (targets?.size === 0) this.ownedBySource.delete(owner);
      this.suppressed.add(nativePair(libraryID, source, target));
    }
    async syncNative() {
      if (!this.settings.sync || this.ownershipBlocked || this.stopped) return;
      for (const source of this.index.outgoing.keys()) {
        const item = await this.z.Items.getAsync(source);
        if (!item?.isEditable() || item.deleted) continue;
        for (const link of this.index.links(source, "outgoing")) {
          if (!this.settings.sync || this.stopped) return;
          if (!link.refs.some(ref => ref.method === "DOI" || ref.method === "完整标题" && ref.score >= 0.98)) continue;
          const target = await this.z.Items.getAsync(link.id);
          if (!target?.isEditable() || target.deleted || item.libraryID !== target.libraryID) continue;
          const libraryID = item.libraryID;
          if (this.suppressed.has(nativePair(libraryID, item.key, target.key))) continue;
          const alreadyRelated = () => item.relatedItems.includes(target.key) || target.relatedItems.includes(item.key);
          if (alreadyRelated()) continue;
          const added = await this.z.DB.executeTransaction(async () => {
            if (alreadyRelated() || !this.settings.sync || this.stopped) return false;
            item.addRelatedItem(target);
            target.addRelatedItem(item);
            await item.save({ skipDateModifiedUpdate: true });
            await target.save({ skipDateModifiedUpdate: true });
            return true;
          });
          if (!added) continue;
          this.rememberNative({ libraryID, source: item.key, target: target.key });
          this.rememberNative({ libraryID, source: target.key, target: item.key });
          await this.writeOwnership();
        }
      }
    }
    async undoNative(ids) {
      if (this.ownershipBlocked || !this.win.confirm("撤销所选文献中由 LocalLink 创建的原生关联？")) return;
      const wasSync = this.settings.sync;
      if (wasSync) this.setSetting("sync", false);
      const selected = new Set(ids.map(id => this.z.Items.get(id)).filter(Boolean).map(item => item.libraryKey));
      this.nativeWriter = this.nativeWriter.catch(error => this.addLog(error)).then(async () => {
        const removed = [];
        await this.z.DB.executeTransaction(async () => {
          for (const relation of this.owned.values()) {
            const { libraryID, source: sourceKey, target: targetKey } = relation;
            if (!selected.has(`${libraryID}/${sourceKey}`) && !selected.has(`${libraryID}/${targetKey}`)) continue;
            const source = await this.z.Items.getByLibraryAndKeyAsync(libraryID, sourceKey);
            const target = await this.z.Items.getByLibraryAndKeyAsync(libraryID, targetKey);
            if (!source?.isEditable() || !target) continue;
            if (await source.removeRelatedItem(target)) await source.save({ skipDateModifiedUpdate: true });
            removed.push(relation);
          }
        });
        for (const relation of removed) this.forgetNative(relation);
        await this.writeOwnership();
      });
      await this.nativeWriter;
      this.changed();
    }
    async stop() {
      this.stopped = true;
      this.generation++;
      clearTimeout(this.saveTimer); clearTimeout(this.changeTimer);
      clearTimeout(this.changeViewTimer); clearTimeout(this.nativeTimer);
      this.bridgeAbort?.();
      if (this.observer) this.z.Notifier.unregisterObserver(this.observer);
      for (const observer of this.preflisteners) this.z.Prefs.unregisterObserver(observer);
      this.reader?.stop();
      await this.hierarchy?.stop().catch(error => this.addLog(error));
      if (this.section) this.z.ItemPaneManager.unregisterSection(this.section);
      if (this.prefs) this.z.PreferencePanes.unregister(this.prefs);
      this.prefBindings.clear();
      for (const node of this.menuNodes.values()) node.remove();
      for (const [win, handler] of this.menuHooks || []) win.removeEventListener("popupshowing", handler, true);
      await Promise.allSettled([...this.running.values(), this.nativeWriter, this.changeWriter]);
      if (this.ready) await this.save().catch(error => this.z.logError(error));
    }
  }

  Object.assign(LocalLinkApp.prototype, {
    async registerUI() {
      this.section = this.z.ItemPaneManager.registerSection({
        paneID: "locallink-citations", pluginID: this.pluginID,
        header: { l10nID: "locallink-citations-heading", icon: this.root + "local.svg" },
        sidenav: { l10nID: "locallink-citations-heading", icon: this.root + "local.svg" },
        onInit: ({ body, doc }) => doc.l10n?.addResourceIds(["locallink.ftl"]),
        onItemChange: ({ item, setEnabled }) => { setEnabled(!!item?.isRegularItem()); },
        onRender: ({ body, item }) => this.render(body, item?.id),
        onDestroy: ({ body }) => this.views.delete(body)
      });
      const prefs = await this.z.PreferencePanes.register({
        pluginID: this.pluginID, id: "locallink-settings", label: "LocalLink 本地文献关联",
        src: this.root + "prefs.xhtml", scripts: [this.root + "prefs-ui.js"], image: this.root + "local.svg"
      });
      if (this.stopped) {
        this.z.PreferencePanes.unregister(prefs);
        return;
      }
      this.prefs = prefs;
      this.installMenus(this.win);
    },
    installMenus(win) {
      if (!win || this.menuHooks?.has(win)) return;
      this.menuHooks ||= new Map();
      const handler = event => {
        const popup = event.target;
        if (!["zotero-itemmenu", "zotero-collectionmenu"].includes(popup?.id)) return;
        const id = `locallink-${popup.id}`;
        if (popup.querySelector(`#${id}`)) return;
        const doc = win.document;
        const menu = doc.createXULElement("menu");
        menu.id = id;
        menu.setAttribute("label", "LocalLink 文献关联");
        const sub = doc.createXULElement("menupopup");
        menu.append(sub);
        const selected = () => win.ZoteroPane.getSelectedItems().map(item => item.parentID || item.id);
        const collection = () => win.ZoteroPane.getSelectedCollection();
        const allInLibrary = () => [...this.index.items.values()].filter(r =>
          r.libraryID === win.ZoteroPane.getSelectedLibraryID()).map(r => r.id);
        const actions = [
          ["扫描选中文献的参考文献", () => { this.resume(); this.enqueue(selected(), false, true); }],
          ["扫描当前分类", () => { const c = collection(); if (c) { this.resume(); this.enqueue(c.getChildItems(true)); } }],
          ["扫描整个当前文献库", () => { this.resume(); this.enqueue(allInLibrary()); }],
          ["重新解析选中文献", () => { this.resume(); this.enqueue(selected(), true, true); }],
          ["查看匹配详情", () => this.showDetails(selected()[0])],
          ["撤销本插件创建的关联", () => this.undoNative(selected())]
        ];
        if (popup.id === "zotero-itemmenu" && this.hierarchy?.panel) {
          actions.push(...this.hierarchy.hierarchyCommands(() => selected()[0]));
        }
        for (const [label, run] of actions) {
          const item = doc.createXULElement("menuitem");
          item.setAttribute("label", label);
          item.addEventListener("command", () => Promise.resolve().then(run).catch(error => this.addLog(error)));
          sub.append(item);
        }
        popup.append(menu);
        this.menuNodes.set(popup, menu);
      };
      this.menuHooks.set(win, handler);
      win.addEventListener("popupshowing", handler, true);
    },
    showDetails(id) {
      const lines = [];
      for (const [key, ref] of this.index.refs) {
        if (ref.source !== id) continue;
        const target = this.index.items.get(ref.match?.id);
        lines.push(`${target ? target.title + " · " + ref.match.method + " · " + ref.match.score.toFixed(2) : ref.match.reason}\n${ref.ref.raw}`);
      }
      const win = this.z.getMainWindow();
      win.alert(lines.slice(0, 80).join("\n\n") || "没有已解析的参考文献。");
    },
    render(body, id) {
      this.views.set(body, id);
      const doc = body.ownerDocument;
      const elem = (tag, text) => {
        const node = doc.createElementNS(HTML, tag);
        if (text) node.textContent = text;
        return node;
      };
      const wrap = elem("div");
      wrap.setAttribute("data-locallink-pane", "");
      wrap.style.cssText = "display:grid;gap:6px;padding:2px 8px 6px;overflow-wrap:anywhere";
      if (id) {
        for (const [kind, label] of [["outgoing", "本文引用"], ["incoming", "引用本文"]]) {
          const links = this.index.links(id, kind);
          const group = elem("div");
          group.dataset.locallinkDirection = kind;
          const heading = elem("strong", `${label}（${links.length} 篇）`);
          group.append(heading);
          for (const link of links) {
            const record = this.index.items.get(link.id);
            if (!record) continue;
            const row = elem("div");
            row.style.cssText = "display:flex;align-items:start;gap:4px;margin-block:4px";
            const open = elem("button", record.title);
            open.type = "button";
            open.dataset.locallinkItem = link.id;
            open.style.cssText = "color:LinkText;text-align:start;background:transparent;border:0;padding:0;font:inherit;white-space:normal;cursor:pointer";
            open.title = link.refs.map(ref => `${ref.method} ${ref.score.toFixed(2)}`).join("，");
            open.addEventListener("click", () => this.openItem(link.id).catch(error => this.addLog(error)));
            const info = elem("div", `${record.author || "作者未知"} · ${record.years[0] || "年份未知"} · ${record.pdfIDs.length ? "PDF 状态检查中" : "无 PDF"}`);
            info.style.opacity = "0.76";
            const main = elem("div");
            main.style.cssText = "flex:1;min-width:0";
            main.append(open, info);
            row.append(main);
            if (record.pdfIDs.length) {
              const pdf = elem("button", "打开 PDF");
              pdf.type = "button"; pdf.disabled = true;
              pdf.addEventListener("click", () => this.openItem(link.id, true).catch(error => this.addLog(error)));
              row.append(pdf);
              this.hasLocalPDF(record).then(exists => {
                if (!info.isConnected) return;
                info.textContent = `${record.author || "作者未知"} · ${record.years[0] || "年份未知"} · ${exists ? "PDF 可用" : "PDF 文件不在本机"}`;
                pdf.disabled = !exists;
              }).catch(error => this.addLog(error));
            }
            group.append(row);
          }
          wrap.append(group);
        }
        const docStates = this.index.items.get(id)?.pdfIDs.map(a => this.index.docs.get(a)).filter(Boolean) || [];
        if (docStates.some(state => state.status === "ocr-required")) wrap.append(elem("small", "无法提取参考文献，请先进行 OCR。"));
        else if (docStates.some(state => state.status === "error")) wrap.append(elem("small", "部分 PDF 解析失败。可在设置中查看日志。"));
        else if (docStates.some(state => state.status === "no-references")) wrap.append(elem("small", "部分 PDF 未找到可识别的参考文献区。"));
      }
      body.replaceChildren(wrap);
    },
    async hasLocalPDF(record) {
      for (const id of record.pdfIDs) {
        const attachment = await this.z.Items.getAsync(id);
        if (attachment && !attachment.deleted && await attachment.fileExists()) return true;
      }
      return false;
    },
    updatePreferenceStatus() {
      for (const [root, refresh] of this.prefBindings) {
        if (root.isConnected) refresh();
        else this.prefBindings.delete(root);
      }
    },
    statusText() {
      const state = this.progress.paused ? "暂停" : this.running.size ? "扫描中" : this.queue.size ? "等待" : this.ready ? "空闲" : "初始化";
      return `${state} · ${this.progress.done}/${this.progress.total} · 已缓存 ${this.index.docs.size} 份 PDF · 未匹配 ${this.index.unmatched.size} 条${this.progress.last ? "\n" + this.progress.last : ""}`;
    }
  });
  global.LocalLinkApp = LocalLinkApp;
})(globalThis);
