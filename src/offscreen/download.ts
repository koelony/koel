/**
 * Downloads the model parts listed in manifest.json into the Cache API, one part at a time, with
 * progress. Parts already in the cache are skipped, so a cut-off download resumes where it stopped.
 * The state (src/shared/model.ts) goes to chrome.storage.local, where the popup reads it.
 */
import { MODEL, type ModelState } from "../shared/model";

export type ModelManifest = {
  model: string;
  variant: string;
  files: { name: string; size: number; parts: { name: string; size: number }[] }[];
};

const MANIFEST_URL = `${MODEL.base}manifest.json`;
const partUrl = (name: string) => `${MODEL.base}${name}`;

export async function fetchManifest(signal?: AbortSignal): Promise<ModelManifest> {
  const cache = await caches.open(MODEL.cache);
  const cached = await cache.match(MANIFEST_URL);
  if (cached) return cached.json();
  const res = await fetch(MANIFEST_URL, { signal, cache: "no-cache" });
  if (!res.ok) throw new Error(`manifest.json: HTTP ${res.status}`);
  const text = await res.text();
  await cache.put(
    MANIFEST_URL,
    new Response(text, { headers: { "content-type": "application/json" } }),
  );
  return JSON.parse(text);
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
  const man = await fetchManifest(signal);
  const cache = await caches.open(MODEL.cache);
  const total = totalOf(man);
  let done = 0;
  let lastReport = 0;
  const tick = (force = false) => {
    const now = Date.now();
    if (force || now - lastReport > 250) {
      lastReport = now;
      report({ status: "downloading", done, total });
    }
  };
  tick(true);
  for (const p of parts(man)) {
    const url = partUrl(p.name);
    if (await cache.match(url)) {
      done += p.size;
      tick();
      continue;
    }
    // no-store: the Cache API keeps the only copy; the HTTP cache would hold a second 1.17 GB.
    const res = await fetch(url, { signal, cache: "no-store" });
    if (!res.ok || !res.body) throw new Error(`${p.name}: HTTP ${res.status}`);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      chunks.push(value);
      got += value.length;
      done += value.length;
      tick();
    }
    if (got !== p.size) throw new Error(`${p.name}: got ${got} bytes, expected ${p.size}`);
    await cache.put(url, new Response(new Blob(chunks as BlobPart[])));
  }
  report({ status: "ready", total });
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
