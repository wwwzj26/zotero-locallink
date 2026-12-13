async function exerciseModeSwitch({ app, main, wait, assert, work }) {
  const view = app.hierarchy;
  const { switch: strip, listMode, hierarchyMode } = view;
  const toolbar = main.document.getElementById("zotero-toolbar-item-tree");
  const search = main.document.getElementById("zotero-tb-search");
  const host = main.document.getElementById("zotero-items-pane");
  const active = (selected, other) => selected.getAttribute("aria-pressed") === "true" &&
    other.getAttribute("aria-pressed") === "false";
  const unobstructed = () => {
    const row = strip.getBoundingClientRect();
    const pane = host.getBoundingClientRect();
    const buttons = [listMode, hierarchyMode];
    return row.height > 0 && row.top >= toolbar.getBoundingClientRect().bottom - 1 &&
      row.top >= search.getBoundingClientRect().bottom - 1 && row.bottom <= pane.top + 1 &&
      buttons.every(button => {
        const rect = button.getBoundingClientRect();
        const label = button.firstElementChild;
        return rect.width >= 90 && rect.left >= pane.left && rect.right <= pane.right &&
          label.scrollWidth <= label.clientWidth + 1 &&
          button.contains(main.document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      });
  };
  const capture = async name => {
    const row = strip.getBoundingClientRect();
    const top = Math.floor(toolbar.getBoundingClientRect().top);
    const left = Math.max(0, Math.floor(row.left));
    const width = Math.min(Math.floor(row.width), main.innerWidth - left);
    const height = Math.ceil(row.bottom - top + 30);
    const canvas = main.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawWindow(main, left, top, width, height, "rgb(255,255,255)");
    const data = main.atob(canvas.toDataURL("image/png").split(",")[1]);
    await IOUtils.write(PathUtils.join(work, name), Uint8Array.from(data, char => char.charCodeAt(0)));
  };
  const original = { width: main.outerWidth, height: main.outerHeight };
  const theme = "browser.theme.toolbar-theme";
  const previousTheme = Services.prefs.prefHasUserValue(theme) ? Services.prefs.getIntPref(theme) : null;
  const input = Components.classes["@mozilla.org/text-input-processor;1"]
    .createInstance(Components.interfaces.nsITextInputProcessor);
  const press = (key, code) => {
    const event = new main.KeyboardEvent("", { key, code });
    input.keydown(event);
    input.keyup(event);
  };
  try {
    main.resizeTo(1280, 860);
    await wait(() => main.outerWidth >= 1120 && unobstructed() && !hierarchyMode.disabled,
      "both mode labels fully visible below the native toolbar at wide size");
    assert(listMode.textContent === "普通列表" && hierarchyMode.textContent === "引文层级" &&
      listMode.title && hierarchyMode.title && active(listMode, hierarchyMode) && !view.visible,
    "ordinary mode exposes both labels, tooltips and selected state");
    Services.prefs.setIntPref(theme, 1);
    await wait(() => main.matchMedia("(prefers-color-scheme: light)").matches, "light theme applied");
    await capture("locallink-view-modes-light.png");
    assert(input.beginInputTransactionForTests(main), "Gecko keyboard input is ready");
    listMode.focus();
    press("Tab", "Tab");
    assert(main.document.activeElement === hierarchyMode, "Tab reaches the hierarchy option");
    press("Enter", "Enter");
    await wait(() => view.visible && active(hierarchyMode, listMode), "Enter selects hierarchy mode");
    main.resizeTo(940, 740);
    await wait(() => main.outerWidth < 1020 && unobstructed(), "both mode labels unobstructed at narrow size");
    Services.prefs.setIntPref(theme, 0);
    await wait(() => main.matchMedia("(prefers-color-scheme: dark)").matches, "dark theme applied");
    hierarchyMode.blur();
    await capture("locallink-view-modes-dark.png");
    listMode.focus();
    press(" ", "Space");
    await wait(() => !view.visible && active(listMode, hierarchyMode), "Space selects ordinary mode");
    hierarchyMode.click();
    await wait(() => view.visible && active(hierarchyMode, listMode), "direct selection opens hierarchy mode");
    listMode.click();
    await wait(() => !view.visible && active(listMode, hierarchyMode), "direct selection restores the native list");
    assert(unobstructed(), "resize, theme, keyboard and pointer mode switching passed");
  } finally {
    if (previousTheme === null) Services.prefs.clearUserPref(theme);
    else Services.prefs.setIntPref(theme, previousTheme);
    main.resizeTo(original.width, original.height);
  }
}
