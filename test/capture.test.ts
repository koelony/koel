import { expect, test } from "bun:test";
import { type CaptureRequest, type CaptureResult, FROM_MAIN, TO_MAIN } from "../src/content/bridge";
import { type CaptureTarget, createAudioCapturer } from "../src/content/capture";

class FakeWindow implements CaptureTarget {
  private listeners = new Set<(e: MessageEvent<CaptureResult>) => void>();
  activeCaptureId: number | null = null;
  overwrites = 0;
  receivedIds: number[] = [];
  requests: CaptureRequest[] = [];

  addEventListener(_type: string, fn: EventListenerOrEventListenerObject): void {
    this.listeners.add(fn as (e: MessageEvent<CaptureResult>) => void);
  }

  removeEventListener(_type: string, fn: EventListenerOrEventListenerObject): void {
    this.listeners.delete(fn as (e: MessageEvent<CaptureResult>) => void);
  }

  postMessage(data: CaptureRequest): void {
    if (data?.source !== TO_MAIN || data.type !== "capture") return;
    if (this.activeCaptureId !== null) this.overwrites++;
    this.activeCaptureId = data.id;
    this.receivedIds.push(data.id);
    this.requests.push(data);
  }

  emitAudio(label: string): void {
    const id = this.activeCaptureId;
    if (id === null) throw new Error("no active capture");
    this.activeCaptureId = null;
    const data = new TextEncoder().encode(label).buffer;
    const event = {
      source: this,
      data: { source: FROM_MAIN, type: "audio", id, mime: "audio/ogg", data },
    } as unknown as MessageEvent<CaptureResult>;
    for (const fn of [...this.listeners]) fn(event);
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

test("concurrent captures take turns so the single main-world slot is never overwritten", async () => {
  const win = new FakeWindow();
  const captureAudio = createAudioCapturer(win, "https://web.whatsapp.com", 500);
  const pressed: string[] = [];

  const p1 = captureAudio(() => {
    pressed.push("msg-1");
    setTimeout(() => win.emitAudio("audio-1"), 10);
  });
  const p2 = captureAudio(() => {
    pressed.push("msg-2");
    setTimeout(() => win.emitAudio("audio-2"), 10);
  });
  const p3 = captureAudio(() => {
    pressed.push("msg-3");
    setTimeout(() => win.emitAudio("audio-3"), 10);
  });

  await flush();
  // Only the first play button has been clicked while capture 1 is in flight.
  expect(pressed).toEqual(["msg-1"]);
  expect(win.overwrites).toBe(0);

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  expect(win.overwrites).toBe(0);
  expect(pressed).toEqual(["msg-1", "msg-2", "msg-3"]);
  expect(win.receivedIds).toEqual([1, 2, 3]);

  const decode = (r: CaptureResult) =>
    r.type === "audio" ? new TextDecoder().decode(r.data) : `err:${r.reason}`;
  expect([decode(r1), decode(r2), decode(r3)]).toEqual(["audio-1", "audio-2", "audio-3"]);
});

test("a timed-out or throwing capture does not stall the rest of the queue", async () => {
  const win = new FakeWindow();
  const captureAudio = createAudioCapturer(win, "https://web.whatsapp.com", 25);

  const p1 = captureAudio(() => {
    // Simulate a click that never triggers play().
  });
  const p2 = captureAudio(() => {
    throw new Error("button detached");
  });
  const p3 = captureAudio(() => {
    queueMicrotask(() => win.emitAudio("audio-3"));
  });

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  expect(r1.type).toBe("no-audio");
  expect(r2.type).toBe("no-audio");
  expect(r3.type).toBe("audio");
  if (r3.type === "audio") expect(new TextDecoder().decode(r3.data)).toBe("audio-3");
});

test("switching chats while queued skips detached items without arming main world", async () => {
  const win = new FakeWindow();
  const captureAudio = createAudioCapturer(win, "https://web.whatsapp.com", 500);
  let msg2Connected = true;
  let pressed2 = false;

  const p1 = captureAudio(() => {
    // User switches chats before msg 2 reaches the head of the queue.
    msg2Connected = false;
    setTimeout(() => win.emitAudio("chat-a-1"), 10);
  });
  const p2 = captureAudio(
    () => {
      pressed2 = true;
    },
    { ready: () => msg2Connected },
  );
  const p3 = captureAudio(() => {
    setTimeout(() => win.emitAudio("chat-b-1"), 5);
  });

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  expect(pressed2).toBe(false);
  expect(r1.type).toBe("audio");
  expect(r2).toMatchObject({ type: "no-audio", reason: "detached" });
  expect(r3.type).toBe("audio");
  // Main world was only armed for msg 1 and msg 3, never for detached msg 2.
  expect(win.receivedIds).toEqual([1, 3]);
});

test("preferPlaying forwards the non-interrupting flag to main world", async () => {
  const win = new FakeWindow();
  const captureAudio = createAudioCapturer(win, "https://web.whatsapp.com", 500);

  const p = captureAudio(
    () => {
      queueMicrotask(() => win.emitAudio("live-audio"));
    },
    { preferPlaying: true },
  );
  const res = await p;
  expect(res.type).toBe("audio");
  expect(win.requests[0]?.preferPlaying).toBe(true);
});
