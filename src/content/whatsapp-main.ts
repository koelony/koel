/**
 * The main-world bridge reads the audio Blob from WhatsApp's player. A capture starts from the
 * native button in the requested message. Playback outside an armed capture passes through.
 */
import { CANCEL_CAPTURE, CAPTURE_AUDIO, type CaptureResult, FROM_MAIN } from "./bridge";
import { isPauseButton, messageIdOf, messageOf, playButtonIn } from "./whatsapp-dom";

const blobs = new Map<string, Blob>();
const KEEP = 200;
const createObjectURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = (obj: Blob | MediaSource): string => {
  const url = createObjectURL(obj);
  if (obj instanceof Blob && obj.type.startsWith("audio/")) {
    blobs.set(url, obj);
    if (blobs.size > KEEP) blobs.delete(blobs.keys().next().value as string);
  }
  return url;
};

type Capture = {
  id: number;
  message: Element;
  messageId: string | null;
  timer: number;
  phase: "pausing" | "armed" | "reading";
  observer?: MutationObserver;
  restore?: () => void;
};

let capture: Capture | null = null;
const isCurrent = (job: Capture) =>
  job.message.isConnected && messageIdOf(job.message) === job.messageId;

function finish(job: Capture, audio?: { data: ArrayBuffer; mime: string }, reason = "not a blob") {
  if (capture !== job) return;
  capture = null;
  clearTimeout(job.timer);
  job.observer?.disconnect();
  job.restore?.();
  const result: CaptureResult =
    audio && isCurrent(job)
      ? { source: FROM_MAIN, type: "audio", id: job.id, ...audio }
      : { source: FROM_MAIN, type: "no-audio", id: job.id, reason };
  window.postMessage(result, location.origin, result.type === "audio" ? [result.data] : []);
}

async function bytesOf(src: string): Promise<{ data: ArrayBuffer; mime: string } | undefined> {
  const blob =
    blobs.get(src) ?? (src.startsWith("blob:") ? await fetch(src).then((r) => r.blob()) : null);
  return blob ? { data: await blob.arrayBuffer(), mime: blob.type } : undefined;
}

const play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
  const job = capture;
  if (job?.phase !== "armed") return play.call(this);
  if (!isCurrent(job)) {
    finish(job, undefined, "detached");
    return play.call(this);
  }
  // When a player is in the DOM, its message must match. WhatsApp can also use detached audio.
  const owner = messageOf(this);
  if (this instanceof HTMLVideoElement || (owner && owner !== job.message)) return play.call(this);

  job.phase = "reading";
  // A shared player may still report the previous track in currentSrc until the new load starts.
  const src = this.src || this.currentSrc;
  const wasMuted = this.muted;
  this.muted = true;
  job.restore = () => {
    job.restore = undefined;
    try {
      if ((this.src || this.currentSrc) === src) {
        this.pause();
        this.currentTime = 0;
      }
    } finally {
      this.muted = wasMuted;
    }
  };
  const started = play.call(this);
  void Promise.all([started, bytesOf(src)]).then(
    ([, audio]) => finish(job, audio),
    (error) => finish(job, undefined, __KOEL_DEBUG__ ? "media-error" : String(error)),
  );
  return started;
};

function pressPlay(job: Capture): void {
  if (capture !== job || job.phase !== "pausing") return;
  if (!isCurrent(job)) {
    finish(job, undefined, "detached");
    return;
  }
  const button = playButtonIn(job.message);
  if (!button || isPauseButton(button)) return;
  job.phase = "armed";
  button.click();
}

window.addEventListener(CAPTURE_AUDIO, (event) => {
  if (!(event instanceof CustomEvent) || !Number.isSafeInteger(event.detail)) return;
  const button = event.target;
  if (!(button instanceof HTMLElement)) return;
  const message = messageOf(button);
  if (!message || playButtonIn(message) !== button) return;
  if (capture) finish(capture, undefined, "superseded");

  const job: Capture = {
    id: event.detail,
    message,
    messageId: messageIdOf(message),
    timer: window.setTimeout(() => finish(job, undefined, "timeout"), 10_000),
    phase: "pausing",
  };
  capture = job;
  job.observer = new MutationObserver(() => {
    if (!isCurrent(job)) finish(job, undefined, "detached");
    else pressPlay(job);
  });
  job.observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-id"],
  });

  if (!isPauseButton(button)) {
    pressPlay(job);
    return;
  }

  // Only reuse an already-playing element if it belongs to this message. A global player can
  // have switched tracks while the request was queued, so use this message's controls instead.
  const audio = [...message.querySelectorAll("audio")].find((element) => !element.paused);
  const src = audio?.currentSrc || audio?.src;
  if (src) {
    job.phase = "reading";
    void bytesOf(src).then(
      (data) => finish(job, data),
      (error) => finish(job, undefined, __KOEL_DEBUG__ ? "media-error" : String(error)),
    );
    return;
  }

  job.observer.observe(message, {
    childList: true,
    subtree: true,
    attributes: true,
    characterData: true,
  });
  button.click();
  pressPlay(job);
});

window.addEventListener(CANCEL_CAPTURE, (event) => {
  if (event instanceof CustomEvent && capture && capture.id === event.detail) {
    finish(capture, undefined, "cancelled");
  }
});

// Let manual player clicks win while WhatsApp is still preparing our requested clip.
window.addEventListener(
  "click",
  (event) => {
    if (!capture || !event.isTrusted || !(event.target instanceof Element)) return;
    const message = messageOf(event.target);
    if (message && playButtonIn(message)?.contains(event.target)) {
      finish(capture, undefined, "playback changed");
    }
  },
  true,
);
