import { expect, test } from "bun:test";
import { EngineError, OrtWorkerEngine } from "../src/offscreen/asr/engine";
import type { WorkerRequest, WorkerResponse } from "../src/offscreen/asr/worker";

/**
 * Stand-in for onnxruntime-web's worker: fails with "Session already started" if a second
 * transcribe request arrives before the first finishes, just like WebGPU InferenceSession.run().
 */
class StrictSerialWorker {
  onmessage: ((e: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  seen: number[] = [];
  active = 0;
  maxConcurrent = 0;
  private releases: Array<() => void> = [];

  constructor(private readonly failIds = new Set<number>()) {}

  postMessage(req: WorkerRequest): void {
    if (this.terminated || req.type !== "transcribe") return;
    this.seen.push(req.id);
    this.active++;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.active);

    if (this.active > 1) {
      this.active--;
      queueMicrotask(() => {
        this.onmessage?.({
          data: {
            id: req.id,
            type: "error",
            code: "failed",
            message: "Session already started",
          },
        } as MessageEvent<WorkerResponse>);
      });
      return;
    }

    this.releases.push(() => {
      this.active--;
      if (this.terminated) return;
      if (this.failIds.has(req.id)) {
        this.onmessage?.({
          data: { id: req.id, type: "error", code: "failed", message: "boom" },
        } as MessageEvent<WorkerResponse>);
      } else {
        this.onmessage?.({
          data: {
            id: req.id,
            type: "result",
            text: `clip-${req.id}`,
            seconds: req.wav.length / 16000,
          },
        } as MessageEvent<WorkerResponse>);
      }
    });
  }

  releaseNext(): void {
    const fn = this.releases.shift();
    if (!fn) throw new Error("nothing waiting to release");
    fn();
  }

  terminate(): void {
    this.terminated = true;
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

test("concurrent transcribe calls run one at a time in FIFO order", async () => {
  const fake = new StrictSerialWorker();
  const engine = new OrtWorkerEngine(() => fake as unknown as Worker);

  const p1 = engine.transcribe(new Float32Array(1600));
  const p2 = engine.transcribe(new Float32Array(3200));
  const p3 = engine.transcribe(new Float32Array(4800));

  await flush();
  expect(fake.maxConcurrent).toBe(1);
  expect(fake.seen).toEqual([1]);

  fake.releaseNext();
  expect((await p1).text).toBe("clip-1");
  await flush();
  expect(fake.maxConcurrent).toBe(1);
  expect(fake.seen).toEqual([1, 2]);

  fake.releaseNext();
  expect((await p2).text).toBe("clip-2");
  await flush();
  expect(fake.maxConcurrent).toBe(1);
  expect(fake.seen).toEqual([1, 2, 3]);

  fake.releaseNext();
  expect((await p3).text).toBe("clip-3");
});

test("a failure in one queued transcription does not block the next", async () => {
  const fake = new StrictSerialWorker(new Set([1]));
  const engine = new OrtWorkerEngine(() => fake as unknown as Worker);

  const p1 = engine.transcribe(new Float32Array(1600));
  const p2 = engine.transcribe(new Float32Array(1600));

  await flush();
  fake.releaseNext();
  await expect(p1).rejects.toThrow(EngineError);

  await flush();
  expect(fake.seen).toEqual([1, 2]);
  fake.releaseNext();
  expect((await p2).text).toBe("clip-2");
});

test("dispose settles both in-flight and queued requests instead of hanging", async () => {
  const fake = new StrictSerialWorker();
  const engine = new OrtWorkerEngine(() => fake as unknown as Worker);

  const p1 = engine.transcribe(new Float32Array(1600));
  const p2 = engine.transcribe(new Float32Array(1600));
  await flush();

  engine.dispose();
  expect(fake.terminated).toBe(true);
  await expect(p1).rejects.toThrow(EngineError);
  await expect(p2).rejects.toThrow(EngineError);
  expect(fake.seen).toEqual([1]);
});
