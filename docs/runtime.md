# Running Qwen3-ASR-0.6B-Cantonese-HK in the browser

Research notes for Koel's speech runtime, as of 2026-11-24. Koel uses the 0.6B model,
[koelony/Qwen3-ASR-0.6B-Cantonese-HK](https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK),
a fine-tune of Qwen/Qwen3-ASR-0.6B (`Qwen3ASRForConditionalGeneration`).

## Decision

**onnxruntime-web on WebGPU, with Koelony's own int8 ONNX web package.** It is the package that
the public demo at [demo.koelony.com](https://demo.koelony.com) runs. The inference code is a typed
port of the demo's Apache-2.0 worker, from `web/` in
[koelony/qwen3-asr-cantonese-hk](https://github.com/koelony/qwen3-asr-cantonese-hk). Koel adds no
export step and no new model, and the output matches the demo's.

- `src/offscreen/asr/worker.ts` runs the encoder, then `decoder_init` (prefill), then
  `decoder_step` (greedy decoding with the KV cache kept on the GPU), in chunks of up to 30 s.
- `src/offscreen/asr/lib.ts` holds the helpers, with the arithmetic unchanged from the demo:
  - log-mel, which there matches the Python reference to about 2e-5;
  - byte-level BPE decoding;
  - the repetition fix;
  - chunking.
- `src/offscreen/asr/engine.ts` is the interface the rest of Koel uses. `StubEngine` fails with a
  plain message; it never returns made-up text.

### Measured in Koel

On 2026-11-24, `bun run e2e` loaded the build into Playwright's Chromium (Chrome for Testing,
headless) on an Apple M1 Pro:

- **Download:** about 50 s for the full 1.17 GB from the demo's host, one part at a time. Since the
  move to Hugging Face (below): 33 s from Hugging Face, three parts at a time, and 71 s through the
  fallback when Hugging Face is unreachable. The profile then holds 1.22 GB on disk.
- **Accuracy:** FLEURS yue_hant_hk test clip 00 (21.1 s) came out identical to the PyTorch
  reference text.
- **Speed:** 8.0 to 9.3 s from request to text. That includes the first load of the model into
  WebGPU.

This is one clip on one machine. It is a smoke test, not a benchmark.

Koel needs WebGPU and has no WASM fallback (the demo has one). On the CPU, a 0.6B decoder is too
slow for a chat message. If more users lack WebGPU than expected, the WASM path is a small change.

## The questions

### Is there an ONNX export of Qwen3-ASR-0.6B?

Not from Qwen, and nothing under `onnx-community`. There are three kinds of export:

- **Koelony's own int8 web package of the Cantonese fine-tune.** Koel uses this one. It comes in
  parts of 24 MiB or less, listed in `manifest.json` (variant `int8-web-20261114`). It is on
  Hugging Face as
  [koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX](https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX),
  byte for byte the copy the demo serves. See "Where Koel downloads it from" below.
- **Community exports of the base model,** packaged for onnxruntime-web on WebGPU:
  - [jiangzhuo9357/Qwen3-ASR-0.6B-ONNX](https://huggingface.co/jiangzhuo9357/Qwen3-ASR-0.6B-ONNX)
    comes in q4 and q4f16 and is built for a Chrome extension. It reports RTF 0.08 to 0.10 on an
    RTX 4070 and an Apple M4.
  - [uddompang/qwen3-asr-0.6b-onnx](https://huggingface.co/uddompang/qwen3-asr-0.6b-onnx) is int8.
  - [ysdede/qwen3-asr-0.6b-onnx](https://huggingface.co/ysdede/qwen3-asr-0.6b-onnx) is fp32/fp16
    and experimental.
- **Other base-model exports:** andrewleech (fp32, int4), rhasspy (int4), sherpa-onnx (int8).

All of these use the same split: an encoder (`mel [1,128,T]` to `audio_features [1,A,1024]`), a
prefill graph and a step graph that share one weights file, and the token embeddings looked up in
JavaScript. The base-model exports would need re-exporting from our checkpoint. The exporter is
[andrewleech/qwen3-asr-onnx](https://github.com/andrewleech/qwen3-asr-onnx), Apache-2.0.

### Can transformers.js or onnxruntime-web run it?

- **transformers.js: no.** Neither 4.3.2 nor 4.4.0-next.0 has `qwen3_asr` (or the Qwen2.5-Omni or
  Qwen3-Omni audio encoders). There is no open issue or PR for it.
- **onnxruntime-web 1.31 on WebGPU: yes**, with a custom export like the ones above. Optimum does
  not export this architecture. The demo runs our int8 package this way, and so does Koel. Audio
  input is Whisper-style log-mel: 16 kHz, n_fft 400, hop 160, 128 bins, 30 s chunks. The encoder
  gives about 13 audio tokens per second.

### Are there WebGPU llama.cpp / GGUF options?

- **llama.cpp** supports Qwen3-ASR audio natively through mtmd
  ([PR #19441](https://github.com/ggml-org/llama.cpp/pull/19441)).
- **[wllama](https://github.com/ngxson/wllama) 4.0.0** (2026-11-22) runs llama.cpp in the browser
  on the WebGPU backend. It has had `createTranscription()` since 3.13. A user has run the 1.7B base
  model in it ([issue #294](https://github.com/ngxson/wllama/issues/294)). Not verified by us:
  - our Cantonese GGUF in wllama;
  - whether the audio encoder runs on WebGPU or on the CPU;
  - its speed.
- **web-llm (MLC): no audio support.**

The GGUF route is worth a spike because the files are smaller (below). It has no measured numbers
yet, so it is not the first choice.

### Model size per option

| Option | Files | Download |
|---|---|---|
| **Koelony int8 web package (Koel uses this)** | encoder.onnx 216 MB, decoder_weights.data 633 MB, embed_tokens.bin (fp16) 311 MB, graphs, tokenizer and mel filters 3 MB | **1.17 GB** |
| Koelony BF16 safetensors (not for the browser) | model.safetensors 1.56 GB | 1.58 GB |
| Koelony GGUF Q4_K_M + mmproj | 397 + 214 MB | 611 MB |
| Koelony GGUF Q6_K + mmproj | 495 + 214 MB | 710 MB |
| Koelony GGUF Q8_0 + mmproj | 639 + 214 MB | 854 MB |
| Base-model ONNX q4f16 (jiangzhuo layout) | 376 + 345 + 156 MB | about 0.88 GB |
| Base-model ONNX int8 (uddompang) | 233 + 691 + 156 MB | about 1.08 GB |

## Where Koel downloads it from

`src/offscreen/loader.ts`, set up in `src/shared/model.ts`:

- **Primary:** the Hugging Face repo pinned to a commit,
  `https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX/resolve/a5373cd…/`. The resolve
  URLs redirect (302/307) to Hugging Face's CDN on `*.hf.co`.
- **Fallback:** the demo's copy, `https://demo.koelony.com/models/yue-0.6b-int8/`. If the primary
  fails after its retries (the manifest or any part), the rest of the run uses the fallback.
- **Retries:** three parts download at a time. Each request is retried with exponential backoff on
  408, 429 (honouring `Retry-After`) and 5xx, on network errors and on a cut-off body.
- **Cache keys:** the Cache API bucket (`koel-model-yue-0.6b-int8`) and keys (the fallback's URLs)
  are the same as before the move, so a model downloaded earlier is reused without a byte of
  network.
- **Permissions:** Hugging Face and its CDN answer with CORS headers for the extension's origin, so
  they need no host permission. Only the fallback, which sends none, has one
  (`https://demo.koelony.com/*`). Checked by downloading from an empty profile with no Hugging Face
  permission.
- **Tests:** `test/loader.test.ts` covers the primary, both fallbacks, 429 and the cached model.
  `bun run e2e` downloads from Hugging Face; `bun run e2e -- --block-hf` makes Hugging Face
  unreachable and must fall back.

## Open points

1. **A smaller download.** About 0.6 to 0.9 GB:
   - store the embeddings as int8 instead of fp16, which saves about 155 MB;
   - quantise the decoder to q4f16 (MatMulNBits, block 32), which saves about 290 MB.

   4-bit has only been checked on Mandarin, Japanese and English. Measure CER on the Cantonese test
   sets before switching.
2. **wllama spike.** Run the GGUF Q4_K_M with mmproj in an extension page. Measure speed and CER
   against the int8 ONNX.
3. **WhatsApp's markup.** The widget works on real WhatsApp Web (Sennett, 2026-11-24). Its
   selectors and layout rules are tested on a copy of a real voice message
   (`test/fixtures/whatsapp-voice-message.html`); when WhatsApp changes its markup, refresh that
   fixture.

Sources: the Hugging Face model pages and API listings linked above, the onnxruntime-web,
transformers.js, llama.cpp and wllama repositories, and Koelony's demo `manifest.json`.
