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
import { type CaptureRequest, type CaptureResult, FROM_MAIN, TO_MAIN } from "./bridge";
import { findVoiceMessages, playButtonIn, SELECTORS } from "./whatsapp-dom";
import { createWidget, HOST_TAG } from "./widget";

// ---------------- audio from the main world ----------------

let seq = 0;
function captureAudio(press: () => void): Promise<CaptureResult> {
  const id = ++seq;
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent<CaptureResult>) => {
      if (e.source !== window || e.data?.source !== FROM_MAIN || e.data.id !== id) return;
      window.removeEventListener("message", onMessage);
      resolve(e.data);
    };
    window.addEventListener("message", onMessage);
    const req: CaptureRequest = { source: TO_MAIN, type: "capture", id };
    window.postMessage(req, location.origin);
    press();
  });
}

async function transcribeFrom(
  button: HTMLElement,
): Promise<TranscribeResult | { ok: false; error: "no-audio" }> {
  const got = await captureAudio(() => button.click());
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

// ---------------- the buttons ----------------

const theme = (): "light" | "dark" =>
  document.body.classList.contains("dark") ||
  document.documentElement.classList.contains("dark") ||
  (!document.body.classList.contains("light") && matchMedia("(prefers-color-scheme: dark)").matches)
    ? "dark"
    : "light";

let decorated = 0;

function decorate(scope: ParentNode): void {
  const before = decorated;
  // A message is done while its widget is in it: if WhatsApp re-renders the row and drops the
  // widget, the next pass adds it again.
  const done = (message: Element) => message.querySelector(HOST_TAG) !== null;
  for (const { message, button, player } of findVoiceMessages(scope, done)) {
    const widget = createWidget(theme, () =>
      // WhatsApp may have re-rendered the button (play → pause) since; take the current one.
      transcribeFrom((button.isConnected ? button : playButtonIn(message)) ?? button),
    );
    player.after(widget);
    decorated++;
  }
  if (decorated > before)
    log("whatsapp", `buttons added: ${decorated - before} (${decorated} in all)`);
}

function undecorate(): void {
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
