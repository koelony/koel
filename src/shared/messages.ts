/**
 * Messages between the popup, the content scripts, the service worker and the offscreen document.
 * Everything goes through the service worker, which owns the offscreen document; it forwards a
 * request to the offscreen document by adding `target: "offscreen"`.
 */
import type { AccountState, Source } from "./account";
import type { ModelState } from "./model";

export type Request =
  | { type: "model:download" }
  | { type: "model:cancel" }
  | { type: "model:delete" }
  /** Re-checks the cache against the stored state (the popup sends it when it opens). */
  | { type: "model:verify" }
  /**
   * 16 kHz mono PCM, as little-endian int16 in base64 (extension messages are JSON). `clickedAt` is
   * when the user asked for it (Date.now()), because a click waits behind earlier voice messages.
   */
  | { type: "transcribe"; pcm16: string; seconds: number; clickedAt: number };

/** From the popup only; the service worker answers each with the AccountState. */
export type AccountRequest =
  /** Answers with what is stored, then refreshes it from the server (the popup hears of changes). */
  | { type: "account:get" }
  /** Opens Google's window. Answers when it is done, if the popup is still open. */
  | { type: "account:sign-in" }
  | { type: "account:sign-out" }
  /** The user's choice. "cloud" is refused without an account. */
  | { type: "account:use"; source: Source };

export type TranscribeError =
  | "no-model"
  | "no-webgpu"
  | "failed"
  // Koelony Cloud only:
  | "signed-out"
  | "no-words"
  | "rate-limited"
  | "cloud-busy"
  | "cloud-unavailable"
  | "offline";

export type TranscribeResult =
  | { ok: true; text: string; seconds: number; backend: string }
  | {
      ok: false;
      error: TranscribeError;
      detail?: string;
      /** With "no-words": when the free words reset, RFC 3339. */
      resetsAt?: string;
      /** The text Koelony Cloud finished before it failed. A retry continues after it. */
      partial?: string;
    };

/** Service worker → offscreen document only: `session` must never go anywhere else. */
export type CloudRequest =
  | { type: "cloud:transcribe"; pcm16: string; seconds: number; session: string }
  /** The user chose this computer: stop what is running and what waits. */
  | { type: "cloud:stop" }
  /** Signed out: the same, and drop what is kept for a retry. */
  | { type: "cloud:forget" }
  /** The user turned WhatsApp off: stop, because the page has dropped these messages. */
  | { type: "cloud:cancel" };

/** The answer to "cloud:transcribe". The service worker does a stopped message on this computer. */
export type CloudResult = TranscribeResult | { ok: false; error: "stopped" };

export type OffscreenRequest = (Request | CloudRequest) & { target: "offscreen" };

/** Offscreen document → service worker: the model's state changed; store it. */
export type StateReport = { source: "offscreen"; type: "model:state"; state: ModelState };

export function send<R = unknown>(req: Request): Promise<R> {
  return chrome.runtime.sendMessage(req);
}

export function sendAccount(req: AccountRequest): Promise<AccountState> {
  return chrome.runtime.sendMessage(req);
}
