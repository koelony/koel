/**
 * The service worker: a router. It owns the offscreen document (where the model is downloaded and
 * run, because a service worker has no WebGPU-friendly long-lived context and the popup closes) and
 * forwards every request from the popup and the content scripts to it.
 *
 * It also keeps the toolbar icon in step with Chrome's light or dark mode (src/shared/icon.ts): the
 * offscreen document, opened at startup for this, reports the colour scheme.
 */
import { parseDevEntry, postBackgroundError, postDevEntry, watchDevErrors } from "./shared/dev-log";
import { actionIcon, type SchemeReport } from "./shared/icon";
import type { OffscreenRequest, Request, StateReport } from "./shared/messages";
import { saveModelState } from "./shared/model-state";

const OFFSCREEN_URL = "offscreen/index.html";
let creating: Promise<void> | null = null;

function ensureOffscreen(): Promise<void> {
  // Chrome can see the document in hasDocument() before its message listener is ready.
  // Route every request through the same creation promise until the document finishes loading.
  creating ??= (async () => {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.MATCH_MEDIA],
      justification:
        "Downloads the speech model and runs it on WebGPU in a worker; watches the colour scheme for the toolbar icon.",
    });
  })().finally(() => {
    creating = null;
  });
  return creating;
}

// Open the offscreen document as soon as Chrome or the extension starts, so the icon matches the
// colour scheme from the start; it stays open for the session.
chrome.runtime.onStartup.addListener(() => void ensureOffscreen());
chrome.runtime.onInstalled.addListener(() => void ensureOffscreen());

if (__KOEL_DEBUG__) {
  watchDevErrors(globalThis, (event, error) => void postBackgroundError(event, error));
  chrome.runtime.onInstalled.addListener(() => void postBackgroundError("collector-ready"));
}

type Incoming =
  | Request
  | OffscreenRequest
  | StateReport
  | SchemeReport
  | { type: "koel:dev-error"; target: "debug"; entry: unknown };

chrome.runtime.onMessage.addListener((msg: Incoming, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !("type" in msg)) return false;
  if (__KOEL_DEBUG__ && msg.type === "koel:dev-error") {
    if (sender.id === chrome.runtime.id) {
      const entry = parseDevEntry(msg.entry);
      if (entry) {
        void postDevEntry(entry).then(() => sendResponse());
        return true;
      }
    }
    return false;
  }
  // The offscreen document cannot use chrome.storage; it reports here and this stores.
  if ("source" in msg) {
    if (msg.type === "model:state") void saveModelState(msg.state);
    if (msg.type === "scheme")
      void chrome.action
        .setIcon({ path: actionIcon(msg.scheme) })
        .then(() => console.info(`[Koel sw] toolbar icon: ${msg.scheme}`))
        .catch((e) => {
          if (__KOEL_DEBUG__) void postBackgroundError("set-icon-failed", e);
          console.warn("[Koel sw] could not set the toolbar icon:", e);
        });
    return false;
  }
  // A forward of ours, on its way to the offscreen document.
  if ("target" in msg) return false;
  (async () => {
    await ensureOffscreen();
    const forward: OffscreenRequest = { ...msg, target: "offscreen" };
    sendResponse(await chrome.runtime.sendMessage(forward));
  })().catch((e) => {
    if (__KOEL_DEBUG__) void postBackgroundError("offscreen-routing-failed", e);
    console.warn("[Koel sw] could not reach the offscreen document:", e);
    sendResponse({ ok: false, error: "failed", detail: String(e) });
  });
  return true; // answers asynchronously
});
