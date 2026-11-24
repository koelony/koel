/**
 * The model in the Cache API: downloading it (loader.ts: Hugging Face first, the demo as fallback,
 * parts already cached skipped, so a cut-off download resumes), reading it back, and deleting it.
 * Cache keys are the fallback's URLs. The state (src/shared/model.ts) goes to the service worker,
 * which stores it for the popup.
 */
import { log } from "../shared/log";
import { MODEL, type ModelState } from "../shared/model";
import { downloadModel, type ModelManifest } from "./loader";

export type { ModelManifest };

const MANIFEST_URL = `${MODEL.fallback}manifest.json`;
const partUrl = (name: string) => `${MODEL.fallback}${name}`;

/** The manifest of the downloaded model (from the cache; the download put it there). */
export async function fetchManifest(): Promise<ModelManifest> {
  const cache = await caches.open(MODEL.cache);
  const cached = await cache.match(MANIFEST_URL);
  if (!cached) throw new Error("the model is not downloaded");
  return cached.json();
}

const parts = (m: ModelManifest) => m.files.flatMap((f) => f.parts);
const totalOf = (m: ModelManifest) => m.files.reduce((a, f) => a + f.size, 0);

/** How much of the model is in the cache. Reads nothing but the cache index. */
export async function cachedBytes(): Promise<{ done: number; total: number } | null> {
  const cache = await caches.open(MODEL.cache);
  const res = await cache.match(MANIFEST_URL);
  if (!res) return null;
  const man: ModelManifest = await res.json();
  let done = 0;
  for (const p of parts(man)) if (await cache.match(partUrl(p.name))) done += p.size;
  return { done, total: totalOf(man) };
}

export async function download(
  signal: AbortSignal,
  report: (s: ModelState) => void,
): Promise<void> {
  let lastReport = 0;
  let total: number = MODEL.bytes;
  const t0 = performance.now();
  const result = await downloadModel({
    primary: MODEL.primary,
    fallback: MODEL.fallback,
    cacheName: MODEL.cache,
    signal,
    concurrency: 3,
    onProgress: (done, all) => {
      total = all;
      const now = Date.now();
      if (now - lastReport > 250 || done === all) {
        lastReport = now;
        report({ status: "downloading", done, total: all });
      }
    },
  });
  log(
    "download",
    `model ready from ${result.source} in ${((performance.now() - t0) / 1000).toFixed(0)} s`,
  );
  report({ status: "ready", total, source: result.source });
}

/** Reads a whole file of the model from the cache, joining its parts. */
export async function readFile(man: ModelManifest, name: string): Promise<Uint8Array> {
  const file = man.files.find((f) => f.name === name);
  if (!file) throw new Error(`${name} is not in the model`);
  const cache = await caches.open(MODEL.cache);
  const out = new Uint8Array(file.size);
  let off = 0;
  for (const p of file.parts) {
    const res = await cache.match(partUrl(p.name));
    if (!res) throw new Error(`${p.name} is not downloaded`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    out.set(bytes, off);
    off += bytes.length;
  }
  if (off !== file.size) throw new Error(`${name}: ${off} bytes, expected ${file.size}`);
  return out;
}

export async function removeModel(): Promise<void> {
  await caches.delete(MODEL.cache);
}
