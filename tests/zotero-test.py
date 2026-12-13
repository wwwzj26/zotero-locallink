"""Run the packaged XPI in a disposable Windows Zotero profile."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import time
import zipfile


def pdf(path, pages):
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    page_ids = []
    for lines in pages:
        next_id = len(objects) + 1
        page_ids.append(next_id)
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {next_id + 1} 0 R >>".encode())
        content = []
        for x, y, text in lines:
            escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            content.append(f"BT /F1 11 Tf 1 0 0 1 {x} {y} Tm ({escaped}) Tj ET")
        stream = "\n".join(content).encode("ascii")
        objects.append(f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream")
    kids = " ".join(f"{i} 0 R" for i in page_ids)
    objects[1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode()
    data = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(data)
    data.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        data.extend(f"{offset:010} 00000 n \n".encode())
    data.extend(f"trailer\n<< /Root 1 0 R /Size {len(offsets)} >>\nstartxref\n{xref}\n%%EOF\n".encode())
    path.write_bytes(data)


INSTALL = """
const z = Services.wm.getMostRecentWindow("navigator:browser").Zotero;
await z.uiReadyPromise;
if (!z.DataDirectory.dir.endsWith("library")) throw new Error("Unsafe profile");
const manager = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager;
const result = [];
for (const path of values.filter(Boolean)) {
  const file = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
  file.initWithPath(path);
  const install = await manager.getInstallForFile(file);
  if (install.error) {
    let diagnostic = "";
    try { const probe = await manager.installTemporaryAddon(file); await probe.uninstall(); }
    catch (error) { diagnostic = String(error) + " " + JSON.stringify(error.additionalErrors); }
    const messages = Services.console.getMessageArray().map(m => m.message).filter(m => /invalid XPI|extension.*error|locallink/i.test(m));
    throw new Error("Install error " + install.error + " " + diagnostic + " " + messages.slice(-6).join(" | "));
  }
  await install.install();
  const addon = install.addon;
  result.push({ id: addon.id, version: addon.version, active: addon.isActive, appDisabled: addon.appDisabled });
}
await z.Promise.delay(1200);
return { version: z.version, dir: z.DataDirectory.dir, installed: result,
  ready: z.LocalLink?.ready, logs: z.LocalLink?.log, section: z.LocalLink?.section };
"""


LEGACY_CACHE = """
const z = Zotero;
const app = z.LocalLink;
if (!app?.ready) throw new Error("Previous LocalLink version did not start");
const addLegacyItem = async (title, doi) => {
  const item = new z.Item("journalArticle");
  item.libraryID = z.Libraries.userLibraryID;
  item.setField("title", title);
  if (doi) item.setField("DOI", doi);
  await item.saveTx();
  return item;
};
const retained = await addLegacyItem("LocalLink retained source");
const cited = await addLegacyItem("LL Legacy Reference", "10.5555/ll-legacy");
const retainedPDF = await z.Attachments.importFromFile({
  file: PathUtils.join(values[0], "hierarchy-legacy.pdf"), parentItemID: retained.id
});
for (let i = 0; i < 160; i++) {
  if (app.index.links(retained.id, "outgoing").some(link => link.id === cited.id)) break;
  await z.Promise.delay(100);
}
if (!app.index.docs.has(retainedPDF.id) || !app.index.links(retained.id, "outgoing").some(link => link.id === cited.id)) {
  throw new Error("Legacy edge was not cached");
}
app.setSetting("background", false);
await app.save();
return { source: retained.id, pdf: retainedPDF.id, cited: cited.id };
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--zotero", required=True)
    parser.add_argument("--xpi", required=True, type=Path)
    parser.add_argument("--style", type=Path)
    parser.add_argument("--display-plugin", action="append", type=Path, default=[],
                        help="Install an additional local XPI for column compatibility tests")
    parser.add_argument("--upgrade-from", type=Path,
                        help="First run a previous LocalLink version and retain a populated cache for upgrade testing")
    parser.add_argument("--style-graph", action="store_true",
                        help="Check the real graph interface of Ethereal Style 6.1.7")
    parser.add_argument("--style-only", action="store_true",
                        help="Install only the provided Style XPI to collect a baseline log")
    parser.add_argument("--work", required=True, type=Path)
    parser.add_argument("--install-only", action="store_true")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if args.upgrade_from and (args.resume or args.style_only):
        raise SystemExit("--upgrade-from requires a fresh LocalLink test")
    if args.style_graph and (not args.style or args.style_only or args.resume or args.install_only):
        raise SystemExit("--style-graph requires a full test and the Style XPI")
    if args.style_only:
        if not args.style or args.resume:
            raise SystemExit("--style-only requires --style and a fresh profile")
        args.install_only = True
    work = args.work.resolve()
    marker = work / ".locallink-isolated-test"
    if args.resume and not marker.is_file():
        raise SystemExit("--resume requires an existing LocalLink test profile")
    if not args.resume and work.exists() and any(work.iterdir()):
        raise SystemExit("Use a new, empty directory for the isolated test")
    work.mkdir(parents=True, exist_ok=True)
    marker.touch(exist_ok=True)
    profile = work / "profile"
    data = work / "library"
    profile.mkdir(exist_ok=True)
    data.mkdir(exist_ok=True)
    if args.style and not args.resume:
        # Fictional data in the isolated Style cache exercises its real journal renderers offline.
        fixture = {"LocalLink Compatibility Journal": {"rank": {"sciif": "3.25", "sci": "Q2"}}}
        (data / "zoterostyle.json").write_text(json.dumps(fixture), encoding="utf8")
    prefs = {
        "extensions.autoDisableScopes": 0, "extensions.logging.enabled": True,
        "extensions.zotero.useDataDir": True, "extensions.zotero.dataDir": str(data),
        "extensions.zotero.firstRun2": False, "extensions.zotero.automaticScraperUpdates": False,
        "extensions.zoteroWinWordIntegration.skipInstallation": True,
        "extensions.zoteroOpenOfficeIntegration.skipInstallation": True,
        "app.update.enabled": False, "extensions.update.enabled": False,
        "network.proxy.type": 1, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 9,
        "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": 9,
        "network.proxy.share_proxy_settings": True,
    }
    (profile / "user.js").write_text("".join(
        f"user_pref({json.dumps(key)}, {json.dumps(value)});\n" for key, value in prefs.items()), encoding="utf8")
    pdf(work / "numbered.pdf", [
        [(45, 735, "LocalLink fixture: body-only DOI 10.1234/outside"), (45, 240, "References"),
         (45, 210, "[1] Silva, R. (2019). Vibrotactile controls in"), (65, 195, "vehicle cabins. 10.1234/silva"),
         (45, 178, "[2] Chen, W. (2021). Feedback for a driving display.")],
        [(65, 745, "Journal of Interaction. 10.1234/chen"), (45, 726, "[3] Nobody, A. (2022). Unavailable paper. 10.1234/unavailable"),
         (45, 700, "Appendix A"), (45, 680, "Do not link 10.1234/outside.")]
    ])
    pdf(work / "unnumbered.pdf", [[(45, 735, "Bibliography"),
        (45, 710, "Silva, R. (2019). Vibrotactile controls in vehicle cabins. Journal X."),
        (45, 684, "Nguyen, P. (2024). Meaningful haptics for complex tasks. Journal X.")]])
    pdf(work / "target.pdf", [[(45, 740, "Test target")]])
    pdf(work / "blank.pdf", [[]])
    (work / "hierarchy-extra.txt").write_text("Independent attachment for hierarchy tests.", encoding="utf-8")
    for key, reference in (("a", "b"), ("b", "c"), ("c", "b"), ("d", "a"), ("q", "c")):
        pdf(work / f"hierarchy-{key}.pdf", [[
            (45, 735, "LocalLink hierarchy fixture"),
            (45, 710, "References"),
            (45, 685, f"[1] Researcher, A. (2020). LL Hierarchy {reference.upper()}. 10.5555/ll-{reference}.")
        ]])
    pdf(work / "hierarchy-legacy.pdf", [[(45, 710, "References"),
        (45, 685, "[1] Writer, A. (2020). LL Legacy Reference. 10.5555/ll-legacy.")]])
    run_harness(args, work, profile)


def run_harness(args, work, profile):
    runtime = work / "disposable-runtime"
    pristine = Path(args.zotero).resolve().parent
    if not (runtime / "zotero.exe").exists():
        shutil.copytree(pristine, runtime, dirs_exist_ok=True)
    result = work / ("restart.json" if args.resume else "integration.json")
    result.unlink(missing_ok=True)
    payload = work / "integration-hook.js"
    params = [str(work), args.resume, args.style_graph]
    installer_args = [None if args.style_only else str(args.xpi.resolve()), str(args.style.resolve()) if args.style else None]
    installer_args.extend(str(path.resolve()) for path in args.display_plugin)
    legacy_setup = ""
    if args.upgrade_from:
        legacy_setup = (
            "const previous = await (async(values) => {" + INSTALL + "})(" + json.dumps([str(args.upgrade_from.resolve())]) + ");"
            "legacy = await (async(values) => {" + LEGACY_CACHE + "})(" + json.dumps([str(work)]) + ");"
            "legacy.version = previous.installed[0].version;"
        )
    scenario = "\n".join(Path(__file__).with_name(name).read_text(encoding="utf8")
                         for name in ("switch-integration.js", "hierarchy-ui-integration.js", "columns-integration.js",
                                      "hierarchy-integration.js", "integration.js"))
    payload.write_text("""
    (async () => {
      const target = """ + json.dumps(str(result)) + """;
      let answer;
      try {
        await Zotero.uiReadyPromise;
        if (Zotero.DataDirectory.dir !== """ + json.dumps(str(work / "library")) + """) {
          throw new Error("Unexpected Zotero profile directory");
        }
        let legacy = null;
        """ + legacy_setup + """
        const installed = """ + ("null" if args.resume else
          "await (async(values) => {" + INSTALL + "})(" + json.dumps(installer_args) + ")") + """;
        if (legacy) {
          const index = Zotero.LocalLink.index;
          if (index.docs.get(legacy.pdf)?.status !== "parsed" || !index.citations.get(legacy.source)?.has(legacy.cited)) {
            throw new Error("The updated plugin did not reuse cached references and rebuild its hierarchy adjacency");
          }
          Zotero.LocalLink.setSetting("background", true);
          installed.upgrade = "version " + legacy.version + " parsing cache retained, with hierarchy adjacency rebuilt";
        }
        const test = """ + ("null" if args.install_only else
          "await (async(values) => {" + scenario + "})(" + json.dumps(params) + ")") + """;
        answer = { installed, test };
      } catch (error) { answer = { error: String(error), stack: error.stack,
        localLink: Zotero.LocalLink?.log }; }
      await IOUtils.writeJSON(target, answer);
      Services.startup.quit(Components.interfaces.nsIAppStartup.eAttemptQuit);
    })();
    """, encoding="utf8")
    archive = runtime / "app" / "omni.ja"
    temporary = archive.with_suffix(".temp")
    with zipfile.ZipFile(pristine / "app" / "omni.ja") as source, zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as dest:
        for info in source.infolist():
            content = source.read(info.filename)
            if info.filename == "chrome/content/zotero/zoteroPane.xhtml":
                hook = ("<script>Services.scriptloader.loadSubScript("
                        + json.dumps(payload.as_uri()) + ", window);</script>").encode()
                assert b"</window>" in content
                content = content.replace(b"</window>", hook + b"</window>", 1)
            dest.writestr(info.filename, content)
    temporary.replace(archive)
    with (work / "zotero-automation.log").open("wb") as log:
        proc = subprocess.Popen([str(runtime / "zotero.exe"), "-no-remote", "-profile", str(profile),
                                 "-purgecaches", "-ZoteroDebugText"], stdout=log, stderr=log,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        for _ in range(240):
            if result.is_file():
                report = json.loads(result.read_text(encoding="utf8"))
                print(json.dumps(report, ensure_ascii=True), flush=True)
                if "error" in report or not (args.resume or args.style_only) and not report["installed"].get("ready"):
                    raise RuntimeError("Isolated Zotero integration test failed")
                try:
                    proc.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    proc.terminate()
                return
            time.sleep(.5)
        if proc.poll() is None:
            proc.terminate()
        raise RuntimeError("No result from the isolated Zotero test hook")


if __name__ == "__main__":
    main()
