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
import { log, warn } from "../shared/log";
import { send, type TranscribeResult } from "../shared/messages";
import { floatToPcm16Base64 } from "../shared/pcm";
import { isOn, loadSettings, onSettingsChange } from "../shared/settings";
import { createAudioCapturer } from "./capture";
import {
  findVoiceMessages,
  isPauseButton,
  messageIdOf,
  playButtonIn,
  SELECTORS,
} from "./whatsapp-dom";
import { HOST_TAG, mountWidget, restoreWhatsApp } from "./widget";

// ---------------- audio from the main world ----------------

const captureAudio = createAudioCapturer(window, location.origin);

type RunResult = TranscribeResult | { ok: false; error: "no-audio" };
const MAX_CACHE = 200;
const completed = new Map<string, string>();
const inFlight = new Map<string, Promise<RunResult>>();

function rememberTranscript(id: string, text: string): void {
  completed.delete(id);
  completed.set(id, text);
  if (completed.size > MAX_CACHE) {
    const oldest = completed.keys().next().value;
    if (oldest !== undefined) completed.delete(oldest);
  }
}

async function captureMessageAudio(resolveButton: () => HTMLElement | null) {
  const initialBtn = resolveButton();
  if (!initialBtn?.isConnected) {
    return {
      source: "koel:from-main" as const,
      type: "no-audio" as const,
      id: 0,
      reason: "detached",
    };
  }
  // If this voice message is currently playing, read its audio element without pausing playback.
  if (isPauseButton(initialBtn)) {
    const playing = await captureAudio(() => {}, {
      ready: () => Boolean(resolveButton()?.isConnected),
      preferPlaying: true,
    });
    if (playing.type === "audio") return playing;
  }
  return captureAudio(
    () => {
      const live = resolveButton();
      if (!live?.isConnected) throw new Error("detached");
      // If it is still showing a pause icon, pause first so the follow-up click starts play().
      if (isPauseButton(live)) live.click();
      const after = resolveButton();
      (after?.isConnected ? after : live).click();
    },
    { ready: () => Boolean(resolveButton()?.isConnected) },
  );
}

async function runTranscription(resolveButton: () => HTMLElement | null): Promise<RunResult> {
  const got = await captureMessageAudio(resolveButton);
  if (got.type !== "audio") {
    warn("whatsapp", "no audio from the main-world helper:", got.reason);
    return { ok: false, error: "no-audio" };
  }
  log("whatsapp", `captured ${got.data.byteLength} bytes of ${got.mime || "unknown type"}`);
  const wav = await decodeTo16kMono(got.data);
  log("whatsapp", `decoded ${(wav.length / TARGET_RATE).toFixed(1)} s at 16 kHz; transcribing`);
  const res = await send<TranscribeResult>({
    type: "transcribe",
    pcm16: floatToPcm16Base64(wav),
    seconds: wav.length / TARGET_RATE,
  });
  if (res.ok) log("whatsapp", `transcribed in the ${res.backend} runtime`);
  else warn("whatsapp", "transcription failed:", res.error, res.detail ?? "");
  return res;
}

function transcribeFrom(
  msgId: string | null,
  resolveButton: () => HTMLElement | null,
): Promise<RunResult> {
  if (msgId) {
    const cached = completed.get(msgId);
    if (cached) return Promise.resolve({ ok: true, text: cached, seconds: 0, backend: "cache" });
    const existing = inFlight.get(msgId);
    if (existing) return existing;
  }
  const work = runTranscription(resolveButton).then((res) => {
    if (msgId && res.ok && res.text) rememberTranscript(msgId, res.text);
    return res;
  });
  if (msgId) {
    inFlight.set(msgId, work);
    void work.finally(() => {
      if (inFlight.get(msgId) === work) inFlight.delete(msgId);
    });
  }
  return work;
}

// ---------------- the buttons ----------------

let decorated = 0;

function decorate(scope: ParentNode): void {
  const before = decorated;
  // A message is done while its action is in it: if WhatsApp re-renders the row and drops it,
  // the next pass adds it again.
  const done = (message: Element) =>
    message.querySelector(`${HOST_TAG}[data-part="action"]`) !== null;
  for (const { message, button, anchor, duration } of findVoiceMessages(scope, done)) {
    const meta = message.querySelector<HTMLElement>(SELECTORS.meta);
    const msgId = messageIdOf(message);
    const resolveButton = () => {
      if (button.isConnected) return button;
      if (!message.isConnected) return null;
      return playButtonIn(message);
    };
    const initial = msgId
      ? { transcript: completed.get(msgId), pending: inFlight.get(msgId) }
      : undefined;
    mountWidget({ anchor, duration, meta }, () => transcribeFrom(msgId, resolveButton), initial);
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
let queued = false;

let quietCheck: number | undefined;

function start(): void {
  if (observer) return;
  log("whatsapp", "on; looking for voice messages");
  decorate(document);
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
      decorate(document);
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
  undecorate();
}

const apply = (on: boolean) => (on ? start() : stop());
void loadSettings().then((s) => apply(isOn(s, "whatsapp")));
onSettingsChange((s) => apply(isOn(s, "whatsapp")));
