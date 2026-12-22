/**
 * The offscreen document: downloads the model and (src/offscreen/asr) runs it, or has Koelony Cloud
 * turn a voice message into text (cloud.ts) when the user has chosen that. It lives as long as the
 * browser session, so a download keeps going after the popup closes.
 *
 * An offscreen document gets chrome.runtime and nothing else, so it cannot write chrome.storage:
 * it posts every state change to the service worker, which stores it for the popup. It also reports
 * Chrome's colour scheme, so the service worker can match the toolbar icon (src/shared/icon.ts).
 */

import { reportDevError, watchDevErrors } from "../shared/dev-log";
import type { SchemeReport } from "../shared/icon";
import { log, warn } from "../shared/log";
import type { OffscreenRequest, StateReport, TranscribeResult } from "../shared/messages";
import { ABSENT, type ModelState } from "../shared/model";
import { pcm16Base64ToFloat } from "../shared/pcm";
import { type AsrEngine, EngineError, OrtWorkerEngine } from "./asr/engine";
import { forgetCloud, stopCloud, transcribeInCloud } from "./cloud";
import { cachedBytes, download, removeModel } from "./download";

if (__KOEL_DEBUG__) {
  watchDevErrors(window, (event, error) => reportDevError("offscreen", event, error));
}

let active: AbortController | null = null;
let running: Promise<void> = Promise.resolve();
let engine: AsrEngine | null = null;

/** The last state reported; the service worker's stored copy is the same. */
let last: ModelState | null = null;

function report(state: ModelState): void {
  last = state;
  const msg: StateReport = { source: "offscreen", type: "model:state", state };
  void chrome.runtime.sendMessage(msg).catch(() => {});
}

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
      if (__KOEL_DEBUG__) void reportDevError("offscreen", "download-failed", e);
      warn("offscreen", "download failed:", e);
      const have = await cachedBytes().catch(() => null);
      report({ status: "error", message: e instanceof Error ? e.message : String(e), ...have });
    }
  } finally {
    if (active === ctrl) active = null;
  }
}

/** Brings the state in line with the cache (a download cut off by a restart, a cleared cache). */
async function verify(): Promise<ModelState> {
  if (active && last) return last;
  const have = await cachedBytes().catch(() => null);
  let next: ModelState;
  if (!have || have.done === 0) next = ABSENT;
  else if (have.done >= have.total)
    next = {
      status: "ready",
      total: have.total,
      ...(last?.status === "ready" && last.source ? { source: last.source } : {}),
    };
  else next = { status: "error", message: last?.status === "error" ? last.message : "", ...have };
  if (JSON.stringify(next) !== JSON.stringify(last)) report(next);
  return next;
}

async function transcribe(pcm16: string): Promise<TranscribeResult> {
  if ((await verify()).status !== "ready") return { ok: false, error: "no-model" };
  engine ??= new OrtWorkerEngine();
  try {
    const t0 = performance.now();
    const r = await engine.transcribe(pcm16Base64ToFloat(pcm16));
    log(
      "offscreen",
      `${r.seconds.toFixed(1)} s of audio in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
    );
    return { ok: true, ...r };
  } catch (e) {
    warn("offscreen", "transcription failed:", e);
    const code = e instanceof EngineError ? e.code : "failed";
    if (__KOEL_DEBUG__) void reportDevError("offscreen", `transcription:${code}`, e);
    return { ok: false, error: code, detail: e instanceof Error ? e.message : String(e) };
  }
}

chrome.runtime.onMessage.addListener((msg: OffscreenRequest, sender, sendResponse) => {
  if (msg?.target !== "offscreen") return false;
  // A content script's messages reach this document too. Its requests go through the service worker.
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  const reply = (p: Promise<unknown>) =>
    p.then(sendResponse, (e) => {
      if (__KOEL_DEBUG__) void reportDevError("offscreen", msg.type, e);
      sendResponse({ ok: false, error: "failed", detail: String(e) });
    });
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
      engine?.dispose();
      engine = null;
      // Let the download settle first, so it cannot write a part back after the delete.
      reply(running.then(removeModel).then(() => report(ABSENT)));
      return true;
    case "model:verify":
      reply(verify());
      return true;
    case "transcribe":
      reply(transcribe(msg.pcm16));
      return true;
    case "cloud:transcribe":
      reply(transcribeInCloud(msg));
      return true;
    case "cloud:stop":
      stopCloud();
      sendResponse({ ok: true });
      return false;
    case "cloud:forget":
      forgetCloud();
      sendResponse({ ok: true });
      return false;
    case "cloud:cancel":
      stopCloud("failed");
      sendResponse({ ok: true });
      return false;
    default:
      return false;
  }
});

// ---------- Colour scheme, for the toolbar icon ----------
// An offscreen document is never rendered, so Chrome does not fire matchMedia "change" events in
// it (checked: none arrive when the scheme flips). Reading .matches is still correct, so this polls
// it every 5 s, which costs next to nothing, and reports only changes.
const dark = matchMedia("(prefers-color-scheme: dark)");
let lastScheme: SchemeReport["scheme"] | null = null;
const checkScheme = () => {
  const scheme = dark.matches ? "dark" : "light";
  if (scheme === lastScheme) return;
  lastScheme = scheme;
  const msg: SchemeReport = { source: "offscreen", type: "scheme", scheme };
  void chrome.runtime.sendMessage(msg).catch(() => {});
};
dark.addEventListener("change", checkScheme);
setInterval(checkScheme, 5000);
checkScheme();
