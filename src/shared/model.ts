/**
 * The speech model Koel runs, and the state of its download.
 *
 * The files are Koelony's int8 ONNX web package of Qwen3-ASR-0.6B-Cantonese-HK, the one the public
 * demo at demo.koelony.com runs, on Hugging Face as koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX: an
 * encoder, a decoder split into prefill and step graphs that share one weights file, an fp16
 * embedding table, mel filters and the tokenizer, cut into parts of at most 24 MiB. `manifest.json`
 * lists them. Downloaded from Hugging Face (pinned to a commit), with the demo as the fallback
 * (src/offscreen/loader.ts). See docs/runtime.md.
 */

export const MODEL = {
  id: "yue-0.6b-int8",
  repo: "koelony/Qwen3-ASR-0.6B-Cantonese-HK",
  card: "https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK",
  /** Where the package is downloaded from: the Hugging Face repo at a fixed commit. */
  primary:
    "https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX/resolve/a5373cd45baaabbfbf8bd46fc3de9d53ab8c89be/",
  /**
   * The same files on the demo's host: the fallback, and the base of every Cache API key (models
   * downloaded before the move to Hugging Face stay valid). Needs a host permission, as it sends no
   * CORS headers; Hugging Face does.
   */
  fallback: "https://demo.koelony.com/models/yue-0.6b-int8/",
  /** The total of manifest.json, shown before the download starts. */
  bytes: 1_165_015_959,
  /** Cache API bucket; a new variant gets a new name, so an old cache is never mixed in. */
  cache: "koel-model-yue-0.6b-int8",
} as const;

export type ModelState =
  | { status: "absent" }
  | { status: "downloading"; done: number; total: number }
  | {
      status: "ready";
      total: number;
      /** Where the last download came from (for debugging): cache, primary, fallback or both. */
      source?: string;
    }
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
