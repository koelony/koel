/**
 * The ASR worker: Qwen3-ASR-0.6B-Cantonese-HK (int8 ONNX) on onnxruntime-web with WebGPU.
 * Encoder, then decoder_init (prefill) and decoder_step (greedy, KV cache kept on the GPU), in
 * chunks of up to 30 s. The model files come from the Cache API (src/offscreen/download.ts).
 *
 * Ported from web/asr-worker.js in github.com/koelony/qwen3-asr-cantonese-hk (Apache-2.0), with
 * the inference unchanged. Differences: WebGPU only (no WASM fallback), files from Koel's cache.
 */
import * as ort from "onnxruntime-web/webgpu";
import { createQueue } from "../../shared/queue";
import { fetchManifest, type ModelManifest, readFile } from "../download";
import {
  type AddedToken,
  decodeTokens as decode,
  fixRepetitions,
  logMel,
  NMEL,
  normalizePeak,
  SR,
  splitChunks,
} from "./lib";

export type WorkerRequest =
  | { id: number; type: "load" }
  | { id: number; type: "transcribe"; wav: Float32Array };
export type WorkerResponse =
  | { id: number; type: "loaded"; seconds: number }
  | { id: number; type: "result"; text: string; seconds: number }
  | { id: number; type: "error"; code: "no-webgpu" | "failed"; message: string };

const MAX_NEW_TOKENS = 512;
const HIDDEN = 1024;
const EOS = new Set([151643, 151645]);
const UTF8 = new TextDecoder("utf-8", { fatal: false });

type WebPackage = {
  prompt_prefix_ids: number[];
  prompt_suffix_ids: number[];
  audio_pad_id: number;
};
type Model = {
  encoder: ort.InferenceSession;
  init: ort.InferenceSession;
  step: ort.InferenceSession;
  wp: WebPackage;
  emb: Uint16Array;
  melFb: Float32Array;
  vocabInv: string[];
  added: Map<number, AddedToken>;
};

let model: Promise<Model> | null = null;

function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? Number.NaN : s ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  return (s ? -1 : 1) * 2 ** (e - 15) * (1 + f / 1024);
}
const F16 = new Float32Array(65536).map((_, i) => f16ToF32(i));

function embedRows(emb: Uint16Array, ids: number[]): Float32Array {
  const out = new Float32Array(ids.length * HIDDEN);
  for (let r = 0; r < ids.length; r++) {
    const b = ids[r] * HIDDEN;
    const o = r * HIDDEN;
    for (let j = 0; j < HIDDEN; j++) out[o + j] = F16[emb[b + j]];
  }
  return out;
}

function argmax(a: ArrayLike<number>): number {
  let bi = 0;
  let bv = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < a.length; i++)
    if (a[i] > bv) {
      bv = a[i];
      bi = i;
    }
  return bi;
}

class NoWebGpu extends Error {}

async function load(): Promise<Model> {
  const gpu = (self.navigator as Navigator & { gpu?: GPU }).gpu;
  const adapter = gpu ? await gpu.requestAdapter().catch(() => null) : null;
  if (!adapter) throw new NoWebGpu("WebGPU is not available");

  const man: ModelManifest = await fetchManifest();
  const file = (name: string) => readFile(man, name);
  const json = async <T>(name: string): Promise<T> => JSON.parse(UTF8.decode(await file(name)));

  const cfg = await json<{ web_package: WebPackage }>("config.json");
  const vocab = await json<Record<string, number>>("vocab.json");
  const vocabInv: string[] = [];
  for (const [k, v] of Object.entries(vocab)) vocabInv[v] = k;
  const tc = await json<{ added_tokens_decoder?: Record<string, AddedToken> }>(
    "tokenizer_config.json",
  );
  const added = new Map(
    Object.entries(tc.added_tokens_decoder ?? {}).map(([k, v]) => [Number(k), v] as const),
  );
  const emb = new Uint16Array((await file("embed_tokens.bin")).buffer);
  const melFb = new Float32Array((await file("mel_filters.bin")).buffer);

  // The runtime's WebAssembly is bundled by Vite next to this worker, inside the extension.
  ort.env.wasm.numThreads = 1;
  const base: ort.InferenceSession.SessionOptions = {
    executionProviders: ["webgpu"],
    graphOptimizationLevel: "all",
    // Chrome lists ORT's routine CPU placement warnings as extension errors.
    logSeverityLevel: 3, // Error and fatal session logs.
  };
  const decoder: ort.InferenceSession.SessionOptions = {
    ...base,
    externalData: [{ path: "decoder_weights.data", data: await file("decoder_weights.data") }],
    preferredOutputLocation: { present_keys: "gpu-buffer", present_values: "gpu-buffer" },
  };
  const sessions: ort.InferenceSession[] = [];
  try {
    const encoder = await ort.InferenceSession.create(await file("encoder.onnx"), base);
    sessions.push(encoder);
    const init = await ort.InferenceSession.create(await file("decoder_init.onnx"), decoder);
    sessions.push(init);
    const step = await ort.InferenceSession.create(await file("decoder_step.onnx"), decoder);
    return { encoder, init, step, wp: cfg.web_package, emb, melFb, vocabInv, added };
  } catch (error) {
    // ONNX retains sessions until release(), even if initialization of the next session fails.
    await Promise.allSettled(sessions.map((session) => session.release()));
    throw error;
  }
}

async function transcribeChunk(m: Model, wav: Float32Array): Promise<number[]> {
  const { mel, T } = logMel(wav, m.melFb);
  const enc = await m.encoder.run({ mel: new ort.Tensor("float32", mel, [1, NMEL, T]) });
  const af = enc.audio_features;
  let r: ort.InferenceSession.OnnxValueMapType;
  let idsLen: number;
  try {
    const A = af.dims[1];
    const ids = [
      ...m.wp.prompt_prefix_ids,
      ...new Array<number>(A).fill(m.wp.audio_pad_id),
      ...m.wp.prompt_suffix_ids,
    ];
    idsLen = ids.length;
    const pos = BigInt64Array.from(ids.map((_, i) => BigInt(i)));
    r = await m.init.run({
      inputs_embeds: new ort.Tensor("float32", embedRows(m.emb, ids), [1, ids.length, HIDDEN]),
      position_ids: new ort.Tensor("int64", pos, [1, ids.length]),
      audio_features: af,
      audio_offset: new ort.Tensor(
        "int64",
        BigInt64Array.from([BigInt(m.wp.prompt_prefix_ids.length)]),
        [1],
      ),
    });
  } finally {
    af.dispose();
  }
  let pk = r.present_keys;
  let pv = r.present_values;
  try {
    let next = argmax(r.logits.data as Float32Array);
    r.logits.dispose();
    let p = idsLen;
    const out: number[] = [];
    while (!EOS.has(next) && out.length < MAX_NEW_TOKENS) {
      out.push(next);
      const rr = await m.step.run({
        input_embeds: new ort.Tensor("float32", embedRows(m.emb, [next]), [1, 1, HIDDEN]),
        position_ids: new ort.Tensor("int64", BigInt64Array.from([BigInt(p)]), [1, 1]),
        past_keys: pk,
        past_values: pv,
      });
      pk.dispose();
      pv.dispose();
      pk = rr.present_keys;
      pv = rr.present_values;
      next = argmax(rr.logits.data as Float32Array);
      rr.logits.dispose();
      p++;
    }
    return out;
  } finally {
    pk.dispose();
    pv.dispose();
  }
}

async function ensureModel(): Promise<Model> {
  model ??= load().catch((err) => {
    model = null;
    throw err;
  });
  return model;
}

async function transcribe(wav: Float32Array): Promise<string> {
  const m = await ensureModel();
  const texts: string[] = [];
  for (const chunk of splitChunks(normalizePeak(wav))) {
    const tokens = await transcribeChunk(m, chunk);
    texts.push(fixRepetitions(decode(tokens, m.vocabInv, m.added).trim()));
  }
  return texts.join("");
}

const post = (msg: WorkerResponse) => self.postMessage(msg);
const enqueue = createQueue();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  void enqueue(async () => {
    const t0 = performance.now();
    try {
      if (req.type === "load") {
        await ensureModel();
        post({ id: req.id, type: "loaded", seconds: (performance.now() - t0) / 1000 });
      } else {
        const text = await transcribe(req.wav);
        post({ id: req.id, type: "result", text, seconds: req.wav.length / SR });
      }
    } catch (err) {
      post({
        id: req.id,
        type: "error",
        code: err instanceof NoWebGpu ? "no-webgpu" : "failed",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
};
