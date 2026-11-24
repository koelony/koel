/**
 * The offscreen document: downloads the model and (src/offscreen/asr) runs it. It lives as long as
 * the browser session, so a download keeps going after the popup closes.
 */
import type { OffscreenRequest } from "../shared/messages";
import { ABSENT, type ModelState } from "../shared/model";
import { loadModelState, saveModelState } from "../shared/model-state";
import { cachedBytes, download, removeModel } from "./download";

let active: AbortController | null = null;
let running: Promise<void> = Promise.resolve();

const report = (s: ModelState) => void saveModelState(s);

function startDownload(): void {
  if (active) return;
  const ctrl = new AbortController();
  active = ctrl;
  running = runDownload(ctrl);
}

async function runDownload(ctrl: AbortController): Promise<void> {
  try {
    await download(ctrl.signal, report);
  } catch (e) {
    if (ctrl.signal.aborted) {
      const have = await cachedBytes().catch(() => null);
      report(have && have.done > 0 ? { status: "error", message: "", ...have } : ABSENT);
    } else {
      const have = await cachedBytes().catch(() => null);
      report({ status: "error", message: e instanceof Error ? e.message : String(e), ...have });
    }
  } finally {
    if (active === ctrl) active = null;
  }
}

/** Brings the stored state in line with the cache (a download cut off by a restart, a cleared cache). */
async function verify(): Promise<ModelState> {
  if (active) return loadModelState();
  const stored = await loadModelState();
  const have = await cachedBytes().catch(() => null);
  let next: ModelState;
  if (!have || have.done === 0) next = ABSENT;
  else if (have.done >= have.total) next = { status: "ready", total: have.total };
  else if (stored.status === "error") next = { ...stored, ...have };
  else next = { status: "error", message: "", ...have };
  if (JSON.stringify(next) !== JSON.stringify(stored)) await saveModelState(next);
  return next;
}

chrome.runtime.onMessage.addListener((msg: OffscreenRequest, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return false;
  const reply = (p: Promise<unknown>) =>
    p.then(sendResponse, (e) => sendResponse({ ok: false, error: "failed", detail: String(e) }));
  switch (msg.type) {
    case "model:download":
      startDownload();
      sendResponse({ ok: true });
      return false;
    case "model:cancel":
      active?.abort();
      sendResponse({ ok: true });
      return false;
    case "model:delete":
      active?.abort();
      // Let the download settle first, so it cannot write a part back after the delete.
      reply(running.then(removeModel).then(() => saveModelState(ABSENT)));
      return true;
    case "model:verify":
      reply(verify());
      return true;
    default:
      return false;
  }
});
