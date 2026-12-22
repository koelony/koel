/**
 * The service worker: a router. It owns the offscreen document (where the model is downloaded and
 * run, because a service worker has no WebGPU-friendly long-lived context and the popup closes) and
 * forwards every request from the popup and the content scripts to it.
 *
 * It also has the Koelony account (src/cloud/account.ts): only it reads the session, and it hands
 * that to the offscreen document with a voice message when the user has chosen Koelony Cloud.
 *
 * It also keeps the toolbar icon in step with Chrome's light or dark mode (src/shared/icon.ts): the
 * offscreen document, opened at startup for this, reports the colour scheme.
 */
import * as account from "./cloud/account";
import { read } from "./cloud/session";
import { type AccountState, SIGNED_OUT } from "./shared/account";
import { parseDevEntry, postBackgroundError, postDevEntry, watchDevErrors } from "./shared/dev-log";
import { actionIcon, type SchemeReport } from "./shared/icon";
import type {
  AccountRequest,
  CloudRequest,
  CloudResult,
  OffscreenRequest,
  Request,
  StateReport,
  TranscribeResult,
} from "./shared/messages";
import { saveModelState } from "./shared/model-state";
import { isOn, onSettingsChange } from "./shared/settings";

const OFFSCREEN_URL = "offscreen/index.html";
let creating: Promise<void> | null = null;

function ensureOffscreen(): Promise<void> {
  // Chrome can see the document in hasDocument() before its message listener is ready.
  // Route every request through the same creation promise until the document finishes loading.
  creating ??= (async () => {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.MATCH_MEDIA],
      justification:
        "Downloads the speech model and runs it on WebGPU in a worker; sends voice messages to Koelony Cloud if the user has chosen it; watches the colour scheme for the toolbar icon.",
    });
  })().finally(() => {
    creating = null;
  });
  return creating;
}

// Open the offscreen document as soon as Chrome or the extension starts, so the icon matches the
// colour scheme from the start; it stays open for the session.
chrome.runtime.onStartup.addListener(() => void ensureOffscreen());
chrome.runtime.onInstalled.addListener(() => void ensureOffscreen());

if (__KOEL_DEBUG__) {
  watchDevErrors(globalThis, (event, error) => void postBackgroundError(event, error));
  chrome.runtime.onInstalled.addListener(() => void postBackgroundError("collector-ready"));
}

void account.clearSignIn();

/**
 * Aborted when WhatsApp is turned off, and replaced only when it is on again: a message the page had
 * already sent may arrive in between.
 */
let turningOff = new AbortController();
onSettingsChange((settings) => {
  if (!isOn(settings, "whatsapp")) {
    turningOff.abort();
    account.tellJobs("cloud:cancel");
  } else if (turningOff.signal.aborted) turningOff = new AbortController();
});

/** An extension page of ours, in a tab or not. Chrome fills in the sender, so it can't be faked. */
const isOurPage = (sender: chrome.runtime.MessageSender, path = "") =>
  sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL(path));

/** To the offscreen document, which must be open. */
function forward(msg: Request | CloudRequest) {
  const forwarded: OffscreenRequest = { ...msg, target: "offscreen" };
  return chrome.runtime.sendMessage(forwarded);
}

/**
 * Keeps Chrome from stopping the service worker while Koelony Cloud works on a long voice message, or
 * the text would never reach the chat. A message that waits for its answer does that for five minutes
 * only. After that it takes a call to one of Chrome's APIs at least every 30 seconds.
 */
async function stayFor<T>(work: Promise<T>): Promise<T> {
  const calls = setInterval(() => void chrome.runtime.getPlatformInfo(), 25_000);
  try {
    return await work;
  } finally {
    clearInterval(calls);
  }
}

async function transcribe(
  msg: Extract<Request, { type: "transcribe" }>,
  turnedOff: AbortSignal,
): Promise<TranscribeResult | undefined> {
  // Nothing may wait between this and the message to the offscreen document. Signing out, or choosing
  // this computer, stops what was sent there before it. A message sent after it would still go out.
  // If storage can't be read, the message stays on this computer.
  const { session, state } = await read().catch((e) => {
    if (__KOEL_DEBUG__) void postBackgroundError("account-failed", e);
    console.warn("[Koel sw] could not read the account:", e);
    return { session: null, state: SIGNED_OUT };
  });
  // What the user clicked before choosing Koelony Cloud was for this computer, however late it is
  // its turn. A choice in the future says only that the clock was set back since. A click in the
  // future may be older than the choice, so it stays here. The second is for Chrome's processes,
  // whose clocks can differ by some milliseconds.
  const now = Date.now();
  const since = state.cloudSince > now ? 0 : state.cloudSince;
  const chosen = state.source === "cloud" && msg.clickedAt >= since && msg.clickedAt <= now + 1000;
  if (!chosen) return forward(msg);
  if (!session) return { ok: false, error: "signed-out" };
  // The stop was sent before this message, and the page has dropped it.
  if (turnedOff.aborted) return { ok: false, error: "failed" };
  const { token } = session;
  const result: CloudResult | undefined = await stayFor(
    forward({
      type: "cloud:transcribe",
      pcm16: msg.pcm16,
      seconds: msg.seconds,
      session: token,
    }),
  );
  if (result?.ok === false && result.error === "signed-out") await account.expire(token);
  else void account.refresh();
  // The user has chosen this computer meanwhile, and may have turned WhatsApp off since.
  if (result?.ok === false && result.error === "stopped")
    return turnedOff.aborted ? { ok: false, error: "failed" } : forward(msg);
  return result as TranscribeResult | undefined;
}

function answerPopup(msg: AccountRequest): Promise<AccountState> {
  switch (msg.type) {
    case "account:get":
      return account.get();
    case "account:sign-in":
      return account.signIn();
    case "account:sign-out":
      return account.signOut();
    case "account:use":
      return account.use(msg.source === "cloud" ? "cloud" : "local");
  }
}

type Incoming =
  | Request
  | AccountRequest
  | OffscreenRequest
  | StateReport
  | SchemeReport
  | { type: "koel:dev-error"; target: "debug"; entry: unknown };

chrome.runtime.onMessage.addListener((msg: Incoming, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !("type" in msg)) return false;
  if (__KOEL_DEBUG__ && msg.type === "koel:dev-error") {
    if (sender.id === chrome.runtime.id) {
      const entry = parseDevEntry(msg.entry);
      if (entry) {
        void postDevEntry(entry).then(() => sendResponse());
        return true;
      }
    }
    return false;
  }
  // A forward of ours, on its way to the offscreen document.
  if ("target" in msg) return false;
  // The content script runs next to a web page. All it may ask for is a voice message's text.
  if (!isOurPage(sender) && msg.type !== "transcribe") return false;
  switch (msg.type) {
    // The offscreen document cannot use chrome.storage; it reports here and this stores.
    case "model:state":
      void saveModelState(msg.state);
      return false;
    case "scheme":
      void chrome.action
        .setIcon({ path: actionIcon(msg.scheme) })
        .then(() => console.info(`[Koel sw] toolbar icon: ${msg.scheme}`))
        .catch((e) => {
          if (__KOEL_DEBUG__) void postBackgroundError("set-icon-failed", e);
          console.warn("[Koel sw] could not set the toolbar icon:", e);
        });
      return false;
    case "account:get":
    case "account:sign-in":
    case "account:sign-out":
    case "account:use":
      if (sender.tab || !isOurPage(sender, "popup/")) return false;
      answerPopup(msg).then(sendResponse, (e) => {
        if (__KOEL_DEBUG__) void postBackgroundError("account-failed", e);
        console.warn("[Koel sw] could not read or store the account:", e);
        sendResponse(SIGNED_OUT);
      });
      return true;
    case "transcribe":
    case "model:download":
    case "model:cancel":
    case "model:delete":
    case "model:verify": {
      const { signal } = turningOff;
      ensureOffscreen()
        .then(() => (msg.type === "transcribe" ? transcribe(msg, signal) : forward(msg)))
        .then(sendResponse)
        .catch((e) => {
          if (__KOEL_DEBUG__) void postBackgroundError("offscreen-routing-failed", e);
          console.warn("[Koel sw] could not reach the offscreen document:", e);
          sendResponse({ ok: false, error: "failed", detail: String(e) });
        });
      return true; // answers asynchronously
    }
    default:
      return false;
  }
});
