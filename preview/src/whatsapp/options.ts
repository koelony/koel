/**
 * Three ways to put Koel into a WhatsApp voice message, for Sennett to pick from. Each renders one
 * state into a bubble (bubble.ts). In every option the transcript sits below the whole audio row
 * at the bubble's width, clears the hanging duration, and leaves room for the timestamp.
 *
 * A: a text action "轉文字" below the audio row.
 * B: an icon button in the audio row, beside the avatar / speed column.
 * C: a text action on the duration's line, at the waveform's right end: no extra height until
 *    there is a transcript.
 */
import type { Bubble } from "./bubble";
import optionsCss from "./options.css?inline";

export type State = "idle" | "working" | "short" | "long" | "error";
export type OptionKey = "a" | "b" | "c";

export const COPY = {
  transcribe: "轉文字",
  working: "轉緊文字",
  hide: "收埋",
  failed: "轉唔到呢段語音。",
  retry: "再試",
  copy: "複製",
};

/** Invented sample transcripts (not from any real chat). */
export const SAMPLES = {
  short: "收到，我哋七點喺門口等。",
  long: "喂，我啱啱落咗車，而家行緊過嚟，大概再十分鐘到。你哋可以先入去攞位，唔使等我。記得幫我叫多杯凍檸茶，少甜走冰，唔該晒！如果客滿就打電話俾我。",
};

const GLYPH_TEXT = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h4M11 7h9M4 12h11M18 12h2M4 17h7"/></svg>`;
const GLYPH_COPY = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>`;
const GLYPH_RETRY = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4"/></svg>`;

function html(markup: string): DocumentFragment {
  const t = document.createElement("template");
  t.innerHTML = markup;
  return t.content;
}

/** The offset of `el` from `ancestor`, in layout pixels. */
function offsetIn(el: HTMLElement, ancestor: HTMLElement): number {
  const a = el.getBoundingClientRect().top - ancestor.getBoundingClientRect().top;
  // Undo any zoom on the page: compare with the unzoomed height.
  const scale = ancestor.getBoundingClientRect().height / (ancestor.offsetHeight || 1);
  return a / (scale || 1);
}

/**
 * A shadow-root host with the options' CSS, measured from the bubble itself: WhatsApp's text and
 * timestamp colours, the timestamp's width for the trailing space, and how far the duration hangs
 * below the audio row. The shipped widget would read the same things from the real page.
 */
function host(b: Bubble, ...content: (Node | string)[]): HTMLElement {
  const el = document.createElement("koel-transcribe");
  const root = el.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = optionsCss;
  root.append(style, ...content);
  const sample = () => {
    el.style.setProperty("--koel-text", getComputedStyle(b.root).color);
    el.style.setProperty("--koel-meta", getComputedStyle(b.meta).color);
    // offsetWidth: layout pixels, unaffected by any zoom on the page.
    el.style.setProperty("--koel-meta-w", `${b.meta.offsetWidth + 10}px`);
    // How far the duration hangs below the audio row: content below the row starts under it.
    const hang =
      b.duration.offsetTop +
      b.duration.offsetHeight +
      offsetIn(b.sliderCol, b.audioRow) -
      b.audioRow.offsetHeight;
    el.style.setProperty("--koel-clear", `${Math.max(0, hang) + 6}px`);
  };
  requestAnimationFrame(sample);
  return el;
}

const action = (cls = "") =>
  `<button type="button" class="action ${cls}">${GLYPH_TEXT}<span>${COPY.transcribe}</span></button>`;
const busy = (cls = "") =>
  `<span class="busy ${cls}" role="status">${COPY.working}<span class="dots"></span></span>`;

function transcript(text: string, extra = ""): DocumentFragment {
  return html(
    `<div class="below ${extra}"><p class="text">${text}<button type="button" class="copy" title="${COPY.copy}" aria-label="${COPY.copy}">${GLYPH_COPY}</button><span class="spacer"></span></p></div>`,
  );
}
const failed = (withRetry: boolean) =>
  html(
    `<div class="below"><p class="error">${COPY.failed}${withRetry ? `<button type="button">${COPY.retry}</button>` : ""}<span class="spacer"></span></p></div>`,
  );

/** The transcript or the error, below the audio row; nothing in the idle and working states. */
function belowRow(b: Bubble, state: State, retryHere: boolean) {
  if (state === "short" || state === "long") b.audioRow.after(host(b, transcript(SAMPLES[state])));
  if (state === "error") b.audioRow.after(host(b, failed(retryHere)));
}

export const OPTIONS: Record<
  OptionKey,
  { title: string; note: string; render(b: Bubble, s: State): void }
> = {
  a: {
    title: "A. 文字掣，喺成行語音下面",
    note: "Quiet text action in the timestamp's grey under the whole audio row. Clear and easy to hit; costs one line (about 19 px) on every voice message, even before use.",
    render(b, s) {
      if (s === "idle" || s === "working")
        b.audioRow.after(
          host(b, html(`<div class="below">${s === "idle" ? action() : busy()}</div>`)),
        );
      belowRow(b, s, true);
    },
  },
  b: {
    title: "B. 圖示掣，喺語音行入面",
    note: "A round icon button between the waveform and the avatar; the bubble grows by 34 px. No extra height until there is a transcript, then the icon stays highlighted. Least visible: the icon has to explain itself (tooltip 轉文字).",
    render(b, s) {
      const icon =
        s === "working"
          ? `<span class="icon-btn" role="status" aria-label="${COPY.working}"><span class="spin"></span></span>`
          : s === "error"
            ? `<button type="button" class="icon-btn" title="${COPY.retry}" aria-label="${COPY.retry}">${GLYPH_RETRY}</button>`
            : `<button type="button" class="icon-btn" title="${COPY.transcribe}" aria-label="${COPY.transcribe}" aria-pressed="${s === "short" || s === "long"}">${GLYPH_TEXT}</button>`;
      const h = host(b, html(icon));
      h.style.flex = "none";
      b.sideCol.before(h);
      belowRow(b, s, false);
    },
  },
  c: {
    title: "C. 文字掣，喺時長嗰行（建議）",
    note: "The action sits on the duration's line at the waveform's right end, in the same 11 px grey as the duration: no extra height and nothing moves until there is a transcript. While it works it reads 轉緊文字…; once done it offers 收埋 (hide); on failure 再試. Recommended: the most native, and the bubble keeps its shape.",
    render(b, s) {
      const line =
        s === "idle"
          ? action("on-line")
          : s === "working"
            ? busy("on-line")
            : s === "error"
              ? `<button type="button" class="action on-line">${GLYPH_RETRY}<span>${COPY.retry}</span></button>`
              : `<button type="button" class="action on-line"><span>${COPY.hide}</span></button>`;
      const h = host(b, html(line));
      // Clear of the avatar's microphone badge, which overhangs the waveform's right end.
      Object.assign(h.style, { position: "absolute", top: "36px", right: "10px" });
      b.sliderCol.append(h);
      belowRow(b, s, false);
    },
  },
};
