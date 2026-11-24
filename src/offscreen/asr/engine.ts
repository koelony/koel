/**
 * The one interface the rest of Koel uses to turn audio into text. `OrtWorkerEngine` runs the model
 * in a worker (worker.ts); `StubEngine` stands in for tests and for runtimes we have not wired.
 * A stub never pretends: it fails with a clear message instead of returning made-up text.
 */
import type { WorkerRequest, WorkerResponse } from "./worker";

export type TranscribeOk = { text: string; seconds: number; backend: string };

export class EngineError extends Error {
  constructor(
    readonly code: "no-model" | "no-webgpu" | "failed",
    message: string,
  ) {
    super(message);
  }
}

export interface AsrEngine {
  readonly backend: string;
  /** 16 kHz mono samples in [-1, 1]. Rejects with EngineError. */
  transcribe(wav: Float32Array): Promise<TranscribeOk>;
  dispose(): void;
}

export class OrtWorkerEngine implements AsrEngine {
  readonly backend = "onnxruntime-web/webgpu";
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (r: WorkerResponse) => void>();

  private get w(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        this.pending.get(e.data.id)?.(e.data);
        this.pending.delete(e.data.id);
      };
      this.worker.onerror = (e) => {
        for (const [id, done] of this.pending)
          done({ id, type: "error", code: "failed", message: e.message || "worker error" });
        this.pending.clear();
        this.dispose();
      };
    }
    return this.worker;
  }

  private call(req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    return new Promise((resolve) => {
      this.pending.set(req.id, resolve);
      this.w.postMessage(req, transfer);
    });
  }

  async transcribe(wav: Float32Array): Promise<TranscribeOk> {
    const r = await this.call({ id: ++this.seq, type: "transcribe", wav }, [wav.buffer]);
    if (r.type === "error") throw new EngineError(r.code, r.message);
    if (r.type !== "result") throw new EngineError("failed", `unexpected ${r.type}`);
    return { text: r.text, seconds: r.seconds, backend: this.backend };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

/** For tests and unwired runtimes: always fails, plainly. */
export class StubEngine implements AsrEngine {
  readonly backend = "stub";
  async transcribe(): Promise<TranscribeOk> {
    throw new EngineError("failed", "No speech runtime is wired up in this build.");
  }
  dispose(): void {}
}
