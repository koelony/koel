/**
 * Runs in WhatsApp Web's own JavaScript world (manifest: "world": "MAIN", document_start), because
 * the decrypted voice message only exists there, as a Blob behind a blob: URL handed to an audio
 * element. Two small hooks, both pass-through:
 *
 * - URL.createObjectURL remembers audio Blobs by URL (the newest 50).
 * - HTMLMediaElement.prototype.play: while the content script has asked for a capture, the next
 *   play() is muted, paused at once, and its Blob is posted back. Otherwise play() is untouched.
 *
 * No network, no storage, nothing leaves the page except to Koel's own content script.
 */
import { type CaptureRequest, type CaptureResult, FROM_MAIN, TO_MAIN } from "./bridge";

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

let capture: { id: number; timer: number } | null = null;
let lastPlaying: HTMLMediaElement | null = null;

const reply = (msg: CaptureResult, transfer: Transferable[] = []) =>
  window.postMessage(msg, location.origin, transfer);

async function bytesOf(src: string): Promise<{ data: ArrayBuffer; mime: string } | null> {
  const blob =
    blobs.get(src) ?? (src.startsWith("blob:") ? await fetch(src).then((r) => r.blob()) : null);
  return blob ? { data: await blob.arrayBuffer(), mime: blob.type } : null;
}

const play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
  if (!capture) {
    lastPlaying = this;
    return play.call(this);
  }
  const { id, timer } = capture;
  capture = null;
  console.info("[Koel main] caught play() for", this.currentSrc || this.src || "(no src)");
  clearTimeout(timer);
  const wasMuted = this.muted;
  this.muted = true;
  const started = play.call(this);
  const stop = () => {
    this.pause();
    this.currentTime = 0;
    this.muted = wasMuted;
  };
  const stopped = started.then(stop, stop);
  const src = this.currentSrc || this.src;
  // Wait for pause/unmute to settle before replying so the next queued capture sees a clean player.
  void Promise.all([stopped, bytesOf(src)]).then(
    ([, got]) =>
      got
        ? reply({ source: FROM_MAIN, type: "audio", id, ...got }, [got.data])
        : reply({ source: FROM_MAIN, type: "no-audio", id, reason: "not a blob" }),
    (e) => reply({ source: FROM_MAIN, type: "no-audio", id, reason: String(e) }),
  );
  return started;
};

window.addEventListener("message", (e: MessageEvent<CaptureRequest>) => {
  if (e.source !== window || e.data?.source !== TO_MAIN || e.data.type !== "capture") return;
  if (capture) {
    clearTimeout(capture.timer);
    reply({ source: FROM_MAIN, type: "no-audio", id: capture.id, reason: "superseded" });
    capture = null;
  }
  const id = e.data.id;
  if (e.data.preferPlaying) {
    const src = lastPlaying && !lastPlaying.paused ? lastPlaying.currentSrc || lastPlaying.src : "";
    if (src) {
      void bytesOf(src).then(
        (got) =>
          got
            ? reply({ source: FROM_MAIN, type: "audio", id, ...got }, [got.data])
            : reply({ source: FROM_MAIN, type: "no-audio", id, reason: "not-playing" }),
        (err) => reply({ source: FROM_MAIN, type: "no-audio", id, reason: String(err) }),
      );
    } else {
      reply({ source: FROM_MAIN, type: "no-audio", id, reason: "not-playing" });
    }
    return;
  }
  const timer = window.setTimeout(() => {
    if (capture?.id !== id) return;
    capture = null;
    console.warn("[Koel main] no audio element started playing within 10 s");
    reply({ source: FROM_MAIN, type: "no-audio", id, reason: "timeout" });
  }, 10_000);
  capture = { id, timer };
});
