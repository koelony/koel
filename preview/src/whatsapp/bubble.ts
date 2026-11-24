/**
 * A WhatsApp-Web-like voice message for the widget previews. The nesting follows the real markup
 * (test/fixtures/whatsapp-voice-message.html): message container, author, the audio row (player
 * column with the play button and the slider; the side column with the speed button and the
 * avatar), and the absolutely placed duration and timestamp. The classes are our own; the look
 * (colours, sizes) is an approximation of WhatsApp Web, light and dark.
 */

export type Side = "in" | "out";

export type Bubble = {
  /** The message container: [data-testid="msg-container"]. */
  root: HTMLElement;
  /** The flex row holding the player column and the side column. */
  audioRow: HTMLElement;
  /** The player's own row: play button and slider. */
  playerRow: HTMLElement;
  /** The slider's column, which also holds the absolutely placed duration. */
  sliderCol: HTMLElement;
  /** The column with the speed button and the avatar. */
  sideCol: HTMLElement;
  /** The timestamp: [data-testid="msg-meta"]. */
  meta: HTMLElement;
  /** The duration, hung under the waveform. */
  duration: HTMLElement;
};

function el(tag: string, cls = "", attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

const PLAY = `<svg viewBox="0 0 24 24" height="24" width="24" fill="currentColor"><title>ic-play-arrow-filled</title><path d="M9.53 18.02a.91.91 0 0 1-1.02.04.95.95 0 0 1-.51-.88V6.82c0-.4.17-.7.51-.88a.91.91 0 0 1 1.02.03l8.15 5.18c.3.2.45.48.45.85s-.15.65-.45.85l-8.15 5.17Z"/></svg>`;
const MIC = `<svg viewBox="0 0 24 24" height="16" width="16" fill="currentColor"><title>ic-keyboard-voice-filled</title><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"/></svg>`;

/** A fixed, speech-like waveform: 40 bars. */
const BARS = [
  4, 7, 12, 9, 15, 18, 11, 6, 9, 14, 19, 16, 10, 7, 12, 17, 20, 15, 9, 5, 8, 13, 18, 14, 10, 6, 11,
  16, 12, 8, 5, 9, 14, 11, 7, 4, 6, 9, 6, 4,
];

export function bubble(side: Side, opts: { author?: string; duration: string; time: string }) {
  const play = el("button", "wa-play", { type: "button", "aria-label": "Play voice message" });
  play.innerHTML = PLAY;
  const wave = el(
    "div",
    "wa-wave",
    {
      role: "slider",
      "aria-valuemin": "0",
      "aria-valuemax": "10",
      "aria-valuenow": "0",
      tabindex: "0",
    },
    ...BARS.map((h) => el("i", "", { style: `height:${h}px` })),
  );
  const duration = el("div", "wa-duration", { "aria-hidden": "true" }, opts.duration);
  const sliderCol = el(
    "div",
    "wa-slider-col",
    {},
    duration,
    el("div", "wa-wave-wrap", {}, el("span", "wa-knob"), wave),
  );
  const playerRow = el("div", "wa-player-row", {}, el("div", "wa-play-wrap", {}, play), sliderCol);
  const playerCol = el("div", "wa-player-col", {}, el("div", "", { tabindex: "-1" }, playerRow));
  const mic = el("span", "wa-mic");
  mic.innerHTML = MIC;
  const sideCol = el(
    "div",
    "wa-side-col",
    {},
    el("button", "wa-speed", { type: "button", "aria-hidden": "true", tabindex: "-1" }, "1×"),
    el("div", "wa-avatar", {}, mic),
  );
  const audioRow = el("div", "wa-audio-row", {}, playerCol, sideCol);
  const meta = el("div", "wa-meta", { "data-testid": "msg-meta" }, opts.time);
  const body = el(
    "div",
    "wa-body",
    {},
    ...(opts.author ? [el("div", "wa-author", {}, opts.author)] : []),
    audioRow,
    el("div", "wa-meta-wrap", {}, meta),
  );
  const root = el("div", `wa-bubble wa-${side}`, { "data-testid": "msg-container" }, body);
  return { root, audioRow, playerRow, sliderCol, sideCol, meta, duration } satisfies Bubble;
}
