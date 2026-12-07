/* global Zotero, Services, Cc, Ci */
var localLink;
var localLinkChrome;

function install() {}

async function startup({ id, rootURI }) {
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const addon = await AddonManager.getAddonByID(id);
  if (addon) addon.applyBackgroundUpdates = AddonManager.AUTOUPDATE_DISABLE;
  const startupService = Cc["@mozilla.org/addons/addon-manager-startup;1"].getService(Ci.amIAddonManagerStartup);
  localLinkChrome = startupService.registerChrome(Services.io.newURI(rootURI + "manifest.json"),
    [["content", "zotero-locallink", rootURI]]);
  Services.scriptloader.loadSubScript(rootURI + "core.js", globalThis);
  Services.scriptloader.loadSubScript(rootURI + "reader.js", globalThis);
  Services.scriptloader.loadSubScript(rootURI + "hierarchy-model.js", globalThis);
  Services.scriptloader.loadSubScript(rootURI + "hierarchy-columns.js", globalThis);
  Services.scriptloader.loadSubScript(rootURI + "hierarchy.js", globalThis);
  Services.scriptloader.loadSubScript(rootURI + "app.js", globalThis);
  localLink = new LocalLinkApp(Zotero, LocalLinkCore, LocalLinkReader, id, rootURI);
  Zotero.LocalLink = localLink;
  try {
    await localLink.start();
  } catch (error) {
    Zotero.logError(error);
    await localLink.stop();
    if (Zotero.LocalLink === localLink) delete Zotero.LocalLink;
    localLinkChrome?.destruct();
    localLinkChrome = null;
    throw error;
  }
}

async function shutdown() {
  if (Zotero.LocalLink === localLink) delete Zotero.LocalLink;
  await localLink?.stop();
  localLink = null;
  localLinkChrome?.destruct();
  localLinkChrome = null;
}

function uninstall() {}
