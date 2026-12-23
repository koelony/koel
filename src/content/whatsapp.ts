/**
 * WhatsApp Web: a "轉文字" button under every voice message, when WhatsApp is on in the popup.
 *
 * Finding voice messages leans on WhatsApp's markup, which changes without notice; that part is in
 * whatsapp-dom.ts, tested against a copy of the real markup. Getting the audio: the helper in the
 * page's main world (whatsapp-main.ts)
 * catches the Blob when the message starts to play, so a click presses the message's own play
 * button, muted, and stops it at once.
 */

import { decodeTo16kMono, TARGET_RATE } from "../shared/audio";
import { reportDevError } from "../shared/dev-log";
import { log, warn } from "../shared/log";
import { send, type TranscribeResult } from "../shared/messages";
import { floatToPcm16Base64 } from "../shared/pcm";
import { isOn, loadSettings, onSettingsChange } from "../shared/settings";
import { createAudioCapturer } from "./capture";
import { createTranscriptionQueue, type QueuedWork } from "./transcription-queue";
import { findVoiceMessages, messageIdOf, playButtonIn, SELECTORS } from "./whatsapp-dom";
import { HOST_TAG, type InitialState, mountWidget, type Result, restoreWhatsApp } from "./widget";

// ---------------- audio from the main world ----------------

const captureAudio = createAudioCapturer(window);
const queue = createTranscriptionQueue();

const MAX_CACHE = 200;
/** What each message shows: its transcript, or the text it got before it failed. */
const completed = new Map<string, Pick<InitialState, "transcript" | "failure">>();
const inFlight = new Map<string, QueuedWork<Result>>();
const noAudio = { ok: false, error: "no-audio" } as const;

function rememberResult(id: string, res: Result): void {
  // A retry can fail without any text; the message still shows what an earlier run got.
  const text = res.ok ? res.text : res.partial || completed.get(id)?.failure?.partial;
  if (!text) return;
  completed.delete(id);
  completed.set(id, res.ok ? { transcript: text } : { failure: { ...res, partial: text } });
  if (completed.size > MAX_CACHE) {
    const oldest = completed.keys().next().value;
    if (oldest !== undefined) completed.delete(oldest);
  }
}

async function runTranscription(
  resolveButton: () => HTMLElement | null,
  clickedAt: number,
  signal: AbortSignal,
): Promise<Result> {
  const button = resolveButton();
  if (signal.aborted) return noAudio;
  if (!button) {
    if (__KOEL_DEBUG__) void reportDevError("whatsapp", "play-button-missing");
    return noAudio;
  }
  const got = await captureAudio(button, signal);
  if (got.type !== "audio") {
    if (!signal.aborted) {
      if (__KOEL_DEBUG__) {
        // The response comes through the page. Log only known capture reasons.
        const reasons = [
          "detached",
          "timeout",
          "superseded",
          "not a blob",
          "playback changed",
          "media-error",
        ];
        void reportDevError(
          "whatsapp",
          "capture-failed",
          reasons.includes(got.reason) ? got.reason : "unknown capture failure",
        );
      }
      warn("whatsapp", "no audio from the main-world helper:", got.reason);
    }
    return noAudio;
  }
  if (signal.aborted) return noAudio;
  log("whatsapp", `captured ${got.data.byteLength} bytes of ${got.mime || "unknown type"}`);
  const wav = await decodeTo16kMono(got.data).catch((error: unknown) => {
    if (__KOEL_DEBUG__ && !signal.aborted) void reportDevError("whatsapp", "decode-failed", error);
    throw error;
  });
  if (signal.aborted) return noAudio;
  log("whatsapp", `decoded ${(wav.length / TARGET_RATE).toFixed(1)} s at 16 kHz; transcribing`);
  const res = await send<TranscribeResult>({
    type: "transcribe",
    pcm16: floatToPcm16Base64(wav),
    seconds: wav.length / TARGET_RATE,
    clickedAt,
  }).catch((error: unknown) => {
    if (__KOEL_DEBUG__ && !signal.aborted) void reportDevError("whatsapp", "request-failed", error);
    throw error;
  });
  if (!res) {
    if (__KOEL_DEBUG__) void reportDevError("whatsapp", "empty-transcription-response");
    return { ok: false, error: "failed" };
  }
  if (__KOEL_DEBUG__ && res.ok && !res.text) void reportDevError("whatsapp", "empty-transcript");
  if (res.ok) log("whatsapp", `transcribed in the ${res.backend} runtime`);
  else warn("whatsapp", "transcription failed:", res.error, res.detail ?? "");
  return res;
}

function transcribeFrom(
  msgId: string | null,
  resolveButton: () => HTMLElement | null,
  signal: AbortSignal,
): Promise<Result> | QueuedWork<Result> {
  if (msgId) {
    const cached = completed.get(msgId)?.transcript;
    if (cached) return Promise.resolve({ ok: true, text: cached, seconds: 0, backend: "cache" });
    const existing = inFlight.get(msgId);
    if (existing) return existing;
  }
  const clickedAt = Date.now();
  const work: QueuedWork<Result> = queue(async () => {
    try {
      const res = await runTranscription(resolveButton, clickedAt, signal);
      if (!signal.aborted && msgId) rememberResult(msgId, res);
      return res;
    } finally {
      if (msgId && inFlight.get(msgId) === work) inFlight.delete(msgId);
    }
  });
  if (msgId) inFlight.set(msgId, work);
  return work;
}

// ---------------- the buttons ----------------

let decorated = 0;

function decorate(scope: ParentNode, signal: AbortSignal): void {
  const before = decorated;
  // A message is done while its action is in it: if WhatsApp re-renders the row and drops it,
  // the next pass adds it again.
  const done = (message: Element) =>
    message.querySelector(`${HOST_TAG}[data-part="action"]`) !== null;
  for (const { message, anchor, duration } of findVoiceMessages(scope, done)) {
    const meta = message.querySelector<HTMLElement>(SELECTORS.meta);
    const msgId = messageIdOf(message);
    const resolveButton = () => {
      if (!message.isConnected || messageIdOf(message) !== msgId) return null;
      return playButtonIn(message);
    };
    const initial = msgId ? { ...completed.get(msgId), pending: inFlight.get(msgId) } : undefined;
    mountWidget(
      { anchor, duration, meta },
      () => transcribeFrom(msgId, resolveButton, signal),
      initial,
    );
    decorated++;
  }
  if (decorated > before)
    log("whatsapp", `buttons added: ${decorated - before} (${decorated} in all)`);
}

function undecorate(): void {
  completed.clear();
  inFlight.clear();
  restoreWhatsApp();
  for (const el of document.querySelectorAll(HOST_TAG)) el.remove();
}

let observer: MutationObserver | null = null;
let active: AbortController | null = null;

let quietCheck: number | undefined;

function start(): void {
  if (observer) return;
  log("whatsapp", "on; looking for voice messages");
  active = new AbortController();
  const { signal } = active;
  let queued = false;
  decorate(document, signal);
  // If WhatsApp's markup has moved on, say so instead of failing silently.
  quietCheck = window.setTimeout(() => {
    if (observer && decorated === 0)
      warn(
        "whatsapp",
        "no voice messages found after 30 s. Open a chat with a voice message; if it has one, the selectors may be out of date:",
        SELECTORS,
      );
  }, 30_000);
  observer = new MutationObserver(() => {
    // Batch: WhatsApp mutates a lot while scrolling.
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!signal.aborted) decorate(document, signal);
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function stop(): void {
  if (observer) log("whatsapp", "off; buttons removed");
  clearTimeout(quietCheck);
  decorated = 0;
  observer?.disconnect();
  observer = null;
  active?.abort();
  active = null;
  undecorate();
}

const apply = (on: boolean) => (on ? start() : stop());
void loadSettings()
  .then((s) => apply(isOn(s, "whatsapp")))
  .catch((error: unknown) => {
    if (__KOEL_DEBUG__) void reportDevError("whatsapp", "startup-failed", error);
    warn("whatsapp", "could not start:", error);
  });
onSettingsChange((s) => apply(isOn(s, "whatsapp")));
