/**
 * A Chrome and a Koelony Cloud in memory, for the tests of the account and of Cloud transcription.
 * `calls` has everything that happened, in order: storage writes, messages, windows and requests.
 */
import { join } from "node:path";
import { inspect } from "node:util";
import { STORE_ID } from "../src/shared/account";

export const TOKEN = "5e55".repeat(16);
export const NAME = "Chan Siu Ming";
export const EMAIL = "siu.ming@example.com";
export const CODE = "4/0-google-code";
export const NONCE = "0ce1".repeat(16);
export const CLIENT = "koel-test.apps.googleusercontent.com";
export const RESET = "2026-12-27T16:00:00.000Z";

const PAGES = `chrome-extension://${STORE_ID}`;
export const SENDERS = {
  serviceWorker: { id: STORE_ID, url: `${PAGES}/background.js` },
  popup: { id: STORE_ID, url: `${PAGES}/popup/index.html` },
  popupInTab: { id: STORE_ID, url: `${PAGES}/popup/index.html`, tab: { id: 1 } },
  offscreen: { id: STORE_ID, url: `${PAGES}/offscreen/index.html` },
  whatsapp: { id: STORE_ID, url: "https://web.whatsapp.com/", tab: { id: 2 } },
};

/** Lets everything that is ready to go on do so. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** Waits for something that is about to happen. */
export async function until(happened: () => unknown): Promise<void> {
  const end = performance.now() + 4000;
  while (!happened()) {
    if (performance.now() > end) throw new Error(`never happened: ${happened}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Speech in parts of so many seconds, with a short pause between two. Each part is louder than the
 * one before, which is how the Koelony Cloud below tells them apart.
 */
export function speech(...parts: number[]): Int16Array {
  const pause = new Array(0.4 * 16000).fill(0);
  return Int16Array.from(
    parts.flatMap((seconds, i) => [
      ...(i ? pause : []),
      ...Array.from({ length: seconds * 16000 }, (_, at) => (at % 2 ? 1000 : -1000) * (i + 1)),
    ]),
  );
}

export const base64 = (pcm: Int16Array) =>
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64");

/** Which part of `speech` a WAV file holds: 1 for the first. */
export function partIn(wav: Uint8Array): number {
  const pcm = new Int16Array(wav.slice(44).buffer);
  return pcm.reduce((most, sample) => Math.max(most, sample), 0) / 1000;
}

export type Asked = {
  path: string;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: a request's JSON, as each test expects it.
  json: any;
  bytes: Uint8Array;
  init: RequestInit;
};
type Answer = Response | Error | Promise<Response>;

export const json = (value: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(value, { status, headers });

const session = { username: "u1", expiresAt: "2027-01-21T00:00:00Z", displayName: NAME };
export const usage = {
  plan: "free",
  week_used: 120,
  limit: 2000,
  resets_at: RESET,
  credit_balance: 30,
  next_expiry: null,
  recent_words: 150,
};

const ANSWERS: Record<string, (asked: Asked) => Answer> = {
  BeginGoogleSignIn: () => json({ nonce: NONCE, googleClientId: CLIENT }),
  SignInWithGoogle: () => json({ ...session, token: TOKEN, email: EMAIL }),
  GetSession: () => json({ ...session, email: EMAIL, plan: "free" }),
  SignOut: () => json({}),
  current: () => json(usage),
  host: ({ bytes }) => new Response(`\u7b2c${partIn(bytes)}\u6bb5`),
};

type Message = Record<string, unknown>;
type Listener = (msg: unknown, sender: unknown, reply: (answer?: unknown) => void) => unknown;

/** Chrome's messages: JSON, and undefined when nobody answers. */
function deliver(listeners: Listener[], msg: unknown, sender: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!listeners.length) reject(new Error("Could not establish connection."));
    const copy = JSON.parse(JSON.stringify(msg));
    const answers = listeners.map((listener) =>
      listener(copy, sender, (answer) => resolve(answer && JSON.parse(JSON.stringify(answer)))),
    );
    if (!answers.includes(true)) resolve(undefined);
  });
}

const compiled = new Map<string, Promise<string>>();

/** Runs one of Koel's scripts from its first line, as Chrome does, with these globals. */
async function run(entry: string, globals: Record<string, unknown>): Promise<void> {
  let code = compiled.get(entry);
  if (!code) {
    code = Bun.build({
      entrypoints: [join(import.meta.dir, "../src", entry)],
      format: "iife",
      define: { "import.meta.url": '"https://koel.test/"' },
    }).then((built) => built.outputs[0].text());
    compiled.set(entry, code);
  }
  new Function(...Object.keys(globals), await code)(...Object.values(globals));
}

export function fakes() {
  const calls: string[] = [];
  /** Everything written to the console, and everything the collector of a --debug build got. */
  const printed: string[] = [];
  const asked: Asked[] = [];
  const sent: Message[] = [];
  const stored: Record<string, unknown> = {};
  const listeners: Listener[] = [];
  const startup: (() => void)[] = [];
  const changed: ((changes: object, area: string) => void)[] = [];
  const print = (...args: unknown[]) => void printed.push(inspect(args));
  /** What the next requests to a method get, first one first; then its usual answer. */
  const next: Record<string, ((asked: Asked) => Answer)[]> = {};

  const fake = {
    calls,
    printed,
    asked,
    sent,
    stored,
    startup,
    console: { log: print, info: print, warn: print, error: print },
    /** Starts the service worker. A second time: Chrome stopped it and starts it again. */
    async start(debug = false): Promise<void> {
      listeners.length = 0;
      changed.length = 0;
      const { chrome, console, fetch } = fake;
      await run("background.ts", { chrome, console, fetch, __KOEL_DEBUG__: debug });
    },
    /** Opens the real offscreen document. Until then nobody hears the service worker. */
    async openOffscreen(debug = false): Promise<void> {
      const heard: Listener[] = [];
      const { console, fetch } = fake;
      await run("offscreen/offscreen.ts", {
        // All that an offscreen document gets.
        chrome: {
          runtime: {
            id: STORE_ID,
            sendMessage: (msg: unknown) => deliver(listeners, msg, SENDERS.offscreen),
            onMessage: { addListener: (listener: Listener) => heard.push(listener) },
          },
        },
        console,
        fetch,
        window: new EventTarget(),
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        setInterval() {},
        __KOEL_DEBUG__: debug,
      });
      fake.offscreen = (msg, sender = SENDERS.serviceWorker) => deliver(heard, msg, sender);
    },
    /** Requests to one method, by the last part of its address. */
    to: (method: string) => asked.filter((a) => a.path.endsWith(`/${method}`)),
    answer(method: string, ...answers: ((asked: Asked) => Answer)[]) {
      next[method] = [...(next[method] ?? []), ...answers];
    },
    /** The next request to `method` waits until the returned function is called. */
    hold(method: string, answer = ANSWERS[method]): () => void {
      let go = () => {};
      const wait = new Promise<void>((resolve) => {
        go = resolve;
      });
      fake.answer(method, async (a) => {
        await wait;
        const value = await answer(a);
        if (value instanceof Error) throw value;
        return value;
      });
      return go;
    },
    accessLevel: async (): Promise<void> => {},
    /** Google's window: gets its address, answers with the one it ends on. */
    google: async (url: URL): Promise<string> =>
      `${url.searchParams.get("redirect_uri")}?state=${url.searchParams.get("state")}&code=${encodeURIComponent(CODE)}`,
    offscreen: (msg: Message, sender: unknown = SENDERS.serviceWorker) => deliver([], msg, sender),
    /** Signed in, as an earlier start of the service worker left it. */
    signedIn(token = TOKEN, state: object = {}) {
      stored.session = { token };
      stored.account = {
        source: "cloud",
        account: { name: NAME, email: EMAIL, plan: "free", usage: null, stale: false },
        signingIn: false,
        offerCloud: false,
        notice: null,
        ...state,
      };
    },
    /** The user turns WhatsApp on or off in the popup. */
    turnWhatsApp(on: boolean): void {
      const newValue = { apps: { whatsapp: on } };
      for (const listener of changed) listener({ settings: { newValue } }, "sync");
    },
    /** What the service worker answers to a message; undefined when it doesn't. */
    message: (msg: unknown, sender: unknown) => deliver(listeners, msg, sender),
    fetch: async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
      const url = new URL(String(input));
      if (url.hostname === "127.0.0.1") {
        printed.push(String(init.body));
        return new Response();
      }
      if (url.origin !== "https://api.koelony.com") throw new Error(`unexpected ${url.origin}`);
      init.signal?.throwIfAborted();
      const body = init.body;
      const a: Asked = {
        path: url.pathname,
        headers: new Headers(init.headers),
        json: typeof body === "string" ? JSON.parse(body) : undefined,
        bytes: body instanceof Uint8Array ? body : new Uint8Array(),
        init,
      };
      const method = url.pathname.split("/").at(-1) ?? "";
      asked.push(a);
      calls.push(`fetch ${method}`);
      const stopped = new Promise<never>((_, reject) =>
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      );
      const answer = await Promise.race([(next[method]?.shift() ?? ANSWERS[method])(a), stopped]);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    chrome: {
      runtime: {
        id: STORE_ID,
        getURL: (path: string) => `${PAGES}/${path}`,
        getPlatformInfo: async () => void calls.push("getPlatformInfo"),
        sendMessage: (msg: Message) => {
          sent.push(msg);
          calls.push(`send ${msg.type}`);
          return fake.offscreen(msg);
        },
        onMessage: { addListener: (f: Listener) => listeners.push(f) },
        onStartup: { addListener: (f: () => void) => startup.push(f) },
        onInstalled: { addListener: (f: () => void) => startup.push(f) },
      },
      storage: {
        onChanged: { addListener: (f: (typeof changed)[number]) => changed.push(f) },
        local: {
          get: async (keys: string | string[]) => {
            await new Promise((resolve) => setImmediate(resolve));
            const found = [keys].flat().filter((key) => key in stored);
            return structuredClone(Object.fromEntries(found.map((key) => [key, stored[key]])));
          },
          set: async (values: Record<string, unknown>) => {
            await new Promise((resolve) => setImmediate(resolve));
            Object.assign(stored, structuredClone(values));
            calls.push(`store ${Object.keys(values)}${values.session ? " with a session" : ""}`);
          },
          setAccessLevel: async (options: { accessLevel: string }) => {
            await fake.accessLevel();
            calls.push(`access ${options.accessLevel}`);
          },
        },
      },
      identity: {
        getRedirectURL: () => `https://${STORE_ID}.chromiumapp.org/`,
        launchWebAuthFlow: async (options: { url: string; interactive: boolean }) => {
          calls.push(`window ${options.interactive}`);
          return fake.google(new URL(options.url));
        },
      },
      offscreen: {
        Reason: { WORKERS: "WORKERS", MATCH_MEDIA: "MATCH_MEDIA" },
        hasDocument: async () => true,
        createDocument: async () => {},
      },
      action: { setIcon: async () => {} },
    },
  };
  return fake;
}

/** Puts the fakes in place of the browser's own; the returned function takes them away again. */
export function install(fake: ReturnType<typeof fakes>, debug = false): () => void {
  const names = ["chrome", "fetch", "__KOEL_DEBUG__"] as const;
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  Object.assign(globalThis, { chrome: fake.chrome, fetch: fake.fetch, __KOEL_DEBUG__: debug });
  const { log, info, warn, error } = console;
  Object.assign(console, fake.console);
  return () => {
    Object.assign(console, { log, info, warn, error });
    for (const [i, name] of names.entries()) {
      const was = before[i];
      if (was) Object.defineProperty(globalThis, name, was);
      else Reflect.deleteProperty(globalThis, name);
    }
  };
}
