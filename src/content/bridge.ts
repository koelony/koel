/**
 * The isolated script dispatches a synchronous DOM event on the chosen play button. The main-world
 * script can arm and press the same button before another task runs. Audio comes back by postMessage.
 */
export const CAPTURE_AUDIO = "koel:capture-audio";
export const CANCEL_CAPTURE = "koel:cancel-capture";
export const FROM_MAIN = "koel:from-main";

export type CaptureResult =
  | { source: typeof FROM_MAIN; type: "audio"; id: number; mime: string; data: ArrayBuffer }
  | { source: typeof FROM_MAIN; type: "no-audio"; id: number; reason: string };
