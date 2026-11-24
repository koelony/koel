/**
 * The service worker: a router. It owns the offscreen document (where the model is downloaded and
 * run, because a service worker has no WebGPU-friendly long-lived context and the popup closes) and
 * forwards every request from the popup and the content scripts to it.
 */
import type { OffscreenRequest, Request, StateReport } from "./shared/messages";
import { saveModelState } from "./shared/model-state";

const OFFSCREEN_URL = "offscreen/index.html";
let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: "Downloads the speech model and runs it on WebGPU in a worker.",
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

type Incoming = Request | OffscreenRequest | StateReport;

chrome.runtime.onMessage.addListener((msg: Incoming, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !("type" in msg)) return false;
  // The offscreen document cannot use chrome.storage; it reports here and this stores.
  if ("source" in msg) {
    if (msg.type === "model:state") void saveModelState(msg.state);
    return false;
  }
  // A forward of ours, on its way to the offscreen document.
  if ("target" in msg) return false;
  (async () => {
    await ensureOffscreen();
    const forward: OffscreenRequest = { ...msg, target: "offscreen" };
    sendResponse(await chrome.runtime.sendMessage(forward));
  })().catch((e) => {
    console.warn("[Koel sw] could not reach the offscreen document:", e);
    sendResponse({ ok: false, error: "failed", detail: String(e) });
  });
  return true; // answers asynchronously
});
