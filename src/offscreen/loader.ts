/**
 * Downloads the model package (manifest.json and its parts) into the Cache API, from a primary
 * host (the commit-pinned Hugging Face repo) with the Koelony demo as a fallback.
 *
 * - Parts download a few at a time (bounded concurrency).
 * - Each request retries with exponential backoff on 408, 429 and 5xx (honouring Retry-After), on
 *   network errors and on a truncated body; progress from a failed attempt is taken back.
 * - If the primary fails after its retries (the manifest or any part), the rest of the run uses the
 *   fallback.
 * - Cache keys are always the fallback's (canonical) URLs, whichever host served the bytes, so a
 *   model downloaded before the move to Hugging Face stays valid and nothing is stored twice.
 *
 * The same approach as the Koelony web demo's loader (Apache-2.0). Everything it touches (fetch,
 * the Cache API, sleeping) can be passed in, so the tests run without a network.
 */

export type ManifestPart = { name: string; size: number };
export type ModelManifest = {
  model?: string;
  variant?: string;
  files: { name: string; size: number; parts: ManifestPart[] }[];
};

export type CacheLike = Pick<Cache, "match" | "put">;
export type CachesLike = { open(name: string): Promise<CacheLike> };

export type LoaderOptions = {
  /** Tried first; omit to use the fallback only. */
  primary?: string;
  /** The fallback, and the base of every cache key. */
  fallback: string;
  cacheName: string;
  signal?: AbortSignal;
  /** Bytes in the cache or downloaded so far, of the total. */
  onProgress?: (done: number, total: number) => void;
  concurrency?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  fetchFn?: typeof fetch;
  cachesApi?: CachesLike;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  jitterFn?: (delayMs: number) => number;
};

export type LoadResult = {
  manifest: ModelManifest;
  /** Where the bytes came from in this run ("cache" when nothing was downloaded). */
  source: "cache" | "primary" | "fallback" | "primary+fallback";
};

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
    readonly retryAfterMs: number | null,
  ) {
    super(`HTTP ${status} ${url}`);
  }
  get retryable(): boolean {
    return RETRYABLE.has(this.status);
  }
}

export const slash = (url: string) => (url.endsWith("/") ? url : `${url}/`);

/** Retry-After as milliseconds: seconds, or an HTTP date. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  const v = header?.trim();
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

export function backoffMs(
  attempt: number,
  base: number,
  max: number,
  retryAfter: number | null,
  jitter: (ms: number) => number,
): number {
  if (retryAfter !== null) return Math.min(max, Math.max(base, retryAfter));
  const exp = Math.min(max, base * 2 ** attempt);
  return Math.min(max, exp + Math.max(0, jitter(exp)));
}

const abortError = () => new DOMException("The download was cancelled.", "AbortError");

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(abortError());
      },
      { once: true },
    );
  });
}

export async function downloadModel(opts: LoaderOptions): Promise<LoadResult> {
  const fetchFn = opts.fetchFn ?? globalThis.fetch.bind(globalThis);
  const cachesApi = opts.cachesApi ?? caches;
  const sleep = opts.sleepFn ?? defaultSleep;
  const jitter = opts.jitterFn ?? ((ms: number) => Math.floor(Math.random() * ms * 0.25));
  const concurrency = Math.max(1, opts.concurrency ?? 3);
  const maxRetries = Math.max(0, opts.maxRetries ?? 3);
  const baseDelay = opts.baseDelayMs ?? 500;
  const maxDelay = Math.max(baseDelay, opts.maxDelayMs ?? 8000);
  const { signal } = opts;

  const fallback = slash(opts.fallback);
  const primary = opts.primary && slash(opts.primary) !== fallback ? slash(opts.primary) : null;
  let onFallback = !primary;
  const used = new Set<"primary" | "fallback">();

  const cache = await cachesApi.open(opts.cacheName);
  const key = (name: string) => `${fallback}${name}`;

  /** One request with retries. Throws AbortError at once; a non-retryable status at once. */
  async function withRetry<T>(attempt: (n: number) => Promise<T>): Promise<T> {
    for (let n = 0; ; n++) {
      try {
        return await attempt(n);
      } catch (err) {
        if (signal?.aborted) throw abortError();
        const retryable = !(err instanceof HttpError) || err.retryable;
        if (!retryable || n >= maxRetries) throw err;
        const after = err instanceof HttpError ? err.retryAfterMs : null;
        await sleep(backoffMs(n, baseDelay, maxDelay, after, jitter), signal);
      }
    }
  }

  async function get(url: string, init: RequestInit): Promise<Response> {
    const res = await fetchFn(url, { ...init, mode: "cors", credentials: "omit", signal });
    if (!res.ok)
      throw new HttpError(res.status, url, parseRetryAfter(res.headers.get("Retry-After")));
    return res;
  }

  // ---------- The manifest: cached, else primary, else fallback ----------
  let manifest: ModelManifest;
  const cachedManifest = await cache.match(key("manifest.json"));
  if (cachedManifest) {
    manifest = await cachedManifest.json();
  } else {
    const fetchManifest = (base: string) =>
      withRetry(async () => {
        const text = await (await get(`${base}manifest.json`, { cache: "no-cache" })).text();
        const m = JSON.parse(text) as ModelManifest;
        if (!Array.isArray(m?.files)) throw new Error(`invalid manifest from ${base}`);
        return { m, text };
      });
    let got: { m: ModelManifest; text: string };
    if (primary && !onFallback) {
      try {
        got = await fetchManifest(primary);
        used.add("primary");
      } catch (err) {
        if (signal?.aborted) throw abortError();
        console.warn("[Koel loader] primary manifest failed, using the fallback:", err);
        onFallback = true;
        got = await fetchManifest(fallback);
        used.add("fallback");
      }
    } else {
      got = await fetchManifest(fallback);
      used.add("fallback");
    }
    manifest = got.m;
    await cache.put(
      key("manifest.json"),
      new Response(got.text, { headers: { "content-type": "application/json" } }),
    );
  }

  // ---------- The parts: skip what is cached, fetch the rest a few at a time ----------
  const parts = manifest.files.flatMap((f) => f.parts);
  const total = manifest.files.reduce((a, f) => a + f.size, 0);
  let done = 0;
  const progress = () => opts.onProgress?.(done, total);
  const missing: ManifestPart[] = [];
  for (const p of parts) {
    if (await cache.match(key(p.name))) done += p.size;
    else missing.push(p);
  }
  progress();

  async function fetchPart(base: string, part: ManifestPart): Promise<Blob> {
    return withRetry(async () => {
      let got = 0;
      try {
        // no-store: the Cache API keeps the only copy; the HTTP cache would hold a second one.
        const res = await get(`${base}${part.name}`, { cache: "no-store" });
        if (!res.body) throw new Error(`${part.name}: empty response`);
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) break;
          chunks.push(value);
          got += value.length;
          done += value.length;
          progress();
        }
        if (got !== part.size)
          throw new Error(`${part.name}: got ${got} bytes, expected ${part.size}`);
        return new Blob(chunks as BlobPart[]);
      } catch (err) {
        // Take back what this attempt counted; the retry counts it again.
        done -= got;
        progress();
        throw err;
      }
    });
  }

  async function loadPart(part: ManifestPart): Promise<void> {
    let blob: Blob;
    if (primary && !onFallback) {
      try {
        blob = await fetchPart(primary, part);
        used.add("primary");
      } catch (err) {
        if (signal?.aborted) throw abortError();
        console.warn(`[Koel loader] ${part.name} failed on the primary, using the fallback:`, err);
        onFallback = true;
        blob = await fetchPart(fallback, part);
        used.add("fallback");
      }
    } else {
      blob = await fetchPart(fallback, part);
      used.add("fallback");
    }
    await cache.put(key(part.name), new Response(blob));
  }

  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
      while (next < missing.length) {
        if (signal?.aborted) throw abortError();
        await loadPart(missing[next++]);
      }
    }),
  );

  const source =
    used.size === 0
      ? "cache"
      : used.size === 2
        ? "primary+fallback"
        : used.has("primary")
          ? "primary"
          : "fallback";
  return { manifest, source };
}
