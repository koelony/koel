import { expect, test } from "bun:test";
import { joinTexts, splitAtPauses, wavFile } from "../src/cloud/pieces";

const RATE = 16_000;

/** Sound with no pause in it; the same every time. */
function noise(seconds: number): Int16Array {
  let seed = 7;
  return Int16Array.from({ length: Math.round(seconds * RATE) }, () => {
    seed = (seed * 48271) % 2147483647;
    return (seed % 20_000) - 10_000;
  });
}

function quiet(pcm: Int16Array, from: number, to: number, volume = 0): void {
  for (let i = from * RATE; i < to * RATE; i++) pcm[i] = Math.round(pcm[i] * volume);
}

test("every sample is in exactly one piece, in order, whatever the length", () => {
  const all = noise(95.3);
  for (const length of [0, 1, 30 * RATE - 1, 30 * RATE, 30 * RATE + 1, 35 * RATE, all.length]) {
    const pcm = all.subarray(0, length);
    const pieces = splitAtPauses(pcm);
    expect(Buffer.concat(pieces.map(bytes)).equals(bytes(pcm))).toBe(true);
    for (const piece of pieces) {
      expect(piece.length).toBeGreaterThan(0);
      expect(piece.length).toBeLessThanOrEqual(30 * RATE);
    }
  }
});

const bytes = (pcm: Int16Array) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);

test("up to 30 seconds stays whole", () => {
  expect(splitAtPauses(noise(30))).toHaveLength(1);
  expect(splitAtPauses(new Int16Array(0))).toEqual([]);
});

/** Where the first cut is, in seconds. */
const firstCut = (pcm: Int16Array) => splitAtPauses(pcm)[0].length / RATE;

test("a cut is in a pause, away from the words on both sides, not at the 30 second mark", () => {
  const short = noise(50);
  quiet(short, 22, 22.2);
  expect(firstCut(short)).toBeCloseTo(22.1, 2);
  const long = noise(50);
  quiet(long, 22, 23);
  expect(firstCut(long)).toBeWithin(22.15, 22.86);
});

test("the quietest pause wins, and one before the last 12 seconds is too early", () => {
  const pcm = noise(50);
  quiet(pcm, 16, 17);
  quiet(pcm, 20, 20.6, 0.01);
  quiet(pcm, 27, 27.6, 0.2);
  expect(firstCut(pcm)).toBeWithin(20.15, 20.46);
});

test("silence is cut as late as it can be, so there are few pieces", () => {
  const pieces = splitAtPauses(new Int16Array(90 * RATE));
  expect(pieces.map((piece) => piece.length / RATE)).toEqual([30, 30, 30]);
});

test("a little over 30 seconds does not leave a piece of a word or two", () => {
  for (const seconds of [30.1, 33, 60.5]) {
    const last = splitAtPauses(noise(seconds)).at(-1);
    expect(last?.length).toBeGreaterThanOrEqual(5 * RATE);
  }
});

test("a WAV file is what Koelony Cloud reads: 16 kHz, mono, 16 bits, a 44 byte header", () => {
  const whole = Int16Array.of(9, 1, -2, 32767, -32768, 9);
  // Written by Python's wave module.
  expect(Buffer.from(wavFile(whole.subarray(1, 5))).toString("hex")).toBe(
    "524946462c00000057415645666d74201000000001000100803e0000007d00000200100064617461080000000100feffff7f0080",
  );
});

test("texts join as on this computer, but two English words stay two", () => {
  expect(joinTexts([])).toBe("");
  expect(joinTexts(["\u4f60\u597d", "", "\u4e16\u754c"])).toBe("\u4f60\u597d\u4e16\u754c");
  expect(joinTexts(["\u6211\u800c\u5bb6 send", "email \u4ff4\u4f60"])).toBe(
    "\u6211\u800c\u5bb6 send email \u4ff4\u4f60",
  );
  expect(joinTexts(["OK", "\u5514\u8a72"])).toBe("OK\u5514\u8a72");
  expect(joinTexts(["\u4e09\u9ede", "3pm"])).toBe("\u4e09\u9ede3pm");
  expect(joinTexts(["That is all.", "Bye"])).toBe("That is all. Bye");
  expect(joinTexts(["room 12", "", "34"])).toBe("room 12 34");
  expect(joinTexts(["caf\u00e9", "\u00e0 la carte"])).toBe("caf\u00e9 \u00e0 la carte");
  expect(joinTexts(["\u597d\u3002", "Bye"])).toBe("\u597d\u3002Bye");
});
