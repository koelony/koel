import { afterEach, beforeEach, expect, test } from "bun:test";
import { forgetCloud, transcribeInCloud } from "../src/offscreen/cloud";
import {
  type Asked,
  base64,
  fakes,
  install,
  json,
  partIn,
  RESET,
  settle,
  speech,
  TOKEN,
  until,
} from "./cloud-fakes";

let fake: ReturnType<typeof fakes>;
let uninstall: () => void;
/** The seconds each wait asked for. A wait is over at once, unless `patient` is true. */
let waits: number[];
let patient: boolean;
/** What drops the text of finished messages, ten minutes later. */
let tenMinutesLater: (() => void)[];
const realTimeout = globalThis.setTimeout;

beforeEach(() => {
  fake = fakes();
  uninstall = install(fake);
  waits = [];
  patient = false;
  tenMinutesLater = [];
  globalThis.setTimeout = ((done: () => void, ms: number) => {
    if (ms === 600_000) return tenMinutesLater.push(done);
    waits.push(ms / 1000);
    return patient ? 0 : realTimeout(done, 0);
  }) as typeof setTimeout;
});
afterEach(async () => {
  globalThis.setTimeout = realTimeout;
  forgetCloud();
  await settle();
  uninstall();
});

/** Three parts, so three pieces: "\u7b2c1\u6bb5", "\u7b2c2\u6bb5" and "\u7b2c3\u6bb5". */
const LONG = base64(speech(20, 20, 20));
const SHORT = base64(speech(3));

const transcribe = (pcm16: string, session = TOKEN) =>
  transcribeInCloud({ type: "cloud:transcribe", pcm16, seconds: 0, session });
/** The parts that were sent, in order. */
const parts = () => fake.to("host").map((a) => partIn(a.bytes));
const refuse =
  (status: number, error = "", headers?: HeadersInit) =>
  () =>
    json({ error }, status, headers);
const busy = (wait?: string) => refuse(503, "busy", wait ? { "Retry-After": wait } : {});
const limited = (wait?: string) => refuse(429, "rate_limited", wait ? { "Retry-After": wait } : {});

test("a short message is one request with exactly the message's samples", async () => {
  expect(await transcribe(SHORT)).toEqual({
    ok: true,
    text: "\u7b2c1\u6bb5",
    seconds: 3,
    backend: "cloud",
  });
  const [piece, ...more] = fake.to("host");
  expect(more).toEqual([]);
  expect(Buffer.from(piece.bytes.subarray(44)).toString("base64")).toBe(SHORT);
  expect(piece.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
});

test("a long message goes piece by piece, each after the answer to the one before", async () => {
  const first = fake.hold("host");
  const result = transcribe(LONG);
  await until(() => fake.to("host").length);
  await settle();
  expect(parts()).toEqual([1]);
  first();
  expect(await result).toMatchObject({ ok: true, text: "\u7b2c1\u6bb5\u7b2c2\u6bb5\u7b2c3\u6bb5" });
  expect(parts()).toEqual([1, 2, 3]);
  const sent = fake.to("host").map((a) => a.bytes.subarray(44));
  expect(Buffer.concat(sent).toString("base64")).toBe(LONG);
});

test("a second message waits for the first one's last piece", async () => {
  const first = fake.hold("host");
  const both = [transcribe(LONG), transcribe(SHORT)];
  await until(() => fake.to("host").length);
  await settle();
  expect(fake.to("host")).toHaveLength(1);
  first();
  await Promise.all(both);
  expect(parts()).toEqual([1, 2, 3, 1]);
});

test("a silent piece is fine, and a silent message has an empty text", async () => {
  fake.answer("host", () => new Response(""));
  expect(await transcribe(LONG)).toMatchObject({ ok: true, text: "\u7b2c2\u6bb5\u7b2c3\u6bb5" });
  fake.answer("host", () => new Response(" \n"));
  expect(await transcribe(SHORT)).toMatchObject({ ok: true, text: "" });
});

test("when Koelony Cloud is full, the same piece is sent again after the wait it asks for", async () => {
  fake.answer("host", limited("7"), busy("3"));
  expect(await transcribe(LONG)).toMatchObject({
    ok: true,
    text: "\u7b2c1\u6bb5\u7b2c2\u6bb5\u7b2c3\u6bb5",
  });
  expect(waits).toEqual([7, 3]);
  expect(parts()).toEqual([1, 1, 1, 2, 3]);
});

test("a missing or odd Retry-After waits two seconds, and zero is not a hot loop", async () => {
  fake.answer("host", limited(), busy(), limited("soon"), busy("-1"), limited("0"));
  expect(await transcribe(SHORT)).toMatchObject({ ok: true });
  expect(waits).toEqual([2, 2, 2, 4, 1]);
});

test("while Koelony Cloud stays busy, Koel asks less and less often", async () => {
  fake.answer("host", ...Array(6).fill(busy("2")));
  expect(await transcribe(SHORT)).toMatchObject({ ok: false, error: "cloud-busy" });
  expect(waits).toEqual([2, 4, 8, 16, 32]);
  expect(fake.to("host")).toHaveLength(6);
});

test("a piece waits 75 seconds in all, then the message says why", async () => {
  for (const [answer, error] of [
    [limited("20"), "rate-limited"],
    [busy("20"), "cloud-busy"],
  ] as const) {
    waits = [];
    fake.asked.length = 0;
    fake.answer("host", ...Array(4).fill(answer));
    expect(await transcribe(SHORT)).toMatchObject({ ok: false, error });
    expect(waits).toEqual([20, 20, 20]);
    expect(fake.to("host")).toHaveLength(4);
  }
});

test("a long message gets through a limit per minute, because each piece has its own 75 seconds", async () => {
  const text = (a: Asked) => new Response(`${partIn(a.bytes)}`);
  fake.answer("host", limited("60"), text, limited("60"), text, limited("60"), text);
  expect(await transcribe(LONG)).toMatchObject({ ok: true, text: "1 2 3" });
  expect(waits).toEqual([60, 60, 60]);
});

test("a wait that is too long is not started", async () => {
  fake.answer("host", limited("86000"));
  expect(await transcribe(SHORT)).toMatchObject({ ok: false, error: "rate-limited" });
  expect(waits).toEqual([]);
  expect(fake.to("host")).toHaveLength(1);
});

test("every other failure ends the message with its reason and is never sent again", async () => {
  for (const [answer, error] of [
    [refuse(400, "invalid_request"), "failed"],
    [refuse(401, "unauthenticated"), "signed-out"],
    [refuse(402, "quota_exhausted"), "no-words"],
    [refuse(403, "forbidden"), "cloud-unavailable"],
    [refuse(404, "not_found"), "cloud-unavailable"],
    [refuse(413, "too_large"), "failed"],
    [refuse(422, "handler_failed"), "failed"],
    [refuse(500), "cloud-unavailable"],
    [refuse(502), "cloud-unavailable"],
    [refuse(503, "unavailable", { "Retry-After": "1" }), "cloud-unavailable"],
    [() => new TypeError("Failed to fetch"), "offline"],
    [() => new DOMException("The operation timed out.", "TimeoutError"), "cloud-busy"],
  ] as const) {
    fake.asked.length = 0;
    fake.answer("host", answer);
    const result = await transcribe(SHORT);
    expect(result).toMatchObject({ ok: false, error });
    expect(result).not.toHaveProperty("partial");
    expect(result).not.toHaveProperty("resetsAt");
    expect(fake.to("host")).toHaveLength(1);
  }
  expect(waits).toEqual([]);
});

test("out of words says when they reset", async () => {
  fake.answer("host", () => json({ error: "quota_exhausted", resets_at: RESET }, 402));
  expect(await transcribe(SHORT)).toMatchObject({ error: "no-words", resetsAt: RESET });
});

test("after a failure, trying again sends only the pieces that have no text yet", async () => {
  const text = (a: Asked) => new Response(`${partIn(a.bytes)}`);
  fake.answer("host", text, () => new TypeError("Failed to fetch"));
  expect(await transcribe(LONG)).toMatchObject({ ok: false, error: "offline", partial: "1" });
  expect(parts()).toEqual([1, 2]);

  fake.answer("host", text, refuse(402, "quota_exhausted"));
  expect(await transcribe(LONG)).toMatchObject({ error: "no-words", partial: "1 2" });
  expect(parts()).toEqual([1, 2, 2, 3]);

  fake.answer("host", text);
  expect(await transcribe(LONG)).toMatchObject({ ok: true, text: "1 2 3" });
  expect(parts()).toEqual([1, 2, 2, 3, 3]);
});

test("asking again for a finished message costs nothing for ten minutes, then nothing is kept", async () => {
  const done = await transcribe(LONG);
  expect(await transcribe(LONG)).toEqual(done);
  expect(parts()).toEqual([1, 2, 3]);

  for (const drop of tenMinutesLater) drop();
  await transcribe(LONG);
  expect(parts()).toEqual([1, 2, 3, 1, 2, 3]);
});

test("the text that is kept is for one session", async () => {
  fake.answer("host", () => new Response("mine"), refuse(500));
  await transcribe(LONG);
  expect(await transcribe(LONG, "0dd".repeat(21))).toMatchObject({
    ok: true,
    text: "\u7b2c1\u6bb5\u7b2c2\u6bb5\u7b2c3\u6bb5",
  });
});

test("signing out drops the text that was kept", async () => {
  fake.answer("host", () => new Response("old"), refuse(500));
  await transcribe(LONG);
  forgetCloud();
  await transcribe(LONG);
  expect(parts()).toEqual([1, 2, 1, 2, 3]);
});

test("signing out stops the request that is running and the messages that wait", async () => {
  const text = (a: Asked) => new Response(`${partIn(a.bytes)}`);
  fake.answer("host", text);
  const second = fake.hold("host");
  const results = Promise.all([transcribe(LONG), transcribe(SHORT)]);
  await until(() => fake.to("host").length === 2);
  forgetCloud();
  expect(await results).toEqual([
    { ok: false, error: "signed-out", partial: "1" },
    { ok: false, error: "signed-out" },
  ]);
  second();
  await settle();
  expect(parts()).toEqual([1, 2]);
  // The text of the first piece is gone too.
  await transcribe(LONG);
  expect(parts()).toEqual([1, 2, 1, 2, 3]);
});

test("signing out ends a wait at once", async () => {
  patient = true;
  fake.answer("host", limited("60"));
  const result = transcribe(SHORT);
  await until(() => waits.length);
  expect(waits).toEqual([60]);
  forgetCloud();
  expect(await result).toEqual({ ok: false, error: "signed-out" });
  expect(fake.to("host")).toHaveLength(1);
});

test("only the last 200 pieces are kept", async () => {
  // Messages of two pieces that fail at the second. The first and last samples make every piece new.
  const pcm = speech(20, 11);
  const message = (n: number) => {
    pcm[0] = n;
    pcm[pcm.length - 1] = n;
    return base64(pcm);
  };
  for (let n = 0; n <= 200; n++) {
    fake.answer("host", () => new Response("kept"), refuse(500));
    await transcribe(message(n));
  }
  fake.asked.length = 0;
  await transcribe(message(200));
  expect(parts()).toEqual([2]);
  fake.asked.length = 0;
  await transcribe(message(0));
  expect(parts()).toEqual([1, 2]);
}, 60_000);
