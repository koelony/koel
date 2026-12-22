/**
 * End-to-end check of the Koelony account and of Koelony Cloud in a real Chromium. Nothing leaves this
 * computer and no model is needed: a local HTTPS server stands in for api.koelony.com,
 * accounts.google.com and web.whatsapp.com, and no other address can be reached.
 *
 *   bun run build --debug && bun run e2e:cloud
 *
 * It needs the --debug build, which has the store's ID, and openssl. The API stand-in checks the
 * origin, the preflight, PKCE and the WAV files as the real one does. The WhatsApp page is the one of
 * run.mjs, with a message of three parts whose loudness tells the stand-in which part a piece holds.
 *
 * Needs Playwright's Chromium once: bunx playwright install chromium
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const ID = "ijmojahaplbglgmngoboblemehojbfeb";
const KOEL = `chrome-extension://${ID}`;
const REDIRECT = `https://${ID}.chromiumapp.org/`;
const NAME = "Chan Siu Ming";
const EMAIL = "siu.ming@example.com";
const VOICE_MESSAGE = readFileSync(join(ROOT, "test/fixtures/whatsapp-voice-message.html"), "utf8");
const MESSAGES = JSON.parse(readFileSync(join(ROOT, "src/i18n/en.json"), "utf8"));
/** Koel's own words, up to the first part that is filled in. */
const t = (key) => MESSAGES[key].message.split("$")[0].trim();

if (!JSON.parse(readFileSync(join(DIST, "manifest.json"), "utf8")).key)
  throw new Error("dist/ is not a --debug build. Run: bun run build --debug");

const check = (what, ok, found = "") => {
  if (ok) return console.log(`ok   ${what}`);
  console.error(`FAIL ${what}`, found);
  process.exitCode = 1;
};

/** Waits until `test` gives something, and returns it. */
async function until(what, test) {
  const end = Date.now() + 30_000;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited 30 s for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// ---------- The voice messages ----------

const RATE = 16_000;
const TEXTS = ["\u6211\u800c\u5bb6 send", "email \u4ff4\u4f60", "\uff0c\u5f97\u5514\u5f97\uff1f"];
const WHOLE = "\u6211\u800c\u5bb6 send email \u4ff4\u4f60\uff0c\u5f97\u5514\u5f97\uff1f";

/** Message `n`: three parts of 20 seconds, 0.4 seconds apart, each louder than the one before. */
function voice(n) {
  const pcm = new Int16Array(60.8 * RATE);
  for (let part = 1; part <= 3; part++)
    for (let i = 0; i < 20 * RATE; i++)
      pcm[(part - 1) * 20.4 * RATE + i] = part * 3000 * Math.sin(i / (5 + n));
  return pcm;
}

function wavOf(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer)]);
}

/** The samples of a WAV file, or null when it is not one that Koelony Cloud takes. */
function pcmOf(wav) {
  const pcm = new Int16Array(Uint8Array.from(wav.subarray(44)).buffer);
  return pcm.length > 0 && pcm.length <= 30 * RATE && wavOf(pcm).equals(wav) ? pcm : null;
}

// ---------- The stand-ins ----------

/** Every request to Koelony Cloud and every sign-in window at Google. */
const seen = [];
/** The samples of each piece that was sent, in order. */
const pieces = [];
const parts = () => pieces.map((pcm) => Math.round(pcm.reduce((a, b) => Math.max(a, b)) / 3000));
/** What the next pieces get instead of their text; null for the text. */
const next = [];
const nonces = new Set();
const codes = new Map();
const sessions = new Set();
let used = 120;
const resetsAt = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();

const PATHS = {
  "/koel.cloud.v1.AuthService/BeginGoogleSignIn": "POST",
  "/koel.cloud.v1.AuthService/SignInWithGoogle": "POST",
  "/koel.cloud.v1.AuthService/GetSession": "POST",
  "/koel.cloud.v1.AuthService/SignOut": "POST",
  "/usage/current": "GET",
  "/inference/v1/host": "POST",
};

/** Koelony Cloud's answer: a status, a body and headers. */
function cloud(path, headers, body) {
  const session = headers.authorization?.replace(/^Bearer /, "");
  const signingIn = /BeginGoogleSignIn|SignInWithGoogle/.test(path);
  if (!signingIn && !sessions.has(session)) return [401, { error: "unauthenticated" }];
  switch (path.split("/").at(-1)) {
    case "BeginGoogleSignIn": {
      const nonce = randomBytes(32).toString("hex");
      nonces.add(nonce);
      return [200, { nonce, googleClientId: "koel-e2e.apps.googleusercontent.com" }];
    }
    case "SignInWithGoogle": {
      const { nonce, code, codeVerifier, redirectUri } = JSON.parse(body);
      const asked = codes.get(code);
      const challenge = createHash("sha256").update(codeVerifier).digest("base64url");
      if (
        !nonces.delete(nonce) ||
        asked?.nonce !== nonce ||
        asked.code_challenge !== challenge ||
        asked.code_challenge_method !== "S256" ||
        asked.redirect_uri !== REDIRECT ||
        redirectUri !== REDIRECT
      )
        return [401, { code: "unauthenticated" }];
      const token = randomBytes(32).toString("hex");
      sessions.add(token);
      return [200, { token, expiresAt: resetsAt, displayName: NAME, email: EMAIL }];
    }
    case "GetSession":
      return [200, { username: "u1", displayName: NAME, email: EMAIL, plan: "free" }];
    case "SignOut":
      sessions.delete(session);
      return [200, {}];
    case "current":
      return [
        200,
        { plan: "free", week_used: used, limit: 2000, resets_at: resetsAt, recent_words: used },
      ];
    case "host": {
      const pcm = headers["content-type"] === "audio/wav" && pcmOf(body);
      if (!pcm) return [400, { error: "invalid_request" }];
      pieces.push(pcm);
      const instead = next.shift();
      if (instead) return instead;
      used += 10;
      return [200, TEXTS[parts().at(-1) - 1]];
    }
  }
}

const CUT_OFF = "cut off";
const NO_ANSWER = "no answer";
/** How often Koel stopped waiting for such an answer. */
let givenUp = 0;

const whatsapp = (n) => `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<style>body { margin: 40px } [data-testid="msg-container"] { width: 300px; padding: 6px }</style>
<div role="application">${VOICE_MESSAGE}</div>
<script>
const play = [...document.querySelectorAll("button")].find((b) => b.querySelector("svg > title"));
play.addEventListener("click", async () => {
  const buf = await fetch("/voice.wav?n=${n}").then((r) => r.arrayBuffer());
  new Audio(URL.createObjectURL(new Blob([buf], { type: "audio/ogg; codecs=opus" }))).play();
});
</script>`;

async function answer(req, res) {
  const { host, origin } = req.headers;
  const url = new URL(req.url, `https://${host}`);
  const body = Buffer.concat(await Array.fromAsync(req));
  const send = (status, type, content, headers = {}) =>
    res.writeHead(status, { "content-type": type, ...headers }).end(content);

  if (host === "web.whatsapp.com") {
    const n = Number(url.searchParams.get("n"));
    if (url.pathname === "/voice.wav") return send(200, "audio/wav", wavOf(voice(n)));
    return send(200, "text/html", whatsapp(n));
  }
  if (host === "accounts.google.com") {
    // Chrome has questions of its own for this host.
    if (url.pathname !== "/o/oauth2/v2/auth") return send(404, "text/plain", "");
    seen.push("Google");
    const asked = Object.fromEntries(url.searchParams);
    const code = randomBytes(16).toString("hex");
    codes.set(code, asked);
    const back = `${asked.redirect_uri}?state=${asked.state}&code=${code}`;
    return send(200, "text/html", `<a href="${back}">Continue</a>`);
  }
  seen.push(`${req.method} ${url.pathname}`);
  const method = PATHS[url.pathname];
  if (host !== "api.koelony.com" || !method) return send(404, "text/plain", "");
  if (req.method === "OPTIONS")
    return res
      .writeHead(204, {
        ...(origin === KOEL && { "access-control-allow-origin": KOEL }),
        "access-control-allow-methods": method,
        "access-control-allow-headers": "authorization, content-type, connect-protocol-version",
      })
      .end();
  if (req.method !== method || origin !== KOEL || req.headers.cookie)
    return send(403, "application/json", "{}");
  const cors = {
    "access-control-allow-origin": KOEL,
    "access-control-expose-headers": "Retry-After",
  };
  const [status, content, headers] = cloud(url.pathname, req.headers, body);
  if (content === NO_ANSWER) {
    res.on("close", () => givenUp++);
    return;
  }
  if (content === CUT_OFF) {
    res.writeHead(status, {
      "content-type": "application/octet-stream",
      "content-length": 100,
      ...cors,
    });
    res.write("half a tex", () => res.destroy());
    return;
  }
  if (typeof content === "string") return send(status, "application/octet-stream", content, cors);
  send(status, "application/json", JSON.stringify(content), { ...cors, ...headers });
}

const temp = mkdtempSync(join(tmpdir(), "koel-e2e-cloud-"));
const [key, cert] = [join(temp, "key.pem"), join(temp, "cert.pem")];
execFileSync(
  "openssl",
  ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=koel-e2e"].concat([
    "-keyout",
    key,
    "-out",
    cert,
  ]),
  { stdio: "ignore" },
);
const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  answer(req, res).catch((e) => {
    check(`the stand-in for ${req.headers.host}`, false, e);
    res.destroy();
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

// ---------- Koel ----------

let ctx;
/** A page of Koel's own, to look inside with. */
let koel;

async function launch() {
  const here = `127.0.0.1:${server.address().port}`;
  ctx = await chromium.launchPersistentContext(join(temp, "profile"), {
    headless: !process.env.HEADED,
    channel: "chromium",
    env: { ...process.env, LANGUAGE: "en" },
    args: [
      "--lang=en",
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--ignore-certificate-errors",
      `--host-resolver-rules=${["api.koelony.com", "accounts.google.com", "web.whatsapp.com"]
        .map((host) => `MAP ${host} ${here}`)
        .join(", ")}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    ],
  });
  koel = await ctx.newPage();
  // Chrome loads the extension a moment after it starts.
  await until("the extension", () =>
    koel.goto(`${KOEL}/manifest.json`).then(
      () => true,
      () => false,
    ),
  );
}

/**
 * Koel's popup. The account answers only the real one, which Playwright can't see, so it is opened,
 * read and clicked from Koel's other page.
 */
const popup = {
  text: () =>
    koel.evaluate(async () => {
      const views = () => chrome.extension.getViews({ type: "popup" });
      if (!views().length) await chrome.action.openPopup().catch(() => {});
      // biome-ignore lint/performance/useDomNodeTextContent: only what the user can see
      return views()[0]?.document.body.innerText ?? "";
    }),
  shows: (words) =>
    until(`"${words}" in the popup`, async () => (await popup.text()).includes(words)),
  /** Presses the button or switch, or picks the choice, whose name starts with these words. */
  async press(words) {
    await popup.shows(words);
    await until(`"${words}" to press`, () =>
      koel.evaluate((words) => {
        const [view] = chrome.extension.getViews({ type: "popup" });
        const all = view?.document.querySelectorAll("button:enabled, label") ?? [];
        const name = (el) => (el.ariaLabelledByElements?.[0] ?? el).textContent.trim();
        const found = [...all].find((el) => name(el).startsWith(words));
        found?.click();
        return Boolean(found);
      }, words),
    );
  },
};

const stored = () => koel.evaluate(() => chrome.storage.local.get(["account", "session"]));
const storedWhen = (what, test) =>
  until(what, async () => {
    const now = await stored();
    return test(now) && now;
  });

/** Presses "Sign in with Google" and returns Google's window. */
async function openGoogle() {
  await popup.press(t("sourceCloud"));
  await popup.shows(t("cloudConsent"));
  const opened = ctx.waitForEvent("page");
  await popup.press(t("signInGoogle"));
  return opened;
}

async function signIn() {
  const google = await openGoogle();
  await Promise.all([
    google.waitForEvent("close"),
    // Chrome closes the window as soon as Google sends the user back, which can be before the click is over.
    google
      .getByText("Continue")
      .click()
      .catch((e) => {
        if (!google.isClosed()) throw e;
      }),
  ]);
  return storedWhen("the account", ({ account }) => account?.account?.usage);
}

async function chooseCloud() {
  await popup.press(t("useCloud"));
  await storedWhen("the choice", ({ account }) => account.source === "cloud");
}

/** A WhatsApp chat with voice message `n`. */
async function chat(n) {
  const page = await ctx.newPage();
  await page.goto(`https://web.whatsapp.com/?n=${n}`);
  const button = page.locator('koel-transcribe[data-part="action"] button.action');
  return {
    page,
    button,
    /** Presses Koel's button and returns what is then under the message. */
    async transcribe() {
      await page.bringToFront();
      await button.click();
      await button.waitFor();
      const under = await page.locator('koel-transcribe[data-part="text"] p').allInnerTexts();
      return under.filter(Boolean);
    },
  };
}

/** Runs code where Koel's content script runs. Returns its value, or the error it ends with. */
async function inContentScript(page, code) {
  const cdp = await ctx.newCDPSession(page);
  const context = new Promise((resolve) =>
    cdp.on("Runtime.executionContextCreated", ({ context }) => {
      if (context.origin === KOEL) resolve(context.id);
    }),
  );
  await cdp.send("Runtime.enable");
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
    contextId: await context,
    awaitPromise: true,
    returnByValue: true,
    expression: code,
  });
  await cdp.detach();
  return exceptionDetails?.exception.description ?? result.value;
}

const sessionIsClosed = async (page) =>
  /not allowed from this context/.test(await inContentScript(page, "chrome.storage.local.get()"));

/** Without a GPU, Koel says that before it says there is no model. */
const fromThisComputer = ([text]) => [t("errNoModel"), t("errNoWebgpu")].includes(text);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  await launch();
  console.log(`Chromium ${ctx.browser()?.version() ?? ""}`);

  // ---------- Without an account ----------
  const first = await chat(1);
  let under = await first.transcribe();
  check(
    "without an account, a voice message stays on this computer",
    fromThisComputer(under),
    under,
  );
  await popup.shows(t("sourceLocalHint"));
  check("nothing was sent before signing in", seen.length === 0, seen);

  // ---------- Signing in ----------
  await (await openGoogle()).close();
  let now = await storedWhen("the end of the sign-in", ({ account }) => !account.signingIn);
  check(
    "closing Google's window is not an error",
    !now.session && now.account.notice === null && now.account.source === "local",
    now.account,
  );

  now = await signIn();
  await popup.shows(EMAIL);
  await popup.shows("1,880 of 2,000");
  check("signing in with Google works", sessions.has(now.session.token));
  under = await first.transcribe();
  check(
    "signing in alone moves no voice message to Koelony Cloud",
    fromThisComputer(under) && now.account.source === "local" && pieces.length === 0,
    under,
  );

  // ---------- Who can read the session ----------
  check("a content script can't read the session", await sessionIsClosed(first.page));
  const before = seen.length;
  for (const message of [
    { type: "account:get" },
    { type: "account:sign-out" },
    { type: "cloud:transcribe", pcm16: "AAAA", seconds: 1, session: now.session.token },
    {
      type: "cloud:transcribe",
      target: "offscreen",
      pcm16: "AAAA",
      seconds: 1,
      session: now.session.token,
    },
    { type: "cloud:stop", target: "offscreen" },
    { type: "cloud:forget", target: "offscreen" },
    { type: "cloud:cancel", target: "offscreen" },
  ]) {
    const code = `chrome.runtime.sendMessage(${JSON.stringify(message)}).then((a) => a ?? "none", () => "none")`;
    const got = await inContentScript(first.page, code);
    check(`a content script gets no answer to ${message.type}`, got === "none", got);
  }
  check("and causes no request", seen.length === before, seen.slice(before));
  check(
    "the page itself has no way to ask",
    await first.page.evaluate(() => !globalThis.chrome?.storage && !globalThis.chrome?.runtime?.id),
  );
  const elsewhere = await koel.evaluate(async () =>
    JSON.stringify([
      await chrome.storage.sync.get(),
      await chrome.storage.session.get(),
      { ...localStorage },
    ]),
  );
  check("the session is nowhere else", !elsewhere.includes(now.session.token));

  // ---------- Koelony Cloud ----------
  await chooseCloud();
  under = await first.transcribe();
  check("a long message comes back whole", same(under, [WHOLE]), under);
  check("it was sent in three pieces, in order", same(parts(), [1, 2, 3]), parts());
  const sent = pieces.flatMap((pcm) => [...pcm]);
  const original = voice(1);
  check(
    "without losing or repeating a sample",
    // Decoding and encoding again may round a sample to its neighbour.
    sent.length === original.length && sent.every((s, i) => Math.abs(s - original[i]) <= 1),
    `${sent.length} of ${original.length}`,
  );
  await popup.shows("1,850 of 2,000");
  check("the popup's words follow", true);

  pieces.length = 0;
  next.push(null, [429, { error: "rate_limited" }, { "retry-after": "1" }], null, [
    402,
    { error: "quota_exhausted", resets_at: resetsAt },
  ]);
  const second = await chat(2);
  under = await second.transcribe();
  check("after a 429 the same piece is sent again", same(parts(), [1, 2, 2, 3]), parts());
  check(
    "out of words: the text so far, and why the rest is missing",
    under[0] === "\u6211\u800c\u5bb6 send email \u4ff4\u4f60" &&
      under[1]?.startsWith(t("errPartial")) &&
      under[1].includes(t("errNoWords")),
    under,
  );
  pieces.length = 0;
  under = await second.transcribe();
  check("trying again sends only the missing piece", same(parts(), [3]) && same(under, [WHOLE]), [
    parts(),
    under,
  ]);

  pieces.length = 0;
  next.push(null, [200, CUT_OFF]);
  const third = await chat(3);
  under = await third.transcribe();
  check(
    "a connection that breaks: half an answer is not used, and nothing is sent again",
    under[0] === TEXTS[0] && under[1]?.includes(t("errOffline")) && same(parts(), [1, 2]),
    [parts(), under],
  );
  pieces.length = 0;
  under = await third.transcribe();
  check("until the user tries again", same(parts(), [2, 3]) && same(under, [WHOLE]), [
    parts(),
    under,
  ]);

  // ---------- Turning WhatsApp off ----------
  pieces.length = 0;
  next.push(null, [200, NO_ANSWER]);
  const switched = await chat(6);
  await switched.page.bringToFront();
  await switched.button.click();
  await until("the second piece", () => pieces.length === 2);
  await popup.press(t("appWhatsapp"));
  await switched.button.waitFor({ state: "detached" });
  await until("Koel to give up the second piece", () => givenUp === 1);
  // The third piece would come at once.
  await new Promise((resolve) => setTimeout(resolve, 2000));
  check("turning WhatsApp off stops the upload", same(parts(), [1, 2]), parts());
  now = await stored();
  check("and leaves the account as it was", now.session && now.account.source === "cloud", now);
  await popup.press(t("appWhatsapp"));
  // Going to the chat closes the popup, and it stores the setting a moment after the press.
  await switched.button.waitFor({ state: "attached" });
  under = await switched.transcribe();
  check(
    "after turning it on again, only the missing pieces are sent",
    same(parts(), [1, 2, 2, 3]) && same(under, [WHOLE]),
    [parts(), under],
  );

  // ---------- After a restart ----------
  await ctx.close();
  await launch();
  await popup.shows(EMAIL);
  const fourth = await chat(4);
  check("after a restart a content script still can't read it", await sessionIsClosed(fourth.page));
  under = await fourth.transcribe();
  check("and Koelony Cloud still works", same(under, [WHOLE]), under);

  // ---------- When the session ends ----------
  sessions.clear();
  pieces.length = 0;
  const fifth = await chat(5);
  under = await fifth.transcribe();
  now = await stored();
  check(
    "a session that ended says so, and Koel does not change where it transcribes",
    same(under, [t("errSignedOut")]) &&
      !now.session &&
      now.account.source === "cloud" &&
      now.account.notice === "expired",
    [under, now.account],
  );
  await popup.shows(t("noticeExpired"));
  const ended = seen.length;
  under = await fifth.transcribe();
  check(
    "after that nothing is sent",
    same(under, [t("errSignedOut")]) && seen.length === ended,
    seen.slice(ended),
  );

  // ---------- Signing out ----------
  await signIn();
  await chooseCloud();
  await popup.press(t("signOut"));
  now = await storedWhen("the sign-out", ({ account }) => !account.account);
  check("signing out goes back to this computer", !now.session && now.account.source === "local");
  await until("the server to hear of it", () => sessions.size === 0);
  const after = seen.length;
  under = await fifth.transcribe();
  check(
    "and a voice message stays here again",
    fromThisComputer(under) && seen.length === after,
    under,
  );
} catch (e) {
  check("the run", false, e);
} finally {
  await ctx?.close();
  server.closeAllConnections();
  server.close();
  rmSync(temp, { recursive: true, force: true });
}
console.log(process.exitCode ? "FAILED" : "all good");
