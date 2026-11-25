/**
 * Serializes audio captures between the content script and the main-world play() hook.
 *
 * WhatsApp Web plays one voice message at a time and the main-world hook intercepts the next
 * play() call globally, so concurrent clicks must take turns capturing their Blob before each
 * decoded clip is handed off to the transcription queue.
 */
import { createQueue } from "../shared/queue";
import { type CaptureRequest, type CaptureResult, FROM_MAIN, TO_MAIN } from "./bridge";

export type CaptureTarget = Pick<
  Window,
  "addEventListener" | "removeEventListener" | "postMessage"
>;

export type CaptureOptions = {
  /** Checked right when this capture reaches the head of the queue; false skips arming main world. */
  ready?: () => boolean;
  /** Ask main world to read the currently playing audio element without clicking pause. */
  preferPlaying?: boolean;
};

/** Slightly longer than whatsapp-main.ts's 10 s timeout, so a missing main-world script cannot stall the queue. */
const DEFAULT_TIMEOUT_MS = 12_000;

export function createAudioCapturer(
  win: CaptureTarget,
  origin: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  const enqueue = createQueue();
  let seq = 0;

  return function captureAudio(press: () => void, opts?: CaptureOptions): Promise<CaptureResult> {
    return enqueue(
      () =>
        new Promise<CaptureResult>((resolve) => {
          const id = ++seq;
          if (opts?.ready && !opts.ready()) {
            resolve({ source: FROM_MAIN, type: "no-audio", id, reason: "detached" });
            return;
          }
          let settled = false;
          const finish = (result: CaptureResult) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            win.removeEventListener("message", onMessage);
            resolve(result);
          };
          const onMessage = (e: MessageEvent<CaptureResult>) => {
            if (e.source !== win || e.data?.source !== FROM_MAIN || e.data.id !== id) return;
            finish(e.data);
          };
          const timer = setTimeout(() => {
            finish({ source: FROM_MAIN, type: "no-audio", id, reason: "timeout" });
          }, timeoutMs);
          win.addEventListener("message", onMessage);
          const req: CaptureRequest = {
            source: TO_MAIN,
            type: "capture",
            id,
            ...(opts?.preferPlaying ? { preferPlaying: true } : {}),
          };
          win.postMessage(req, origin);
          try {
            press();
          } catch (e) {
            finish({ source: FROM_MAIN, type: "no-audio", id, reason: String(e) });
          }
        }),
    );
  };
}
