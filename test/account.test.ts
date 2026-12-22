import { beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { type AccountState, SIGNED_OUT, STORE_ID } from "../src/shared/account";
import {
  base64,
  CLIENT,
  CODE,
  EMAIL,
  fakes,
  json,
  NAME,
  NONCE,
  RESET,
  SENDERS,
  settle,
  speech,
  TOKEN,
  until,
  usage,
} from "./cloud-fakes";

let fake: ReturnType<typeof fakes>;
beforeEach(() => {
  fake = fakes();
});

/** What the popup gets back. It must never hold the session. */
async function ask(type: string, more: object = {}): Promise<AccountState> {
  const state = await fake.message({ type: `account:${type}`, ...more }, SENDERS.popup);
  expect(JSON.stringify(state)).not.toContain(TOKEN);
  return state as AccountState;
}
const transcribe = (pcm = speech(1), clickedAt = Date.now()) =>
  fake.message({ type: "transcribe", pcm16: base64(pcm), seconds: 1, clickedAt }, SENDERS.whatsapp);
const state = () => fake.stored.account as AccountState;
const session = () => (fake.stored.session as { token: string } | null | undefined)?.token;
const OTHER = "0dd0".repeat(16);
const USAGE = { plan: "free", used: 120, limit: 2000, resetsAt: RESET, bonus: 30, recent: 150 };
const ACCOUNT = { name: NAME, email: EMAIL, plan: "free", usage: USAGE, stale: false };
const refused = (status: number) => () => json({ code: "x", message: "x" }, status);
const offline = () => new TypeError("Failed to fetch");

// ---------- Without an account ----------

test("without an account, nothing Koel does contacts Koelony Cloud", async () => {
  await fake.start();
  await fake.openOffscreen();
  for (const listener of fake.startup) listener();
  expect(await ask("get")).toEqual(SIGNED_OUT);
  expect(await ask("use", { source: "cloud" })).toEqual(SIGNED_OUT);
  expect(await transcribe()).toEqual({ ok: false, error: "no-model" });
  expect(await ask("use", { source: "local" })).toEqual(SIGNED_OUT);
  expect(await ask("sign-out")).toEqual(SIGNED_OUT);
  await fake.start();
  expect(await ask("get")).toEqual(SIGNED_OUT);
  await settle();
  expect(fake.asked).toEqual([]);
});

// ---------- Signing in ----------

test("signing in: storage is closed first, and voice messages stay on this computer", async () => {
  await fake.start();
  expect(await ask("sign-in")).toEqual({
    source: "local",
    cloudSince: 0,
    account: { ...ACCOUNT, plan: "free" },
    signingIn: false,
    offerCloud: true,
    notice: null,
  } as AccountState);
  expect(fake.calls).toEqual([
    "access TRUSTED_CONTEXTS",
    "store session,account",
    "fetch BeginGoogleSignIn",
    "window true",
    "fetch SignInWithGoogle",
    "store session,account with a session",
    "fetch GetSession",
    "fetch current",
    "store session,account with a session",
  ]);
  expect(fake.stored.session).toEqual({ token: TOKEN });
});

test("Google is asked with the server's nonce, a state and PKCE, new each time", async () => {
  const windows: URLSearchParams[] = [];
  const google = fake.google;
  fake.google = (url) => {
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    windows.push(url.searchParams);
    return google(url);
  };
  await fake.start();
  await ask("sign-in");
  await ask("sign-out");
  await ask("sign-in");
  const redirectUri = `https://${STORE_ID}.chromiumapp.org/`;
  const codes = fake.to("SignInWithGoogle").map((a) => a.json);
  for (const [i, asked] of windows.entries()) {
    const { codeVerifier } = codes[i];
    expect(codeVerifier).toMatch(/^[\w-]{43}$/);
    expect(asked.get("state")).toMatch(/^[\w-]{43}$/);
    expect(codes[i]).toEqual({ nonce: NONCE, code: CODE, codeVerifier, redirectUri });
    expect(Object.fromEntries(asked)).toEqual({
      client_id: CLIENT,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      prompt: "select_account",
      state: asked.get("state") as string,
      nonce: NONCE,
      code_challenge: createHash("sha256").update(codeVerifier).digest("base64url"),
      code_challenge_method: "S256",
    });
  }
  expect(windows).toHaveLength(2);
  expect(windows[0].get("state")).not.toBe(windows[1].get("state"));
  expect(codes[0].codeVerifier).not.toBe(codes[1].codeVerifier);
});

test("one sign-in at a time: a second request finds the first one's window", async () => {
  let close = () => {};
  fake.google = () =>
    new Promise((_, reject) => {
      close = () => reject(new Error("The user did not approve access."));
    });
  await fake.start();
  const first = ask("sign-in");
  await until(() => fake.calls.includes("window true"));
  expect(state()).toEqual({ ...SIGNED_OUT, signingIn: true });
  expect((await ask("sign-in")).signingIn).toBe(true);
  close();
  expect(await first).toEqual(SIGNED_OUT);
  expect(fake.calls.filter((call) => call === "window true")).toHaveLength(1);
});

test("closing Google's window or saying no is not an error", async () => {
  await fake.start();
  fake.google = async () => {
    throw new Error("The user did not approve access.");
  };
  expect(await ask("sign-in")).toEqual(SIGNED_OUT);
  fake.google = async (url) =>
    `https://${STORE_ID}.chromiumapp.org/?error=access_denied&state=${url.searchParams.get("state")}`;
  expect(await ask("sign-in")).toEqual(SIGNED_OUT);
  expect(fake.to("SignInWithGoogle")).toEqual([]);
});

test("an answer from Google that is not for this sign-in is not used", async () => {
  await fake.start();
  const redirect = `https://${STORE_ID}.chromiumapp.org/`;
  for (const answer of [
    () => `${redirect}?code=${CODE}`,
    () => `${redirect}?code=${CODE}&state=another`,
    () => `${redirect}?error=access_denied&state=another`,
    (right: string) => `${redirect}?state=${right}`,
    (right: string) => `${redirect}?error=server_error&state=${right}`,
    () => "",
  ]) {
    fake.google = async (url) => answer(url.searchParams.get("state") ?? "");
    expect(await ask("sign-in")).toEqual({ ...SIGNED_OUT, notice: "failed" });
  }
  expect(fake.to("SignInWithGoogle")).toEqual([]);
  expect(session()).toBeUndefined();
});

test("every way sign-in can fail says why and leaves nobody signed in", async () => {
  await fake.start();
  for (const [answer, notice] of [
    [offline, "offline"],
    [refused(429), "too-many"],
    [refused(503), "unavailable"],
    [refused(500), "unavailable"],
    [refused(404), "unavailable"],
    [() => new Response("<html>"), "unavailable"],
    [refused(400), "failed"],
    [refused(401), "failed"],
    [refused(403), "failed"],
  ] as const) {
    for (const method of ["BeginGoogleSignIn", "SignInWithGoogle"]) {
      fake.answer(method, answer);
      expect(await ask("sign-in")).toEqual({ ...SIGNED_OUT, notice });
      expect(fake.stored.session ?? null).toBeNull();
    }
  }
  for (const [reason, notice] of [
    ["Authorization page could not be loaded.", "offline"],
    ["Something else.", "failed"],
  ] as const) {
    fake.google = async () => {
      throw new Error(reason);
    };
    expect(await ask("sign-in")).toEqual({ ...SIGNED_OUT, notice });
  }
  // The next try starts clean.
  fake.google = fakes().google;
  expect((await ask("sign-in")).notice).toBeNull();
});

test("a Chrome that can't keep the session from content scripts can't sign in", async () => {
  fake.accessLevel = async () => {
    throw new Error("This StorageArea is not available for setting access level");
  };
  await fake.start();
  expect(await ask("sign-in")).toEqual({ ...SIGNED_OUT, notice: "update-chrome" });
  expect(fake.asked).toEqual([]);
  expect(fake.calls).not.toContain("window true");
  expect(fake.stored.session ?? null).toBeNull();
});

test("a copy without the store's ID can't sign in, and asks nobody", async () => {
  fake.chrome.runtime.id = "a".repeat(32);
  await fake.start();
  const popup = { ...SENDERS.popup, id: "a".repeat(32) };
  expect(await fake.message({ type: "account:sign-in" }, popup)).toEqual({
    ...SIGNED_OUT,
    notice: "store-only",
  });
  expect(fake.asked).toEqual([]);
  expect(fake.calls).not.toContain("window true");
});

test("signing in while signed in does nothing", async () => {
  fake.signedIn();
  await fake.start();
  expect((await ask("sign-in")).account?.email).toBe(EMAIL);
  expect(fake.asked).toEqual([]);
  expect(session()).toBe(TOKEN);
});

test("a sign-in that Chrome cut off does not look as if it is still running", async () => {
  fake.google = () => new Promise(() => {});
  await fake.start();
  void ask("sign-in");
  await until(() => fake.calls.includes("window true"));
  expect(state().signingIn).toBe(true);
  await fake.start();
  expect(await ask("get")).toEqual(SIGNED_OUT);
  fake.google = fakes().google;
  expect((await ask("sign-in")).account?.name).toBe(NAME);
});

// ---------- The user's choice ----------

test("only the user's choice moves voice messages to Koelony Cloud", async () => {
  await fake.start();
  await ask("sign-in");
  expect(state()).toMatchObject({ source: "local", offerCloud: true });
  expect(await ask("use", { source: "cloud" })).toMatchObject({
    source: "cloud",
    offerCloud: false,
  });
  expect(await ask("use", { source: "local" })).toMatchObject({
    source: "local",
    offerCloud: false,
    account: ACCOUNT,
  });
  expect(await ask("use", { source: "Cloud" })).toMatchObject({ source: "local" });
  expect(await ask("use")).toMatchObject({ source: "local" });
});

test("what was clicked before the choice stays on this computer, however late its turn is", async () => {
  await fake.start();
  await ask("sign-in");
  const before = Date.now() - 1;
  await ask("use", { source: "cloud" });
  // Choosing it again is not a new choice.
  const { cloudSince } = await ask("use", { source: "cloud" });
  expect(cloudSince).toBeGreaterThan(before);
  fake.offscreen = async () => ({ ok: true, text: "" });
  await transcribe(speech(1), before);
  // A message without the time of its click says nothing about the choice.
  await fake.message({ type: "transcribe", pcm16: "", seconds: 0 }, SENDERS.whatsapp);
  await transcribe(speech(1), cloudSince);
  expect(fake.sent.map((msg) => msg.type)).toEqual([
    "transcribe",
    "transcribe",
    "cloud:transcribe",
  ]);
});

test("a clock that was set back since the choice does not undo it", async () => {
  fake.signedIn(TOKEN, { cloudSince: Date.now() + 3600_000 });
  await fake.start();
  fake.offscreen = async () => ({ ok: true, text: "" });
  await transcribe();
  expect(fake.sent.map((msg) => msg.type)).toEqual(["cloud:transcribe"]);
});

test("a click from before the choice stays on this computer when the clock is set back too", async () => {
  fake.offscreen = async () => ({ ok: true, text: "" });
  const clicked = Date.now() + 3600_000;
  // The clock was set back an hour: after the choice, or between the click and the choice.
  for (const cloudSince of [clicked + 1, Date.now() - 1]) {
    fake.signedIn(TOKEN, { cloudSince });
    await fake.start();
    await transcribe(speech(1), clicked);
  }
  expect(fake.sent.map((msg) => msg.type)).toEqual(["transcribe", "transcribe"]);
});

test("a click from before the choice stays on this computer after the session has ended", async () => {
  const cloudSince = Date.now() - 1000;
  fake.signedIn(TOKEN, { cloudSince });
  await fake.start();
  fake.answer("GetSession", refused(401));
  await ask("get");
  await until(() => state().notice === "expired");
  fake.offscreen = async () => ({ ok: true, text: "" });
  expect(await transcribe(speech(1), cloudSince - 1)).toEqual({ ok: true, text: "" });
  expect(await transcribe()).toEqual({ ok: false, error: "signed-out" });
});

test("signing out or choosing this computer stops an upload even when Chrome can't store it", async () => {
  fake.signedIn();
  await fake.start();
  fake.chrome.storage.local.set = async () => {
    throw new Error("no space left");
  };
  await ask("use", { source: "local" });
  expect(fake.sent.map((msg) => msg.type)).toEqual(["cloud:stop"]);
  await ask("sign-out");
  expect(fake.sent.map((msg) => msg.type)).toEqual(["cloud:stop", "cloud:forget"]);
  await until(() => fake.to("SignOut").length);
});

test("saying no to the offer is an answer too", async () => {
  await fake.start();
  await ask("sign-in");
  expect(await ask("use", { source: "local" })).toMatchObject({ offerCloud: false });
});

// ---------- The numbers ----------

test("the popup gets what is stored at once and hears of the new numbers after", async () => {
  fake.signedIn();
  await fake.start();
  const answer = fake.hold("current");
  expect((await ask("get")).account?.usage).toBeNull();
  expect(state().account?.usage).toBeNull();
  answer();
  await until(() => state().account?.usage);
  expect(state()).toEqual({ ...SIGNED_OUT, source: "cloud", account: ACCOUNT } as AccountState);
});

test("whoever asks while the numbers are on their way shares them", async () => {
  fake.signedIn();
  await fake.start();
  const answer = fake.hold("current");
  await Promise.all([ask("get"), ask("get"), ask("get")]);
  await until(() => fake.to("current").length);
  await ask("get");
  answer();
  await until(() => state().account?.usage);
  await settle();
  expect(fake.to("current")).toHaveLength(1);
  expect(fake.to("GetSession")).toHaveLength(1);
  await ask("get");
  await until(() => fake.to("current").length === 2);
});

test("when Koelony Cloud can't be reached, the old numbers stay and are marked old", async () => {
  fake.signedIn(TOKEN, { account: ACCOUNT });
  await fake.start();
  for (const [method, answer] of [
    ["current", offline],
    ["GetSession", offline],
    ["current", refused(500)],
    ["GetSession", refused(429)],
  ] as const) {
    fake.answer(method, answer);
    await ask("get");
    await until(() => state().account?.stale);
    expect(state().account).toEqual({ ...ACCOUNT, stale: true } as AccountState["account"]);
    await ask("get");
    await until(() => !state().account?.stale);
  }
  expect(session()).toBe(TOKEN);
});

test("signed in, but the first numbers did not come: still signed in", async () => {
  await fake.start();
  fake.answer("current", offline);
  expect(await ask("sign-in")).toMatchObject({
    account: { name: NAME, email: EMAIL, usage: null, stale: true },
    notice: null,
  });
});

// ---------- When the session ends ----------

test("a session the server ended is forgotten, and Koel does not fall back silently", async () => {
  for (const method of ["GetSession", "current"]) {
    fake = fakes();
    fake.signedIn();
    await fake.start();
    fake.answer(method, refused(401));
    await ask("get");
    await until(() => !state().account);
    expect(state()).toEqual({ ...SIGNED_OUT, source: "cloud", notice: "expired" });
    expect(session()).toBeUndefined();
    await until(() => fake.calls.includes("send cloud:forget"));
    const before = fake.asked.length;
    expect(await transcribe()).toEqual({ ok: false, error: "signed-out" });
    expect(await ask("get")).toMatchObject({ notice: "expired" });
    expect(fake.asked).toHaveLength(before);
  }
});

test("whoever signs in after that chooses again: it may be another account", async () => {
  Object.assign(fake.stored, {
    session: null,
    account: { ...SIGNED_OUT, source: "cloud", notice: "expired" },
  });
  await fake.start();
  expect(await ask("sign-in")).toMatchObject({ source: "local", offerCloud: true, notice: null });
  fake.offscreen = async () => ({ ok: false, error: "no-model" });
  expect(await transcribe()).toEqual({ ok: false, error: "no-model" });
  expect(fake.to("host")).toEqual([]);
});

test("signing out forgets everything here first, then tells Koelony Cloud", async () => {
  fake.signedIn();
  await fake.start();
  expect(await ask("sign-out")).toEqual(SIGNED_OUT);
  await until(() => fake.to("SignOut").length);
  expect(fake.calls).toEqual(["store session,account", "send cloud:forget", "fetch SignOut"]);
  expect(fake.stored).toEqual({ session: null, account: SIGNED_OUT });
  expect(fake.to("SignOut")[0].headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
});

test("signing out works offline", async () => {
  fake.signedIn();
  await fake.start();
  fake.answer("SignOut", offline);
  expect(await ask("sign-out")).toEqual(SIGNED_OUT);
  await until(() => fake.to("SignOut").length);
  await settle();
  expect(fake.stored).toEqual({ session: null, account: SIGNED_OUT });
});

// ---------- Races ----------

test("signing out during a sign-in ends it, wherever it was", async () => {
  for (const step of ["BeginGoogleSignIn", "window", "SignInWithGoogle", "current"]) {
    fake = fakes();
    await fake.start();
    let go = () => {};
    if (step === "window") {
      const google = fake.google;
      const open = new Promise<void>((resolve) => {
        go = resolve;
      });
      fake.google = (url) => open.then(() => google(url));
    } else go = fake.hold(step);
    const signingIn = ask("sign-in");
    await until(() => fake.calls.includes(step === "window" ? "window true" : `fetch ${step}`));
    expect(await ask("sign-out")).toEqual(SIGNED_OUT);
    go();
    expect(await signingIn).toEqual(SIGNED_OUT);
    await settle();
    expect(fake.stored).toEqual({ session: null, account: SIGNED_OUT });
    // A session that was made all the same is ended at Koelony Cloud too.
    const made = ["SignInWithGoogle", "current"].includes(step);
    expect(fake.to("SignOut").map((a) => a.headers.get("authorization"))).toEqual(
      made ? [`Bearer ${TOKEN}`] : [],
    );
  }
});

test("after signing out during a sign-in, a new sign-in is not held up by the old one", async () => {
  await fake.start();
  const google = fake.google;
  let finishOld = () => {};
  fake.google = (url) =>
    new Promise((resolve) => {
      finishOld = () => resolve(google(url));
    });
  const old = ask("sign-in");
  await until(() => fake.calls.includes("window true"));
  await ask("sign-out");
  fake.google = google;
  expect((await ask("sign-in")).account?.name).toBe(NAME);
  finishOld();
  expect((await old).account?.name).toBe(NAME);
  expect(fake.to("SignInWithGoogle")).toHaveLength(1);
  expect(session()).toBe(TOKEN);
});

test("numbers that come after signing out are dropped", async () => {
  for (const late of [undefined, refused(401), offline]) {
    fake = fakes();
    fake.signedIn();
    await fake.start();
    const answer = fake.hold("current", late);
    await ask("get");
    await until(() => fake.to("current").length);
    await ask("sign-out");
    answer();
    await settle();
    expect(fake.stored).toEqual({ session: null, account: SIGNED_OUT });
  }
});

test("an old account's late answer never touches the new account", async () => {
  for (const late of [() => json({ ...usage, week_used: 1999 }), refused(401), offline]) {
    fake = fakes();
    fake.signedIn(OTHER, { account: { ...ACCOUNT, name: "Old" } });
    await fake.start();
    const answer = fake.hold("current", late);
    await ask("get");
    await until(() => fake.to("current").length);
    await ask("sign-out");
    const signedIn = await ask("sign-in");
    expect(signedIn.account).toEqual(ACCOUNT as AccountState["account"]);
    answer();
    await settle();
    expect(state()).toEqual(signedIn);
    expect(session()).toBe(TOKEN);
  }
});

// ---------- Voice messages ----------

test("on this computer: today's message to the offscreen document, and no request", async () => {
  fake.signedIn(TOKEN, { source: "local" });
  await fake.start();
  const result = { ok: true, text: "\u4f60\u597d", seconds: 1, backend: "webgpu" };
  fake.offscreen = async () => result;
  expect(await transcribe()).toEqual(result);
  await settle();
  expect(fake.sent).toEqual([
    {
      type: "transcribe",
      pcm16: base64(speech(1)),
      seconds: 1,
      clickedAt: expect.any(Number),
      target: "offscreen",
    },
  ]);
  expect(fake.asked).toEqual([]);
});

test("with Koelony Cloud: text without a model on this computer, then new numbers", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  expect(await transcribe(speech(20, 20))).toEqual({
    ok: true,
    text: "\u7b2c1\u6bb5\u7b2c2\u6bb5",
    seconds: 40.4,
    backend: "cloud",
  });
  await until(() => state().account?.usage);
  expect(fake.asked.map((a) => a.path.split("/").at(-1))).toEqual([
    "host",
    "host",
    "GetSession",
    "current",
  ]);
});

test("a voice message that finds the session ended signs out here and says so", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  fake.answer("host", refused(401));
  expect(await transcribe()).toMatchObject({ ok: false, error: "signed-out" });
  expect(state()).toEqual({ ...SIGNED_OUT, source: "cloud", notice: "expired" });
  expect(session()).toBeUndefined();
  expect(await transcribe()).toEqual({ ok: false, error: "signed-out" });
  expect(fake.asked).toHaveLength(1);
});

test("out of words: the reason and the reset reach WhatsApp, and the popup's numbers follow", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  fake.answer("host", () => json({ error: "quota_exhausted", resets_at: RESET }, 402));
  fake.answer("current", () => json({ ...usage, week_used: 2000, credit_balance: 0 }));
  expect(await transcribe()).toMatchObject({ error: "no-words", resetsAt: RESET });
  await until(() => state().account?.usage?.used === 2000);
  expect(session()).toBe(TOKEN);
});

test("signing out during a voice message stops it, and is not called expired", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  fake.hold("host");
  const results = [transcribe(speech(20, 20)), transcribe()];
  await until(() => fake.to("host").length);
  await ask("sign-out");
  for (const result of results)
    expect(await result).toMatchObject({ ok: false, error: "signed-out" });
  await settle();
  expect(fake.to("host")).toHaveLength(1);
  expect(fake.stored).toEqual({ session: null, account: SIGNED_OUT });
});

test("choosing this computer stops what is on its way to Koelony Cloud, and does it here", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  const answer = fake.hold("host");
  const results = [transcribe(speech(20, 20)), transcribe()];
  await until(() => fake.to("host").length);
  await ask("use", { source: "local" });
  // Only this computer needs a model.
  for (const result of results) expect(await result).toEqual({ ok: false, error: "no-model" });
  answer();
  await settle();
  expect(fake.to("host")).toHaveLength(1);
  expect(session()).toBe(TOKEN);
  // The piece that was sent may be counted.
  expect(state()).toMatchObject({ source: "local", account: { usage: USAGE } });
});

test("turning WhatsApp off stops what is on its way to Koelony Cloud, and nothing else", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  const answer = fake.hold("host");
  const results = [transcribe(speech(20, 20)), transcribe()];
  await until(() => fake.to("host").length);
  // Another setting changed.
  fake.turnWhatsApp(true);
  expect(fake.calls).not.toContain("send cloud:cancel");
  fake.turnWhatsApp(false);
  for (const result of results) expect(await result).toEqual({ ok: false, error: "failed" });
  answer();
  await settle();
  expect(fake.to("host")).toHaveLength(1);
  // It does not start on this computer instead, and nobody is signed out.
  expect(fake.calls).not.toContain("send transcribe");
  expect(session()).toBe(TOKEN);
  expect(state()).toMatchObject({ source: "cloud", notice: null });
  fake.turnWhatsApp(true);
  expect(await transcribe()).toMatchObject({ ok: true });
});

test("a voice message that arrives after WhatsApp was turned off is not sent", async () => {
  fake.signedIn();
  await fake.start();
  await fake.openOffscreen();
  fake.turnWhatsApp(false);
  expect(await transcribe()).toEqual({ ok: false, error: "failed" });
  expect(fake.asked).toEqual([]);
  fake.turnWhatsApp(true);
  expect(await transcribe()).toMatchObject({ ok: true });
});

test("once WhatsApp is off, a stopped voice message does not start on this computer", async () => {
  fake.signedIn();
  await fake.start();
  fake.offscreen = async (msg) => {
    // The user chose this computer, and turned WhatsApp off before this answer came.
    if (msg.type === "cloud:transcribe") fake.turnWhatsApp(false);
    return { ok: false, error: "stopped" };
  };
  expect(await transcribe()).toEqual({ ok: false, error: "failed" });
  expect(fake.sent.map((msg) => msg.type)).not.toContain("transcribe");
});

test("a voice message that is just being handed over is stopped too", async () => {
  for (const stop of [
    () => ask("sign-out"),
    () => ask("use", { source: "local" }),
    () => fake.turnWhatsApp(false),
  ]) {
    fake = fakes();
    fake.signedIn();
    await fake.start();
    await fake.openOffscreen();
    await settle();
    const { local } = fake.chrome.storage;
    const { get } = local;
    let asked = false;
    // The user's click comes while the service worker reads where the message goes.
    local.get = (keys) => {
      if (!asked) void stop();
      asked = true;
      return get(keys);
    };
    const answer = fake.hold("host");
    const result = transcribe();
    const isStop = (call: string) => /^send cloud:(forget|stop|cancel)$/.test(call);
    await until(() => fake.calls.some(isStop));
    await settle();
    answer();
    expect(await result).toMatchObject({ ok: false });
    expect(fake.calls.slice(fake.calls.findIndex(isStop))).not.toContain("fetch host");
  }
});

test("an old account's voice message that is refused does not sign the new account out", async () => {
  fake.signedIn(OTHER);
  await fake.start();
  let refuse = (_: unknown) => {};
  fake.offscreen = (msg) =>
    msg.type === "cloud:transcribe"
      ? new Promise((resolve) => {
          refuse = resolve;
        })
      : Promise.resolve();
  const old = transcribe();
  await until(() => fake.sent.length);
  await ask("sign-out");
  const signedIn = await ask("sign-in");
  refuse({ ok: false, error: "signed-out" });
  expect(await old).toMatchObject({ error: "signed-out" });
  await settle();
  expect(state()).toEqual(signedIn);
  expect(session()).toBe(TOKEN);
});
