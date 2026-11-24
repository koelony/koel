/**
 * WhatsApp Web: a "轉文字" button under every voice message, when WhatsApp is on in the popup.
 *
 * Finding voice messages leans on WhatsApp's markup, which changes without notice; every selector
 * is in SELECTORS below. Getting the audio: the helper in the page's main world (whatsapp-main.ts)
 * catches the Blob when the message starts to play, so a click presses the message's own play
 * button, muted, and stops it at once.
 */

import { decodeTo16kMono, TARGET_RATE } from "../shared/audio";
import { send, type TranscribeResult } from "../shared/messages";
import { floatToPcm16Base64 } from "../shared/pcm";
import { isOn, loadSettings, onSettingsChange } from "../shared/settings";
import { type CaptureRequest, type CaptureResult, FROM_MAIN, TO_MAIN } from "./bridge";
import { createWidget, HOST_TAG } from "./widget";

const SELECTORS = {
  /** The play button of a voice message (or audio file); the icon names are not translated. */
  play: [
    'span[data-icon="audio-play"]',
    'span[data-icon="ptt-play"]',
    'span[data-icon="audio-pause"]',
    'span[data-icon="ptt-pause"]',
  ].join(","),
  /** One message in the conversation. */
  message: "[data-id]",
  /** The voice player's progress slider, used to find the player's own box. */
  slider: '[role="slider"], input[type="range"]',
};

const DONE = "data-koel";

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
  playIcon: Element,
): Promise<TranscribeResult | { ok: false; error: "no-audio" }> {
  const button = playIcon.closest('button, [role="button"]') ?? playIcon;
  const got = await captureAudio(() => (button as HTMLElement).click());
  if (got.type !== "audio") return { ok: false, error: "no-audio" };
  const wav = await decodeTo16kMono(got.data);
  return send<TranscribeResult>({
    type: "transcribe",
    pcm16: floatToPcm16Base64(wav),
    seconds: wav.length / TARGET_RATE,
  });
}

// ---------------- the buttons ----------------

const theme = (): "light" | "dark" =>
  document.body.classList.contains("dark") ||
  document.documentElement.classList.contains("dark") ||
  (!document.body.classList.contains("light") && matchMedia("(prefers-color-scheme: dark)").matches)
    ? "dark"
    : "light";

/** The voice player's own box: the nearest ancestor of the play icon that also holds the slider. */
function playerOf(icon: Element, message: Element): Element {
  let el: Element | null = icon.parentElement;
  while (el && el !== message) {
    if (el.querySelector(SELECTORS.slider)) return el;
    el = el.parentElement;
  }
  return icon.parentElement ?? message;
}

function decorate(scope: ParentNode): void {
  for (const icon of scope.querySelectorAll(SELECTORS.play)) {
    const message = icon.closest(SELECTORS.message);
    if (!message || message.hasAttribute(DONE)) continue;
    message.setAttribute(DONE, "");
    const player = playerOf(icon, message);
    const widget = createWidget(theme, () => {
      // The icon may have been swapped (play → pause) since; find the current one.
      const now = message.querySelector(SELECTORS.play) ?? icon;
      return transcribeFrom(now);
    });
    player.after(widget);
  }
}

function undecorate(): void {
  for (const el of document.querySelectorAll(HOST_TAG)) el.remove();
  for (const el of document.querySelectorAll(`[${DONE}]`)) el.removeAttribute(DONE);
}

let observer: MutationObserver | null = null;
let queued = false;

function start(): void {
  if (observer) return;
  decorate(document);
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
  observer?.disconnect();
  observer = null;
  undecorate();
}

const apply = (on: boolean) => (on ? start() : stop());
void loadSettings().then((s) => apply(isOn(s, "whatsapp")));
onSettingsChange((s) => apply(isOn(s, "whatsapp")));
