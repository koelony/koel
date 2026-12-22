/**
 * Koel inside a voice message, in WhatsApp's own look (design option C, chosen 2026-11-24):
 *
 * - The action sits on the duration's line, at the waveform's right end, in the duration's size and
 *   grey: 轉文字 → 轉緊文字… → 收埋 (hide) or 再試 (retry). Nothing moves until there is text.
 * - The transcript (or the error) goes below the whole audio row, at the bubble's width, with the
 *   same inset on both sides. Its top margin clears the duration, which WhatsApp hangs below the
 *   row. The bubble grows to hold it, and the timestamp stays where WhatsApp put it, on the
 *   duration's line (it is positioned against the bottom of a box the transcript grows, so it is
 *   pinned back while the transcript shows). The copy button sits at the bubble's bottom right.
 * - When Koelony Cloud stops part of the way, the text so far shows with the error under it.
 * - Fonts come from WhatsApp; colours are read from the bubble itself (its text and its timestamp),
 *   so light, dark, incoming and outgoing all match without knowing WhatsApp's palette.
 *
 * Both parts are <koel-transcribe> hosts with a shadow root. Plain DOM on purpose, while the popup
 * is React: this script runs in every WhatsApp Web tab with one widget per voice message, and React
 * DOM would take it from about 7 kB to about 230 kB in each tab for a button and a paragraph.
 */

import { chromeT, type MessageKey } from "../i18n";
import { formatReset } from "../shared/account";
import type { TranscribeResult } from "../shared/messages";
import { actionSpot } from "./placement";
import type { QueuedWork } from "./transcription-queue";
import widgetCss from "./widget.css?inline";

export const HOST_TAG = "koel-transcribe";

const ERRORS: Record<Failure["error"], MessageKey> = {
  "no-model": "errNoModel",
  "no-webgpu": "errNoWebgpu",
  "no-audio": "errNoAudio",
  failed: "errFailed",
  "signed-out": "errSignedOut",
  "no-words": "errNoWords",
  "rate-limited": "errRateLimited",
  "cloud-busy": "errCloudBusy",
  "cloud-unavailable": "errCloudUnavailable",
  offline: "errOffline",
};

/** Why a run failed, in a sentence or two. */
function reasonFor(res: Result): string {
  if (res.ok) return chromeT("errFailed");
  if (res.error === "no-words") {
    const date = formatReset(res.resetsAt, chromeT("htmlLang"));
    // The sentence is about that date; without one it would have a hole in it.
    return date ? chromeT("errNoWords", [date]) : chromeT("errCloudUnavailable");
  }
  return chromeT(ERRORS[res.error] ?? "errFailed");
}

const GLYPH_TEXT = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h4M11 7h9M4 12h11M18 12h2M4 17h7"/></svg>`;
const GLYPH_RETRY = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4"/></svg>`;
const GLYPH_COPY = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>`;
const GLYPH_DONE = `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;

export type Result = TranscribeResult | { ok: false; error: "no-audio"; partial?: string };
/** A failed run. `partial` is the text there is all the same: this run's, or an earlier one's. */
export type Failure = Extract<Result, { ok: false }>;
export type GetText = () => Promise<Result> | QueuedWork<Result>;

/** Where the widget goes, from the detector (whatsapp-dom.ts). */
export type Placement = {
  /** The whole audio row; the transcript goes right after it. */
  anchor: Element;
  /** The duration label; the action goes on its line. Null: the action goes below the row. */
  duration: HTMLElement | null;
  /** The message's timestamp, for its colour and width. */
  meta: HTMLElement | null;
};

function host(part: "action" | "text"): { el: HTMLElement; root: ShadowRoot } {
  const el = document.createElement(HOST_TAG);
  el.dataset.part = part;
  el.lang = chromeT("htmlLang");
  const root = el.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = widgetCss;
  root.append(style);
  return { el, root };
}

/** Reads WhatsApp's colours and sizes off the bubble, so the widget matches it. */
function sample(el: HTMLElement, p: Placement): void {
  const css = (e: Element) => getComputedStyle(e);
  const set = (name: string, value: string) => el.style.setProperty(name, value);
  set("--koel-text", css(p.anchor.parentElement ?? p.anchor).color);
  const grey = p.meta ?? p.duration;
  if (grey) set("--koel-meta", css(grey).color);
  if (p.duration) {
    set("--koel-meta-size", css(p.duration).fontSize);
    set("--koel-meta-lh", css(p.duration).lineHeight);
    const hang =
      p.duration.getBoundingClientRect().bottom - p.anchor.getBoundingClientRect().bottom;
    // Measured in viewport pixels, set in CSS pixels. Chrome before 128 measures in CSS pixels.
    const zoom = p.anchor.currentCSSZoom || 1;
    set("--koel-clear", `${Math.max(0, Math.ceil(hang / zoom)) + 6}px`);
  }
}

/** The bubble: the nearest ancestor of the audio row that paints a background. */
function bubbleOf(anchor: Element): Element {
  for (let el: Element | null = anchor; el && el !== document.body; el = el.parentElement) {
    const bg = getComputedStyle(el).backgroundColor;
    if (bg && bg !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(bg)) return el;
  }
  return anchor.parentElement ?? anchor;
}

/**
 * Gives the transcript the same inset on the right as WhatsApp's content has on the left (the
 * author name and the player start there), measured from the bubble.
 */
function matchInsets(el: HTMLElement, p: Placement): void {
  const bubbleEl = bubbleOf(p.anchor) as HTMLElement;
  const bubble = bubbleEl.getBoundingClientRect();
  const content = (p.anchor.parentElement ?? p.anchor).getBoundingClientRect();
  // Viewport pixels to the page's own CSS pixels (they differ under CSS zoom).
  const scale = bubble.width / (bubbleEl.offsetWidth || bubble.width || 1) || 1;
  const left = (content.left - bubble.left) / scale;
  const right = (bubble.right - content.right) / scale;
  el.style.marginRight = `${Math.round((left - right) * 10) / 10}px`;
}

/** The timestamp's own positioned box: the nearest absolutely placed element around it. */
function positionedBox(meta: HTMLElement | null): HTMLElement | null {
  for (let el: HTMLElement | null = meta; el && el !== document.body; el = el.parentElement)
    if (getComputedStyle(el).position === "absolute") return el;
  return null;
}

/** Undo every timestamp Koel has pinned (when Koel is turned off). */
const unpinAll = new Map<HTMLElement, () => void>();
export function restoreWhatsApp(): void {
  for (const undo of unpinAll.values()) undo();
  unpinAll.clear();
}

type Phase = "idle" | "working" | "shown" | "hidden" | "failed";

/** Restored state when a message remounts after switching chats or scrolling back into view. */
export type InitialState = {
  transcript?: string;
  /** The last run failed after some text: that text, the reason and Retry come back. */
  failure?: Failure;
  pending?: ReturnType<GetText>;
};

/**
 * Adds Koel to one voice message. Returns the action host, which marks the message as done
 * (whatsapp.ts adds it again if WhatsApp re-renders it away).
 */
export function mountWidget(p: Placement, getText: GetText, initial?: InitialState): HTMLElement {
  // Drop stale unpin hooks left behind by previous chats / virtualized rows.
  for (const [el] of unpinAll) if (!el.isConnected) unpinAll.delete(el);

  // A stale transcript from before a re-render would sit beside the new one.
  for (const old of p.anchor.parentElement?.querySelectorAll(`${HOST_TAG}[data-part="text"]`) ?? [])
    old.remove();

  const action = host("action");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "action";
  const busy = document.createElement("span");
  busy.className = "action";
  busy.setAttribute("role", "status");
  action.root.append(btn, busy);

  const text = host("text");
  /** Whether the action sits on the duration's line (true) or on its own line below the row. */
  let onLine = false;

  /**
   * Puts the action right after the duration text, if that spot is clear of the timestamp and
   * inside the bubble; otherwise on its own line below the audio row (before the transcript).
   * Runs on every render and whenever the bubble resizes.
   */
  const place = () => {
    const box = p.duration?.offsetParent as HTMLElement | null;
    if (p.duration && box) {
      if (action.el.parentElement !== box) box.append(action.el);
      Object.assign(action.el.style, {
        display: "",
        position: "absolute",
        top: "0",
        left: "0",
        marginTop: "",
        zIndex: "1",
      });
      const size = action.el.getBoundingClientRect();
      const spot = actionSpot(
        p.duration.getBoundingClientRect(),
        { width: size.width, height: size.height },
        p.meta?.getBoundingClientRect() ?? null,
        (p.anchor.parentElement ?? p.anchor).getBoundingClientRect(),
      );
      if (spot) {
        const origin = box.getBoundingClientRect();
        // Boxes are in viewport pixels; left/top are in the box's own CSS pixels (they differ under
        // CSS zoom).
        const scale = origin.width / (box.offsetWidth || origin.width || 1) || 1;
        action.el.style.left = `${(spot.left - origin.left) / scale}px`;
        action.el.style.top = `${(spot.top - origin.top) / scale}px`;
        onLine = true;
        return;
      }
    }
    // Its own line under the audio row, clear of the hanging duration.
    onLine = false;
    if (action.el.previousElementSibling !== p.anchor) p.anchor.after(action.el);
    Object.assign(action.el.style, {
      display: "block",
      position: "static",
      left: "",
      top: "",
      marginTop: "var(--koel-clear, 16px)",
    });
  };
  // Where the transcript goes: after the action when the action has its own line.
  const textAfter = () => (onLine ? p.anchor : action.el);

  // ---------- Keep the timestamp where WhatsApp put it ----------
  // WhatsApp places the timestamp against the bottom of a box that also holds the audio row, so the
  // transcript, growing that box, would push the time down. Record where it sits relative to the
  // audio row while no transcript shows, and while one does, move it back by the difference.
  const metaBox = positionedBox(p.meta);
  const original = { top: metaBox?.style.top ?? "", bottom: metaBox?.style.bottom ?? "" };
  let home: number | null = null;
  const textShows = () => text.el.isConnected && !text.el.hidden;
  const offsetFromRow = (el: Element) =>
    el.getBoundingClientRect().top - p.anchor.getBoundingClientRect().top;
  const unpin = () => {
    if (!metaBox) return;
    metaBox.style.top = original.top;
    metaBox.style.bottom = original.bottom;
  };
  const pin = () => {
    if (!metaBox) return;
    unpin();
    if (!textShows()) {
      home = offsetFromRow(metaBox);
      unpinAll.delete(action.el);
      return;
    }
    if (home === null) return;
    const drift = offsetFromRow(metaBox) - home;
    if (Math.abs(drift) < 0.5) return;
    const cs = getComputedStyle(metaBox);
    const scale = metaBox.getBoundingClientRect().height / (metaBox.offsetHeight || 1) || 1;
    if (cs.bottom !== "auto") metaBox.style.bottom = `${parseFloat(cs.bottom) + drift / scale}px`;
    else metaBox.style.top = `${parseFloat(cs.top) - drift / scale}px`;
    unpinAll.set(action.el, unpin);
  };

  const bubble = p.anchor.parentElement ?? p.anchor;
  let queued = false;
  let unsubscribePosition: (() => void) | undefined;
  const ro = new ResizeObserver(() => {
    if (!action.el.isConnected) {
      ro.disconnect();
      unsubscribePosition?.();
      unpinAll.delete(action.el);
      return;
    }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!action.el.isConnected) {
        ro.disconnect();
        unsubscribePosition?.();
        unpinAll.delete(action.el);
        return;
      }
      pin();
      place();
    });
  });
  ro.observe(bubble);

  const para = document.createElement("p");
  para.setAttribute("aria-live", "polite");
  /** Under a transcript that stopped part of the way: why. Empty otherwise. */
  const note = document.createElement("p");
  note.className = "error";
  note.setAttribute("aria-live", "polite");
  let transcript = initial?.transcript ?? "";
  /** What a failed run got before it stopped. It shows until a later run gets the whole text. */
  let partial = initial?.failure?.partial ?? "";

  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "copy";
  copy.title = chromeT("copy");
  copy.setAttribute("aria-label", chromeT("copy"));
  copy.innerHTML = GLYPH_COPY;
  copy.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(transcript || partial);
      copy.innerHTML = GLYPH_DONE;
      copy.title = chromeT("copied");
      setTimeout(() => {
        copy.innerHTML = GLYPH_COPY;
        copy.title = chromeT("copy");
      }, 1500);
    } catch {
      // No clipboard access here: the text is selectable all the same.
    }
  });
  text.root.append(para, copy, note);

  const showPosition = (position: number) => {
    busy.textContent =
      position > 0 ? chromeT("queuedPosition", [String(position)]) : chromeT("transcribing");
  };

  const render = (phase: Phase, reason = "") => {
    sample(action.el, p);
    btn.hidden = phase === "working";
    busy.hidden = phase !== "working";

    const label =
      phase === "shown"
        ? chromeT("hideTranscript")
        : phase === "failed"
          ? chromeT("retry")
          : chromeT("transcribe");
    btn.innerHTML = phase === "shown" ? "" : phase === "failed" ? GLYPH_RETRY : GLYPH_TEXT;
    btn.append(label);
    btn.setAttribute("aria-expanded", String(phase === "shown"));

    if (phase === "shown" || phase === "failed" || (phase === "working" && partial)) {
      if (text.el.previousElementSibling !== textAfter()) textAfter().after(text.el);
      sample(text.el, p);
      matchInsets(text.el, p);
      text.el.hidden = false;
      const words = phase === "shown" ? transcript : partial;
      para.className = words ? "text" : "error";
      // Left alone while it is the same, so that a retry doesn't make screen readers repeat it.
      if (para.textContent !== (words || reason)) para.textContent = words || reason;
      copy.hidden = !words;
      note.textContent = words && reason ? chromeT("errPartial", [reason]) : "";
    } else if (text.el.isConnected) {
      text.el.hidden = true;
    }
    // The transcript moved the timestamp, and the label's width changed the room on the line.
    pin();
    place();
  };

  let phase: Phase = "idle";
  const go = (next: Phase, reason?: string) => {
    phase = next;
    render(next, reason);
  };

  const settleRun = async (work: ReturnType<GetText>) => {
    showPosition(0);
    go("working");
    let res: Result;
    try {
      if ("result" in work) {
        unsubscribePosition = work.subscribe((position) => {
          if (!action.el.isConnected) return;
          showPosition(position);
          place();
        });
      }
      res = await ("result" in work ? work.result : work);
    } catch {
      res = { ok: false, error: "failed" };
    } finally {
      unsubscribePosition?.();
      unsubscribePosition = undefined;
    }
    // If the user switched chats or disabled Koel while this ran, do not re-inject a detached/ghost transcript.
    if (!action.el.isConnected) {
      ro.disconnect();
      unpinAll.delete(action.el);
      return;
    }
    if (res.ok && res.text) {
      transcript = res.text;
      go("shown");
    } else {
      // A retry that fails sooner, say while signed out, keeps the text there already is.
      partial = (!res.ok && res.partial) || partial;
      go("failed", reasonFor(res));
    }
  };

  btn.addEventListener("click", (e) => {
    // Keep WhatsApp from treating the click as its own.
    e.stopPropagation();
    e.preventDefault();
    if (phase === "working") return;
    if (phase === "shown") return go("hidden");
    if (phase === "hidden" && transcript) return go("shown");
    void settleRun(getText());
  });

  // Place the action host into the message before any initial render so textAfter().after(text.el)
  // always has a connected anchor when restoring a cached transcript.
  place();
  if (initial?.transcript) {
    go("shown");
  } else if (initial?.pending) {
    void settleRun(initial.pending);
  } else if (initial?.failure) {
    go("failed", reasonFor(initial.failure));
  } else {
    go("idle");
  }
  return action.el;
}
