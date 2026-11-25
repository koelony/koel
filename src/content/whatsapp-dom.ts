/**
 * Finding voice messages in WhatsApp Web's markup. Pure DOM, no extension APIs, so the tests can run
 * it on a copy of the real markup (test/fixtures/whatsapp-voice-message.html).
 *
 * What the real page looked like (2026-11, checked on a real voice message):
 * - Icons are inline SVGs named by their <title>: the play button holds
 *   <svg><title>ic-play-arrow-filled</title></svg>. There is no span[data-icon] any more.
 * - The play button is a real <button>; its aria-label is in the UI's language, so it is not used.
 * - Each message is wrapped in div[data-testid="msg-container"]; [data-id] is not on it.
 * - The player has a role="slider" (playback position, aria-valuemax = length in seconds) next to
 *   the play button, and a separate speed button ("1×") with no icon.
 * - Class names are generated (x1n2onr6 …) and change; nothing here uses them.
 *
 * A voice message is then: a message wrapper that holds a slider and a <button> whose SVG title is
 * a play or pause icon. The old span[data-icon] markup is still recognised, as a fallback.
 */

export const SELECTORS = {
  /** Message wrappers, newest markup first. */
  message: ['[data-testid="msg-container"]', "[data-id]"],
  /** The playback position of a voice player. */
  slider: '[role="slider"], input[type="range"]',
  /** Icon <title>s, current markup. The pause name is a guess from the play one: not yet seen. */
  iconTitle: /^ic-(play-arrow|pause)(-filled)?$/,
  /** The timestamp, inside the message. */
  meta: '[data-testid="msg-meta"]',
  /** A duration label: m:ss or h:mm:ss. */
  durationText: /^\d{1,2}(:\d{2}){1,2}$/,
  /** Icons, older markup. */
  legacyIcon: [
    'span[data-icon="audio-play"]',
    'span[data-icon="ptt-play"]',
    'span[data-icon="audio-pause"]',
    'span[data-icon="ptt-pause"]',
  ].join(","),
};

export type VoiceMessage = {
  /** The message wrapper. */
  message: Element;
  /** What to press to play it. */
  button: HTMLElement;
  /** The row holding the play button and the slider. */
  player: Element;
  /**
   * The whole audio row (player, speed button, avatar): the first ancestor of the player whose
   * parent also holds the timestamp. The transcript goes right after it, at the bubble's width.
   * Falls back to the player row when the timestamp is not found.
   */
  anchor: Element;
  /** The duration ("0:10"), which WhatsApp hangs under the waveform; the action goes on its line. */
  duration: HTMLElement | null;
};

/** The message wrapper around an element, by the newest markup first. */
export function messageOf(el: Element): Element | null {
  for (const sel of SELECTORS.message) {
    const m = el.closest(sel);
    if (m) return m;
  }
  return null;
}

/** The play (or pause) button of a voice player inside `scope`, if any. */
export function playButtonIn(scope: ParentNode): HTMLElement | null {
  for (const title of scope.querySelectorAll("button svg > title")) {
    if (SELECTORS.iconTitle.test(title.textContent?.trim() ?? ""))
      return title.closest("button") as HTMLElement;
  }
  const legacy = scope.querySelector(SELECTORS.legacyIcon);
  if (legacy) return (legacy.closest('button, [role="button"]') ?? legacy) as HTMLElement;
  return null;
}

/** True when the voice message's button is currently showing a pause icon (already playing). */
export function isPauseButton(button: Element): boolean {
  for (const title of button.querySelectorAll("svg > title")) {
    if (/^ic-pause(-filled)?$/.test(title.textContent?.trim() ?? "")) return true;
  }
  return (
    button.querySelector('span[data-icon="audio-pause"], span[data-icon="ptt-pause"]') !== null
  );
}

/** WhatsApp's stable per-message id on the wrapper or its row ancestor, when present. */
export function messageIdOf(message: Element): string | null {
  const id = message.closest("[data-id]")?.getAttribute("data-id")?.trim();
  return id || null;
}

/** The nearest ancestor of the button that also holds the slider: the player's row. */
function playerOf(button: Element, message: Element): Element | null {
  let el: Element | null = button.parentElement;
  while (el && el !== message) {
    if (el.querySelector(SELECTORS.slider)) return el;
    el = el.parentElement;
  }
  return null;
}

/** The audio row: the first ancestor of the player (within the message) whose parent holds the
 * timestamp. */
export function anchorOf(player: Element, message: Element): Element {
  let el: Element = player;
  while (el.parentElement && el !== message) {
    if (el.parentElement.querySelector(SELECTORS.meta)) return el === message ? player : el;
    el = el.parentElement;
  }
  return player;
}

/** The duration label inside the player row: an element whose own text is m:ss, beside the slider. */
export function durationIn(player: Element): HTMLElement | null {
  for (const el of player.querySelectorAll<HTMLElement>("div, span")) {
    if (el.children.length === 0 && SELECTORS.durationText.test(el.textContent?.trim() ?? ""))
      return el;
  }
  return null;
}

/**
 * Every voice message under `root` for which `done(message)` is false. A message counts only when
 * its play button and its slider share a row, so a video's play button (no slider) and the speed
 * button (no icon) are left alone.
 */
export function findVoiceMessages(
  root: ParentNode,
  done: (message: Element) => boolean,
): VoiceMessage[] {
  const found: VoiceMessage[] = [];
  const seen = new Set<Element>();
  const candidates = [
    ...root.querySelectorAll("button svg > title"),
    ...root.querySelectorAll(SELECTORS.legacyIcon),
  ];
  for (const el of candidates) {
    const message = messageOf(el);
    if (!message || seen.has(message) || done(message)) continue;
    const button = playButtonIn(message);
    if (!button) continue;
    const player = playerOf(button, message);
    if (!player) continue;
    seen.add(message);
    found.push({
      message,
      button,
      player,
      anchor: anchorOf(player, message),
      duration: durationIn(player),
    });
  }
  return found;
}
