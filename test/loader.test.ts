import { expect, test } from "bun:test";
import { downloadModel, type ModelManifest, parseRetryAfter } from "../src/offscreen/loader";

const PRIMARY = "https://huggingface.co/koelony/model/resolve/abc123/";
const FALLBACK = "https://demo.koelony.com/models/yue-0.6b-int8/";

const MANIFEST: ModelManifest = {
  variant: "test",
  files: [
    {
      name: "a.onnx",
      size: 7,
      parts: [
        { name: "a.onnx.part0", size: 4 },
        { name: "a.onnx.part1", size: 3 },
      ],
    },
    { name: "config.json", size: 2, parts: [{ name: "config.json", size: 2 }] },
  ],
};
const BYTES: Record<string, string> = {
  "a.onnx.part0": "AAAA",
  "a.onnx.part1": "BBB",
  "config.json": "{}",
};

/** An in-memory Cache API. */
function memCaches(seed: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(seed));
  const cache = {
    match: async (k: RequestInfo | URL) => {
      const v = store.get(String(k));
      return v === undefined ? undefined : new Response(v);
    },
    put: async (k: RequestInfo | URL, r: Response) => {
      store.set(String(k), await r.text());
    },
  };
  return { store, api: { open: async () => cache as unknown as Cache } };
}

type Handler = (url: string, n: number) => Response | Promise<Response>;

/** A fetch that serves the model from a host unless `handlers` says otherwise; records calls. */
function fakeFetch(handlers: Record<string, Handler> = {}) {
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const n = counts.get(url) ?? 0;
    counts.set(url, n + 1);
    const special = Object.entries(handlers).find(([prefix]) => url.startsWith(prefix));
    if (special) return special[1](url, n);
    const name = url.split("/").pop() ?? "";
    if (name === "manifest.json") return new Response(JSON.stringify(MANIFEST));
    if (name in BYTES) return new Response(BYTES[name]);
    return new Response("missing", { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

const fast = { sleepFn: async () => {}, jitterFn: () => 0, baseDelayMs: 1, maxDelayMs: 10 };

test("primary OK: everything from the primary, cached under the fallback's URLs", async () => {
  const { fn, calls } = fakeFetch();
  const c = memCaches();
  const r = await downloadModel({
    primary: PRIMARY,
    fallback: FALLBACK,
    cacheName: "x",
    fetchFn: fn,
    cachesApi: c.api,
    ...fast,
  });
  expect(r.source).toBe("primary");
  expect(calls.every((u) => u.startsWith(PRIMARY))).toBe(true);
  expect([...c.store.keys()].sort()).toEqual(
    ["a.onnx.part0", "a.onnx.part1", "config.json", "manifest.json"]
      .map((n) => FALLBACK + n)
      .sort(),
  );
  expect(c.store.get(`${FALLBACK}a.onnx.part1`)).toBe("BBB");
});

test("primary manifest fails after its retries: the whole run uses the fallback", async () => {
  const { fn, calls } = fakeFetch({ [PRIMARY]: () => new Response("down", { status: 503 }) });
  const c = memCaches();
  const r = await downloadModel({
    primary: PRIMARY,
    fallback: FALLBACK,
    cacheName: "x",
    fetchFn: fn,
    cachesApi: c.api,
    maxRetries: 2,
    ...fast,
  });
  expect(r.source).toBe("fallback");
  expect(calls.filter((u) => u.startsWith(PRIMARY))).toHaveLength(3); // the manifest, 1 + 2 retries
  expect(calls.filter((u) => u.startsWith(FALLBACK))).toHaveLength(4); // manifest + 3 parts
});

test("a part fails on the primary: that part and the rest come from the fallback", async () => {
  const { fn, calls } = fakeFetch({
    [`${PRIMARY}a.onnx.part0`]: () => new Response("gone", { status: 404 }),
  });
  const c = memCaches();
  const r = await downloadModel({
    primary: PRIMARY,
    fallback: FALLBACK,
    cacheName: "x",
    fetchFn: fn,
    cachesApi: c.api,
    concurrency: 1,
    ...fast,
  });
  expect(r.source).toBe("primary+fallback");
  // 404 is not retried; after it nothing more is asked of the primary.
  expect(calls.filter((u) => u === `${PRIMARY}a.onnx.part0`)).toHaveLength(1);
  expect(
    calls.filter((u) => u.startsWith(`${PRIMARY}a.onnx.part1`) || u.startsWith(`${PRIMARY}config`)),
  ).toHaveLength(0);
  expect(c.store.get(`${FALLBACK}a.onnx.part0`)).toBe("AAAA");
});

test("429 with Retry-After waits as asked, then succeeds on the same host", async () => {
  const slept: number[] = [];
  const { fn } = fakeFetch({
    [`${PRIMARY}config.json`]: (_u, n) =>
      n === 0
        ? new Response("slow down", { status: 429, headers: { "Retry-After": "2" } })
        : new Response("{}"),
  });
  const c = memCaches();
  const r = await downloadModel({
    primary: PRIMARY,
    fallback: FALLBACK,
    cacheName: "x",
    fetchFn: fn,
    cachesApi: c.api,
    sleepFn: async (ms) => void slept.push(ms),
    jitterFn: () => 0,
    baseDelayMs: 500,
    maxDelayMs: 8000,
  });
  expect(r.source).toBe("primary");
  expect(slept).toEqual([2000]);
  expect(parseRetryAfter("1.5")).toBe(1500);
});

test("a model already in the cache is reused with no network at all", async () => {
  const seed: Record<string, string> = { [`${FALLBACK}manifest.json`]: JSON.stringify(MANIFEST) };
  for (const [n, b] of Object.entries(BYTES)) seed[FALLBACK + n] = b;
  const c = memCaches(seed);
  const { fn, calls } = fakeFetch();
  const seen: number[] = [];
  const r = await downloadModel({
    primary: PRIMARY,
    fallback: FALLBACK,
    cacheName: "x",
    fetchFn: fn,
    cachesApi: c.api,
    onProgress: (done, total) => seen.push(done / total),
    ...fast,
  });
  expect(r.source).toBe("cache");
  expect(calls).toHaveLength(0);
  expect(seen.at(-1)).toBe(1);
});

test("a cut-off body is retried, and its bytes are not counted twice", async () => {
  const seen: number[] = [];
  const { fn } = fakeFetch({
    [`${PRIMARY}a.onnx.part0`]: (_u, n) => new Response(n === 0 ? "AA" : "AAAA"),
  });
  const c = memCaches();
  await downloadModel({
    primary: PRIMARY,
    fallback: FALLBACK,
    cacheName: "x",
    fetchFn: fn,
    cachesApi: c.api,
    onProgress: (done) => seen.push(done),
    concurrency: 1,
    ...fast,
  });
  expect(Math.max(...seen)).toBe(9); // never more than the total
  expect(seen.at(-1)).toBe(9);
  expect(c.store.get(`${FALLBACK}a.onnx.part0`)).toBe("AAAA");
});

test("cancelling stops the run", async () => {
  const ctrl = new AbortController();
  const { fn } = fakeFetch({
    [`${PRIMARY}a.onnx.part0`]: () => {
      ctrl.abort();
      throw new DOMException("aborted", "AbortError");
    },
  });
  const c = memCaches();
  await expect(
    downloadModel({
      primary: PRIMARY,
      fallback: FALLBACK,
      cacheName: "x",
      fetchFn: fn,
      cachesApi: c.api,
      signal: ctrl.signal,
      concurrency: 1,
      ...fast,
    }),
  ).rejects.toThrow();
  expect(c.store.has(`${FALLBACK}a.onnx.part0`)).toBe(false);
});
