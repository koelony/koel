/**
 * The service worker: a router. It owns the offscreen document (where the model is downloaded and
 * run, because a service worker has no WebGPU-friendly long-lived context and the popup closes) and
 * forwards every request from the popup and the content scripts to it.
 */
import type { OffscreenRequest, Request } from "./shared/messages";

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

chrome.runtime.onMessage.addListener((msg: Request | OffscreenRequest, _sender, sendResponse) => {
  // The offscreen document's own traffic, or a message that is not ours.
  if (!msg || typeof msg !== "object" || !("type" in msg) || "target" in msg) return false;
  (async () => {
    await ensureOffscreen();
    const forward: OffscreenRequest = { ...msg, target: "offscreen" };
    sendResponse(await chrome.runtime.sendMessage(forward));
  })().catch((e) => sendResponse({ ok: false, error: "failed", detail: String(e) }));
  return true; // answers asynchronously
});
