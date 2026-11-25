import { expect, test } from "bun:test";
import { MIN_CHUNK_SEC, SR, splitChunks } from "../src/offscreen/asr/lib";
import { floatToPcm16Base64, pcm16Base64ToFloat } from "../src/shared/pcm";

test("audio under 30 s is one chunk; longer audio splits near each 30 s mark", () => {
  expect(splitChunks(new Float32Array(10 * SR))).toHaveLength(1);
  const long = new Float32Array(75 * SR).map((_, i) => Math.sin(i / 7) * 0.5);
  const chunks = splitChunks(long);
  expect(chunks).toHaveLength(3);
  for (const c of chunks) expect(c.length).toBeLessThanOrEqual(35 * SR);
  expect(chunks.reduce((a, c) => a + c.length, 0)).toBeGreaterThanOrEqual(75 * SR);
  expect(chunks.at(-1)?.length).toBeGreaterThanOrEqual(MIN_CHUNK_SEC * SR);
});

test("empty audio produces no chunks and sub-0.5 s audio pads to MIN_CHUNK_SEC", () => {
  expect(splitChunks(new Float32Array(0))).toEqual([]);
  const tiny = splitChunks(new Float32Array(1600));
  expect(tiny).toHaveLength(1);
  expect(tiny[0].length).toBe(MIN_CHUNK_SEC * SR);
});

test("PCM survives the trip through a message", () => {
  const wav = new Float32Array(16000).map((_, i) => Math.sin(i / 10) * 0.8);
  const back = pcm16Base64ToFloat(floatToPcm16Base64(wav));
  expect(back).toHaveLength(wav.length);
  let err = 0;
  for (let i = 0; i < wav.length; i++) err = Math.max(err, Math.abs(back[i] - wav[i]));
  expect(err).toBeLessThan(1 / 16000);
});
