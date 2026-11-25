import { CANCEL_CAPTURE, CAPTURE_AUDIO, type CaptureResult, FROM_MAIN } from "./bridge";

export type CaptureTarget = Pick<
  Window,
  "addEventListener" | "removeEventListener" | "dispatchEvent"
>;

/** Allow main world to clean up first, while covering a missing or unresponsive helper. */
const DEFAULT_TIMEOUT_MS = 12_000;

export function createAudioCapturer(win: CaptureTarget, timeoutMs = DEFAULT_TIMEOUT_MS) {
  let seq = 0;

  return function captureAudio(button: HTMLElement, signal: AbortSignal): Promise<CaptureResult> {
    const id = ++seq;
    const failure = (reason: string) =>
      ({ source: FROM_MAIN, type: "no-audio", id, reason }) as const;
    if (signal.aborted) return Promise.resolve(failure("cancelled"));
    if (!button.isConnected) return Promise.resolve(failure("detached"));

    return new Promise((resolve) => {
      const finish = (result: CaptureResult) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        win.removeEventListener("message", onMessage);
        resolve(result);
      };
      const cancel = (reason: string) => {
        finish(failure(reason));
        win.dispatchEvent(new CustomEvent(CANCEL_CAPTURE, { detail: id }));
      };
      const onAbort = () => cancel("cancelled");
      const onMessage = (e: MessageEvent<CaptureResult>) => {
        if (e.source !== win || e.data?.source !== FROM_MAIN || e.data.id !== id) return;
        finish(e.data);
      };
      const timer = setTimeout(() => cancel("timeout"), timeoutMs);
      win.addEventListener("message", onMessage);
      signal.addEventListener("abort", onAbort, { once: true });
      button.dispatchEvent(new CustomEvent(CAPTURE_AUDIO, { bubbles: true, detail: id }));
    });
  };
}
