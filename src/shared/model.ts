/**
 * The speech model Koel runs, and the state of its download.
 *
 * The files are Koelony's int8 ONNX web package of Qwen3-ASR-0.6B-Cantonese-HK (the one the public
 * demo at demo.koelony.com runs): an encoder, a decoder split into prefill and step graphs that
 * share one weights file, an fp16 embedding table, mel filters and the tokenizer, cut into parts of
 * at most 24 MiB. `manifest.json` lists them. See docs/runtime.md.
 */

export const MODEL = {
  id: "yue-0.6b-int8",
  repo: "koelony/Qwen3-ASR-0.6B-Cantonese-HK",
  card: "https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK",
  /** Where the parts are served; needs a host permission (manifest.json). */
  base: "https://demo.koelony.com/models/yue-0.6b-int8/",
  /** The total of manifest.json, shown before the download starts. */
  bytes: 1_165_015_959,
  /** Cache API bucket; a new variant gets a new name, so an old cache is never mixed in. */
  cache: "koel-model-yue-0.6b-int8",
} as const;

export type ModelState =
  | { status: "absent" }
  | { status: "downloading"; done: number; total: number }
  | { status: "ready"; total: number }
  | { status: "error"; message: string; done?: number; total?: number };

export const ABSENT: ModelState = { status: "absent" };

/** chrome.storage.local key that holds the ModelState. */
export const MODEL_STATE_KEY = "model";

/** 1165015959 → "1.17 GB" (decimal units, like Chrome's download shelf). */
export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} kB`;
  return `${n} B`;
}

export function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0;
}
