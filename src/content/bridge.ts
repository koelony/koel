/**
 * Messages between the WhatsApp content script (isolated world) and its helper in the page's main
 * world, over window.postMessage. Both sides check `source`, and ignore everything else.
 */
export const TO_MAIN = "koel:to-main";
export const FROM_MAIN = "koel:from-main";

/** Isolated → main: catch the audio of the next voice message that starts to play (or the one already playing). */
export type CaptureRequest = {
  source: typeof TO_MAIN;
  type: "capture";
  id: number;
  /** When the message is already playing, read its active audio element without pausing it. */
  preferPlaying?: boolean;
};

/** Main → isolated: the audio file's bytes, or why there are none. */
export type CaptureResult =
  | { source: typeof FROM_MAIN; type: "audio"; id: number; mime: string; data: ArrayBuffer }
  | { source: typeof FROM_MAIN; type: "no-audio"; id: number; reason: string };
