/**
 * A voice message in the pieces Koelony Cloud takes: WAV files of up to 30 seconds, 16 kHz, mono,
 * 16 bits. The model on this computer has its own cutting (src/offscreen/asr/lib.ts), which can go a
 * little over 30 seconds.
 */
const RATE = 16_000;
const LONGEST = 30 * RATE;
/** How far before the 30 second mark a cut may be. */
const LOOK_BACK = 12 * RATE;
/** The last piece is at least this long, so no request is spent on a word or two. */
const SHORTEST_END = 5 * RATE;
/** Cuts are tried every 20 ms, each with 160 ms of sound on both sides. */
const STEP = RATE / 50;
const REACH = 8 * STEP;

/** Loudness around a cut. The nearer, the more it counts, so the best cut is mid-pause. */
function loudness(pcm: Int16Array, cut: number): number {
  let sum = 0;
  for (let i = 0; i < REACH; i++)
    sum += (REACH - i) * (Math.abs(pcm[cut - 1 - i]) + Math.abs(pcm[cut + i]));
  return sum;
}

/** Cuts at the quietest points. Every sample is in exactly one piece. */
export function splitAtPauses(pcm: Int16Array): Int16Array[] {
  const pieces: Int16Array[] = [];
  let start = 0;
  while (pcm.length - start > LONGEST) {
    const latest = Math.min(start + LONGEST, pcm.length - SHORTEST_END);
    const earliest = start + LONGEST - LOOK_BACK;
    let cut = latest;
    let quietest = Number.POSITIVE_INFINITY;
    // From the end, so that equally quiet points give the longest piece.
    for (let at = latest; at >= earliest; at -= STEP) {
      const loud = loudness(pcm, at);
      if (loud < quietest) {
        quietest = loud;
        cut = at;
      }
    }
    pieces.push(pcm.subarray(start, cut));
    start = cut;
  }
  if (start < pcm.length) pieces.push(pcm.subarray(start));
  return pieces;
}

export function wavFile(pcm: Int16Array): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(file.buffer);
  const word = (at: number, letters: string) => file.set(new TextEncoder().encode(letters), at);
  word(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true); // the length of the format below
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per sample
  view.setUint16(34, 16, true); // bits per sample
  word(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  file.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), 44);
  return file;
}

/**
 * Joins the pieces' texts with nothing between them, as the model on this computer does, except where
 * two English words or numbers would become one.
 */
export function joinTexts(texts: string[]): string {
  return texts.reduce((all, text) => {
    const apart =
      /[\p{Script=Latin}\d][.,!?;:]?$/u.test(all) && /^[\p{Script=Latin}\d]/u.test(text);
    return all + (apart ? " " : "") + text;
  }, "");
}
