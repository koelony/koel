import { expect, test } from "bun:test";
import { formatBytes, MODEL, percent } from "../src/shared/model";

test("sizes read like the download shelf", () => {
  expect(formatBytes(MODEL.bytes)).toBe("1.17 GB");
  expect(formatBytes(489_306_702)).toBe("489 MB");
});

test("percent never passes 100", () => {
  expect(percent(42, 100)).toBe(42);
  expect(percent(200, 100)).toBe(100);
  expect(percent(1, 0)).toBe(0);
});

test("a model cached before the move to Hugging Face is reused: same bucket, same keys, no download", async () => {
  const { downloadModel } = await import("../src/offscreen/loader");
  // Exactly what earlier versions stored: bucket koel-model-yue-0.6b-int8, keys on the demo's URLs.
  const OLD_BASE = "https://demo.koelony.com/models/yue-0.6b-int8/";
  expect(MODEL.cache).toBe("koel-model-yue-0.6b-int8");
  expect(MODEL.fallback).toBe(OLD_BASE);
  const manifest = {
    files: [{ name: "config.json", size: 2, parts: [{ name: "config.json", size: 2 }] }],
  };
  const store = new Map<string, string>([
    [`${OLD_BASE}manifest.json`, JSON.stringify(manifest)],
    [`${OLD_BASE}config.json`, "{}"],
  ]);
  const opened: string[] = [];
  const cachesApi = {
    open: async (name: string) => {
      opened.push(name);
      return {
        match: async (k: RequestInfo | URL) =>
          store.has(String(k)) ? new Response(store.get(String(k))) : undefined,
        put: async () => {},
      } as unknown as Cache;
    },
  };
  let requests = 0;
  const r = await downloadModel({
    primary: MODEL.primary,
    fallback: MODEL.fallback,
    cacheName: MODEL.cache,
    cachesApi,
    fetchFn: (async () => {
      requests++;
      return new Response("", { status: 500 });
    }) as unknown as typeof fetch,
  });
  expect(opened).toEqual(["koel-model-yue-0.6b-int8"]);
  expect(requests).toBe(0);
  expect(r.source).toBe("cache");
});
