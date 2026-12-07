import { GlobalWorkerOptions, getDocument } from "resource://zotero/reader/pdf/build/pdf.mjs";

const base = "resource://zotero/reader/pdf/";
GlobalWorkerOptions.workerSrc = base + "build/pdf.worker.mjs";

const bridge = {
  open(bytes) {
    return getDocument({
      data: new Uint8Array(bytes), cMapUrl: base + "web/cmaps/",
      cMapPacked: true, isEvalSupported: false, useSystemFonts: false,
      stopAtErrors: false, disableFontFace: true
    });
  }
};

const request = new URL(import.meta.url).searchParams.get("request");
const event = new CustomEvent("ZoteroLocalLinkPDFReady", { detail: { request, bridge } });
document.documentElement.dispatchEvent(event);
