import { expect, test } from "bun:test";
import {
  CANCEL_CAPTURE,
  CAPTURE_AUDIO,
  type CaptureResult,
  FROM_MAIN,
} from "../src/content/bridge";
import { createAudioCapturer } from "../src/content/capture";

function fixture(timeoutMs = 50) {
  const window = new EventTarget();
  const button = Object.assign(new EventTarget(), { isConnected: true }) as unknown as HTMLElement;
  const capture = createAudioCapturer(window, timeoutMs);
  const controller = new AbortController();
  const requested: number[] = [];
  const cancelled: number[] = [];

  button.addEventListener(CAPTURE_AUDIO, (event) => requested.push((event as CustomEvent).detail));
  window.addEventListener(CANCEL_CAPTURE, (event) => cancelled.push((event as CustomEvent).detail));

  const reply = (id: number) => {
    const event = new Event("message");
    const result: CaptureResult = {
      source: FROM_MAIN,
      id,
      type: "audio",
      data: new ArrayBuffer(1),
      mime: "audio/ogg",
    };
    window.dispatchEvent(Object.assign(event, { source: window, data: result }));
  };
  return {
    button,
    controller,
    requested,
    cancelled,
    reply,
    start: () => capture(button, controller.signal),
  };
}

test("requests capture on the chosen button and ignores the previous request's result", async () => {
  const f = fixture();
  const first = f.start();
  expect(f.requested).toEqual([1]);
  f.reply(1);
  expect(await first).toMatchObject({ id: 1, type: "audio" });
  const second = f.start();
  f.reply(1);
  f.reply(2);
  expect(await second).toMatchObject({ id: 2, type: "audio" });
});

test("disabling cancels an armed capture and skips later requests", async () => {
  const f = fixture();
  const result = f.start();
  f.controller.abort();
  expect(await result).toMatchObject({ type: "no-audio", reason: "cancelled" });
  expect(f.cancelled).toEqual([1]);
  expect(await f.start()).toMatchObject({ type: "no-audio", reason: "cancelled" });
  expect(f.requested).toEqual([1]);
});

test("a detached target stays unarmed and a timed-out request disarms the helper", async () => {
  const f = fixture(5);
  const result = f.start();
  expect(await result).toMatchObject({ type: "no-audio", reason: "timeout" });
  expect(f.cancelled).toEqual([1]);
  Object.defineProperty(f.button, "isConnected", { value: false });
  expect(await f.start()).toMatchObject({ type: "no-audio", reason: "detached" });
  expect(f.requested).toEqual([1]);
});
