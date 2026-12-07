(function () {
  function bind(event) {
    const root = event.target;
    if (root.id !== "locallink-preferences") return;
    const app = Zotero.LocalLink;
    if (!app || app.prefBindings.has(root)) return;
    const get = key => root.querySelector("#locallink-" + key);
    const flags = ["highlight", "live", "background", "sync"].map(key => [key, get(key)]);
    const values = ["color", "strictness", "concurrency"].map(key => [key, get(key)]);
    for (const [key, node] of flags) {
      node.checked = app.settings[key];
      node.addEventListener("change", () => app.setSetting(key, node.checked));
    }
    for (const [key, node] of values) {
      node.addEventListener("change", () => app.setSetting(key, key === "concurrency" ? Number(node.value) : node.value));
    }
    const actions = {
      scan: () => { app.resume(); app.enqueue([...app.index.items.keys()]); },
      pause: () => app.pause(), resume: () => app.resume(),
      cancel: () => app.cancel(), clear: () => app.clearCache()
    };
    for (const [key, action] of Object.entries(actions)) get(key).addEventListener("command",
      () => Promise.resolve().then(action).catch(error => app.addLog(error)));
    const status = get("status");
    const log = get("log");
    app.prefBindings.set(root, () => {
      for (const [key, node] of flags) node.checked = app.settings[key];
      for (const [key, node] of values) {
        const value = String(app.settings[key]);
        if (node.value !== value) node.value = value;
      }
      status.textContent = app.statusText();
      log.textContent = app.log.map(entry => entry.time + " " + entry.message).join("\n") || "没有记录到错误。";
    });
    root.addEventListener("unload", () => app.prefBindings.delete(root), { once: true });
    document.removeEventListener("load", bind, true);
    app.updatePreferenceStatus();
  }
  document.addEventListener("load", bind, true);
})();
