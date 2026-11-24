/**
 * Messages between the popup, the content scripts, the service worker and the offscreen document.
 * Everything goes through the service worker, which owns the offscreen document; it forwards a
 * request to the offscreen document by adding `target: "offscreen"`.
 */
import type { ModelState } from "./model";

export type Request =
  | { type: "model:download" }
  | { type: "model:cancel" }
  | { type: "model:delete" }
  /** Re-checks the cache against the stored state (the popup sends it when it opens). */
  | { type: "model:verify" }
  /** 16 kHz mono PCM, as little-endian int16 in base64 (extension messages are JSON). */
  | { type: "transcribe"; pcm16: string; seconds: number };

export type TranscribeResult =
  | { ok: true; text: string; seconds: number; backend: string }
  | { ok: false; error: "no-model" | "no-webgpu" | "failed"; detail?: string };

export type OffscreenRequest = Request & { target: "offscreen" };

/** Offscreen document → service worker: the model's state changed; store it. */
export type StateReport = { source: "offscreen"; type: "model:state"; state: ModelState };

export function send<R = unknown>(req: Request): Promise<R> {
  return chrome.runtime.sendMessage(req);
}
