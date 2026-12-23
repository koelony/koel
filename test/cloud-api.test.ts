import { afterEach, beforeEach, expect, test } from "bun:test";
import * as api from "../src/cloud/api";
import { outOfWords } from "../src/shared/account";
import {
  CLIENT,
  CODE,
  EMAIL,
  fakes,
  install,
  json,
  NAME,
  NONCE,
  RESET,
  TOKEN,
} from "./cloud-fakes";

let fake: ReturnType<typeof fakes>;
let uninstall: () => void;
beforeEach(() => {
  fake = fakes();
  uninstall = install(fake);
});
afterEach(() => uninstall());

const google = { code: CODE, codeVerifier: "verifier", redirectUri: "https://id.chromiumapp.org/" };
const wav = Uint8Array.of(1, 2, 3);
const running = new AbortController().signal;

test("each request is the one Koelony Cloud takes, and answers what Koel needs", async () => {
  expect(await api.beginGoogleSignIn()).toEqual({ nonce: NONCE, clientId: CLIENT });
  expect(await api.signInWithGoogle(NONCE, google)).toEqual({
    session: { token: TOKEN },
    name: NAME,
    email: EMAIL,
  });
  expect(await api.getSession(TOKEN)).toEqual({ name: NAME, email: EMAIL, plan: "free" });
  expect(await api.getUsage(TOKEN)).toEqual({
    plan: "free",
    used: 120,
    limit: 2000,
    resetsAt: RESET,
    bonus: 30,
    recent: 150,
  });
  fake.answer("host", () => new Response("text"));
  expect(await api.transcribePiece(wav, TOKEN, running)).toBe("text");
  await api.endSession(TOKEN);

  const auth = "/koel.cloud.v1.AuthService/";
  expect(fake.asked.map((a) => [a.init.method ?? "GET", a.path, a.json])).toEqual([
    ["POST", `${auth}BeginGoogleSignIn`, {}],
    ["POST", `${auth}SignInWithGoogle`, { nonce: NONCE, ...google }],
    ["POST", `${auth}GetSession`, {}],
    ["GET", "/usage/current", undefined],
    ["POST", "/inference/v1/host", undefined],
    ["POST", `${auth}SignOut`, {}],
  ]);
  for (const { path, headers, init } of fake.asked) {
    const signedIn = !/BeginGoogleSignIn|SignInWithGoogle/.test(path);
    expect(headers.get("authorization")).toBe(signedIn ? `Bearer ${TOKEN}` : null);
    expect(init.credentials).toBe("omit");
    expect(init.redirect).toBe("error");
    if (path.startsWith(auth)) {
      expect(headers.get("content-type")).toBe("application/json");
      expect(headers.get("connect-protocol-version")).toBe("1");
    }
  }
  const [piece] = fake.to("host");
  expect(piece.headers.get("content-type")).toBe("audio/wav");
  expect(piece.bytes).toEqual(wav);
});

test("empty fields, which an answer leaves out, are empty and not an error", async () => {
  fake.answer("GetSession", () => json({ username: "u1" }));
  expect(await api.getSession(TOKEN)).toEqual({ name: "", email: "", plan: "free" });
  fake.answer("current", () => json({ plan: "lite", week_used: 0, limit: 0, resets_at: "" }));
  expect(await api.getUsage(TOKEN)).toEqual({
    plan: "lite",
    used: 0,
    limit: 0,
    resetsAt: "",
    bonus: 0,
    recent: null,
  });
});

test("Lite has no weekly limit, although its answer has the free one", async () => {
  fake.answer("current", () =>
    json({ plan: "lite", week_used: 2400, limit: 2000, resets_at: RESET, recent_words: 12480 }),
  );
  const usage = await api.getUsage(TOKEN);
  expect(usage).toMatchObject({ plan: "lite", used: 2400, limit: 0, resetsAt: "", recent: 12480 });
  expect(outOfWords(usage)).toBe(false);

  // Koelony Cloud leaves the number out when it can't tell. That is not zero.
  fake.answer("current", () => json({ plan: "lite", week_used: 0, limit: 2000 }));
  expect((await api.getUsage(TOKEN)).recent).toBeNull();
});

const failure = (promise: Promise<unknown>): Promise<api.CloudError> =>
  promise.then(
    () => {
      throw new Error("this should have failed");
    },
    (e) => e,
  );

test("an answer that is not Koelony Cloud's is an error that does not quote it", async () => {
  for (const body of ["<html>sign in to the wifi</html>", "", "null", `"${TOKEN}"`, `{"${TOKEN}`]) {
    for (const [method, ask] of [
      ["BeginGoogleSignIn", () => api.beginGoogleSignIn()],
      ["SignInWithGoogle", () => api.signInWithGoogle(NONCE, google)],
      ["GetSession", () => api.getSession(TOKEN)],
      ["current", () => api.getUsage(TOKEN)],
    ] as const) {
      fake.answer(method, () => new Response(body));
      const error = await failure(ask());
      expect(error).toBeInstanceOf(api.CloudError);
      expect(error.status).toBe(502);
      expect(`${error} ${error.stack}`).not.toContain(TOKEN);
    }
  }
  fake.answer("BeginGoogleSignIn", () => json({ nonce: NONCE }));
  expect((await failure(api.beginGoogleSignIn())).status).toBe(502);
  fake.answer("SignInWithGoogle", () => json({ email: EMAIL }));
  expect((await failure(api.signInWithGoogle(NONCE, google))).status).toBe(502);
  fake.answer("current", () => json({ plan: "free" }));
  expect((await failure(api.getUsage(TOKEN))).status).toBe(502);
});

test("a refusal has its status, how long to wait and when the words reset", async () => {
  const piece = (body: unknown, status: number, headers?: HeadersInit) => {
    fake.answer("host", () => json(body, status, headers));
    return failure(api.transcribePiece(wav, TOKEN, running));
  };
  expect(await piece({ error: "rate_limited" }, 429, { "Retry-After": "7" })).toMatchObject({
    status: 429,
    busy: false,
    retryAfter: 7,
  });
  expect(await piece({ error: "busy" }, 503, { "Retry-After": "0" })).toMatchObject({
    status: 503,
    busy: true,
    retryAfter: 0,
  });
  expect(await piece({ error: "quota_exhausted", resets_at: RESET }, 402)).toMatchObject({
    status: 402,
    resetsAt: RESET,
  });
  for (const wait of ["soon", "", "-5", "Tue, 22 Dec 2026 12:00:00 GMT"])
    expect((await piece({}, 429, { "Retry-After": wait })).retryAfter).toBeUndefined();
  fake.answer("host", () => new Response(`<html>${TOKEN}</html>`, { status: 503 }));
  const page = await failure(api.transcribePiece(wav, TOKEN, running));
  expect([page.status, page.busy, page.retryAfter]).toEqual([503, false, undefined]);
  expect(page.message).toBe("Koelony Cloud answered 503");
});

test("no answer, or half of one, has no status", async () => {
  fake.answer("GetSession", () => new TypeError(`Failed to fetch ${TOKEN}`));
  const error = await failure(api.getSession(TOKEN));
  expect(error).toBeInstanceOf(api.CloudError);
  expect(error.status).toBe(0);
  expect(`${error}`).not.toContain(TOKEN);

  const cut = new ReadableStream({
    start: (controller) => controller.enqueue(new TextEncoder().encode("half")),
    pull: (controller) => controller.error(new TypeError("cut off")),
  });
  fake.answer("host", () => new Response(cut));
  expect((await failure(api.transcribePiece(wav, TOKEN, running))).status).toBe(0);
});

test("a piece gets 110 seconds and the other requests 20, then they count as no answer", async () => {
  const real = AbortSignal.timeout;
  const limits: number[] = [];
  const timers: AbortController[] = [];
  AbortSignal.timeout = (ms) => {
    limits.push(ms);
    timers.push(new AbortController());
    return timers[timers.length - 1].signal;
  };
  try {
    fake.hold("GetSession");
    fake.hold("current");
    fake.hold("host");
    const asks = [
      api.getSession(TOKEN),
      api.getUsage(TOKEN),
      api.transcribePiece(wav, TOKEN, running),
    ].map(failure);
    expect(limits).toEqual([20_000, 20_000, 110_000]);
    for (const timer of timers) timer.abort(new DOMException("timed out", "TimeoutError"));
    for (const error of await Promise.all(asks))
      expect(error).toMatchObject({ status: 0, timedOut: true });
  } finally {
    AbortSignal.timeout = real;
  }
});
