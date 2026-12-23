import { beforeEach, expect, test } from "bun:test";
import { SIGNED_OUT } from "../src/shared/account";
import {
  base64,
  CODE,
  EMAIL,
  fakes,
  json,
  NAME,
  NONCE,
  SENDERS,
  settle,
  speech,
  TOKEN,
  until,
} from "./cloud-fakes";

let fake: ReturnType<typeof fakes>;
beforeEach(() => {
  fake = fakes();
});

const pcm16 = base64(speech(1));
const ACCOUNT_REQUESTS = [
  { type: "account:get" },
  { type: "account:sign-in" },
  { type: "account:sign-out" },
  { type: "account:use", source: "cloud" },
];
const TRANSCRIBE = { type: "transcribe", pcm16, seconds: 1, clickedAt: 1 };
const CLOUD_REQUESTS = [
  { type: "cloud:transcribe", pcm16, seconds: 1, session: TOKEN },
  { type: "cloud:forget" },
];

test("only the popup can use the account", async () => {
  fake.signedIn(TOKEN, { source: "local" });
  await fake.start();
  const { popup, popupInTab, offscreen, whatsapp } = SENDERS;
  for (const sender of [
    popupInTab,
    offscreen,
    whatsapp,
    { ...whatsapp, tab: undefined },
    { ...popup, id: "a".repeat(32) },
    { ...popup, url: "https://web.whatsapp.com/popup/" },
    { ...popup, url: undefined },
  ])
    for (const request of ACCOUNT_REQUESTS)
      expect(await fake.message(request, sender)).toBeUndefined();
  await settle();
  expect(fake.calls).toEqual([]);
  expect(await fake.message(ACCOUNT_REQUESTS[0], popup)).toMatchObject({ source: "local" });
});

test("a content script can ask for a text and nothing else", async () => {
  await fake.start();
  for (const request of [
    ...CLOUD_REQUESTS,
    ...[...CLOUD_REQUESTS, TRANSCRIBE].map((r) => ({
      ...r,
      target: "offscreen",
    })),
    { type: "model:download" },
    { type: "model:cancel" },
    { type: "model:delete" },
    { type: "model:verify" },
    { type: "model:state", source: "offscreen", state: { status: "ready" } },
    { type: "scheme", source: "offscreen", scheme: "dark" },
    { type: "koel:dev-error", target: "debug", entry: { context: "whatsapp", event: "x" } },
    { type: "something-else" },
    {},
    null,
    "transcribe",
  ])
    expect(await fake.message(request, SENDERS.whatsapp)).toBeUndefined();
  await settle();
  expect(fake.calls).toEqual([]);
  expect(fake.printed).toEqual([]);

  fake.offscreen = async () => ({ ok: true, text: "" });
  expect(await fake.message(TRANSCRIBE, SENDERS.whatsapp)).toEqual({
    ok: true,
    text: "",
  });
});

test("no page can have the service worker pass on a request with a session", async () => {
  await fake.start();
  for (const sender of [SENDERS.popup, SENDERS.popupInTab, SENDERS.offscreen])
    for (const request of CLOUD_REQUESTS) {
      expect(await fake.message(request, sender)).toBeUndefined();
      expect(await fake.message({ ...request, target: "offscreen" }, sender)).toBeUndefined();
    }
  expect(fake.sent).toEqual([]);
});

test("the offscreen document hears the service worker, not a tab or another extension", async () => {
  await fake.start();
  await fake.openOffscreen();
  const [request] = CLOUD_REQUESTS;
  for (const sender of [
    SENDERS.whatsapp,
    { ...SENDERS.serviceWorker, tab: { id: 3 } },
    { ...SENDERS.serviceWorker, id: "a".repeat(32) },
  ])
    for (const msg of [request, TRANSCRIBE, { type: "model:verify" }])
      expect(await fake.offscreen({ ...msg, target: "offscreen" }, sender)).toBeUndefined();
  expect(fake.asked).toEqual([]);
  expect(await fake.offscreen({ ...request, target: "offscreen" })).toMatchObject({ ok: true });
  expect(fake.to("host")).toHaveLength(1);
});

test("the popup's and the offscreen document's own messages work as before", async () => {
  await fake.start();
  fake.offscreen = async () => ({ ok: true });
  for (const type of ["model:download", "model:cancel", "model:delete", "model:verify"])
    for (const sender of [SENDERS.popup, SENDERS.popupInTab])
      expect(await fake.message({ type }, sender)).toEqual({ ok: true });
  expect(fake.sent).toHaveLength(8);
  expect(fake.sent[0]).toEqual({ type: "model:download", target: "offscreen" });

  const state = { status: "ready" };
  await fake.message({ type: "model:state", source: "offscreen", state }, SENDERS.offscreen);
  await until(() => Object.values(fake.stored).some((value) => Bun.deepEquals(value, state)));
  expect(fake.asked).toEqual([]);
});

test("when the offscreen document can't be reached, the answer says so", async () => {
  fake.signedIn();
  await fake.start();
  const answer = await fake.message(TRANSCRIBE, SENDERS.whatsapp);
  expect(answer).toMatchObject({ ok: false, error: "failed" });
  expect(JSON.stringify(answer)).not.toContain(TOKEN);
});

/** What setInterval was asked for and not yet told to stop, while `run` runs. */
async function withIntervals(run: (timers: Map<unknown, { tick(): void; ms: number }>) => unknown) {
  const { setInterval, clearInterval } = globalThis;
  const timers = new Map<unknown, { tick(): void; ms: number }>();
  Object.assign(globalThis, {
    setInterval: (tick: () => void, ms: number) => {
      timers.set(tick, { tick, ms });
      return tick;
    },
    clearInterval: (timer: unknown) => timers.delete(timer),
  });
  try {
    await run(timers);
  } finally {
    Object.assign(globalThis, { setInterval, clearInterval });
  }
}

test("Chrome does not stop the service worker before Koelony Cloud has a long message's text", () =>
  withIntervals(async (timers) => {
    fake.signedIn();
    await fake.start();
    let answer = () => {};
    fake.offscreen = () =>
      new Promise((resolve) => {
        answer = () => resolve({ ok: true, text: "" });
      });
    const result = fake.message({ ...TRANSCRIBE, clickedAt: Date.now() }, SENDERS.whatsapp);
    await until(() => fake.sent.length);
    expect(fake.sent[0].type).toBe("cloud:transcribe");
    const [timer] = timers.values();
    // Chrome waits 30 seconds for the next call.
    expect(timer?.ms).toBeLessThan(30_000);
    timer.tick();
    expect(fake.calls).toContain("getPlatformInfo");
    answer();
    expect(await result).toEqual({ ok: true, text: "" });
    expect(timers.size).toBe(0);
  }));

test("Chrome can still end the wait for a model on this computer that never answers", () =>
  withIntervals(async (timers) => {
    await fake.start();
    fake.offscreen = () => new Promise(() => {});
    void fake.message(TRANSCRIBE, SENDERS.whatsapp);
    await until(() => fake.sent.length);
    await settle();
    expect(timers.size).toBe(0);
  }));

test("without storage the popup still gets a state and this computer still transcribes", async () => {
  await fake.start();
  fake.chrome.storage.local.get = async () => {
    throw new Error("storage is broken");
  };
  expect(await fake.message({ type: "account:get" }, SENDERS.popup)).toEqual(SIGNED_OUT);
  fake.offscreen = async () => ({ ok: true, text: "" });
  fake.printed.length = 0;
  expect(await fake.message(TRANSCRIBE, SENDERS.whatsapp)).toEqual({ ok: true, text: "" });
  expect(fake.sent.map((msg) => msg.type)).toEqual(["transcribe"]);
  expect(fake.printed.join()).toContain("storage is broken");
});

test("nothing about the user is ever written to the console or the error collector", async () => {
  const secrets = [
    TOKEN,
    EMAIL,
    NAME,
    NONCE,
    CODE,
    encodeURIComponent(CODE),
    "\u7b2c1\u6bb5",
    pcm16,
  ];
  const everything = secrets.join(" ");
  const popup = (type: string, more = {}) =>
    fake.message({ type: `account:${type}`, ...more }, SENDERS.popup);
  const transcribe = (pcm = speech(20, 20)) =>
    fake.message({ ...TRANSCRIBE, pcm16: base64(pcm), clickedAt: Date.now() }, SENDERS.whatsapp);
  const google = fake.google;
  fake.google = (url) => {
    for (const name of ["state", "code_challenge"])
      secrets.push(url.searchParams.get(name) as string);
    return google(url);
  };
  // What a broken server or browser might say.
  const failures = [
    () => new Error(everything),
    () => new Response(everything),
    ...[400, 401, 402, 403, 404, 413, 422, 429, 500, 502, 503].map(
      (status) => () =>
        json({ error: everything, code: everything, message: everything }, status, {
          "Retry-After": "900",
        }),
    ),
  ];
  // A --debug build, which reports the most.
  await fake.start(true);
  await fake.openOffscreen(true);
  for (const failure of failures) {
    for (const method of ["BeginGoogleSignIn", "SignInWithGoogle", "GetSession", "current"]) {
      fake.answer(method, failure);
      await popup("sign-in");
      await popup("get");
      await settle();
      await popup("sign-out");
    }
    await popup("sign-in");
    await popup("use", { source: "cloud" });
    await transcribe();
    fake.answer("host", () => new Response("\u7b2c1\u6bb5"), failure);
    await transcribe();
    fake.answer("SignOut", failure);
    await popup("sign-out");
    await settle();
  }
  fake.google = async (url) => {
    throw new Error(`${everything} ${url}`);
  };
  await popup("sign-in");
  secrets.push(...fake.to("SignInWithGoogle").map((a) => a.json.codeVerifier));

  const printed = fake.printed.join("\n");
  // Both were listened to.
  expect(printed).toContain("s of audio, 2 pieces");
  expect(printed).toContain('"event":"cloud:offline"');
  expect(printed).toContain("Koelony Cloud answered 402");
  expect(secrets.length).toBeGreaterThan(20);
  for (const secret of secrets) expect(printed).not.toContain(secret);
}, 30_000);
