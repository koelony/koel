/**
 * The Koelony account, in the service worker: signing in and out, the choice between this computer
 * and Koelony Cloud, and the numbers the popup shows. Without an account nothing here makes a
 * request, except to sign in.
 *
 * An answer from Koelony Cloud can come after the user signed out, or after another account signed
 * in. So each one is stored only while the session it belongs to is still the stored one.
 */
import {
  type Account,
  type AccountState,
  SIGNED_OUT,
  type SignInNotice,
  type Source,
  STORE_ID,
} from "../shared/account";
import { warn } from "../shared/log";
import type { OffscreenRequest } from "../shared/messages";
import * as api from "./api";
import { closeToContentScripts, read, type Stored, update } from "./session";

const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth";

/** The sign-in that is running. Signing out aborts it. */
let signingIn: AbortController | null = null;

/** The refreshes on their way, by session: whoever asks meanwhile shares them. */
const refreshing = new Map<string, Promise<void>>();

/** Why a sign-in stopped. Null when the user closed Google's window: that needs no words. */
class Stopped extends Error {
  constructor(readonly notice: SignInNotice | null) {
    super(notice ?? "closed");
  }
}

/** For when the service worker starts: a sign-in that ran in the one before it is gone. */
export function clearSignIn(): Promise<unknown> {
  return update((now) =>
    now.state.signingIn ? { ...now, state: { ...now.state, signingIn: false } } : null,
  );
}

/** What is stored, at once. The popup hears from chrome.storage what the refresh changes. */
export async function get(): Promise<AccountState> {
  const { state } = await read();
  void refresh();
  return state;
}

/** The user's answer to where voice messages are turned into text. */
export async function use(source: Source): Promise<AccountState> {
  try {
    const { after } = await update((now) => {
      if (source === "cloud" && !now.session) return null;
      const { state } = now;
      const isNew = source === "cloud" && state.source !== "cloud";
      const cloudSince = isNew ? Date.now() : state.cloudSince;
      return { ...now, state: { ...state, source, cloudSince, offerCloud: false, notice: null } };
    });
    return after.state;
  } finally {
    // Also when Chrome can't store the choice, say because the disk is full.
    if (source === "local") tellJobs("cloud:stop");
  }
}

/** Gets the name, the plan and the words again. Does nothing without an account. */
export async function refresh(): Promise<void> {
  const { session } = await read();
  if (!session) return;
  const { token } = session;
  let done = refreshing.get(token);
  if (!done) {
    done = fetchAccount(token).finally(() => refreshing.delete(token));
    refreshing.set(token, done);
  }
  return done;
}

async function fetchAccount(token: string): Promise<void> {
  const store = (change: (account: Account | null) => Account | null) =>
    update((now) =>
      now.session?.token === token
        ? { ...now, state: { ...now.state, account: change(now.state.account) } }
        : null,
    );
  try {
    const [who, usage] = await Promise.all([api.getSession(token), api.getUsage(token)]);
    await store(() => ({ ...who, usage, stale: false }));
  } catch (e) {
    if (e instanceof api.CloudError && e.status === 401) await expire(token);
    else await store((account) => account && { ...account, stale: true });
  }
}

/** Koelony Cloud refused this session. The user's choice stays, so nothing changes silently. */
export async function expire(token: string): Promise<void> {
  const { before, after } = await update((now) =>
    now.session?.token === token
      ? {
          session: null,
          state: {
            ...SIGNED_OUT,
            source: now.state.source,
            cloudSince: now.state.cloudSince,
            notice: "expired",
          },
        }
      : null,
  );
  if (after !== before) tellJobs("cloud:forget");
}

/** Signed out here first, whether or not Koelony Cloud can be reached. */
export async function signOut(): Promise<AccountState> {
  signingIn?.abort();
  signingIn = null;
  let token: string | undefined;
  try {
    const { after } = await update(({ session }) => {
      token = session?.token;
      return { session: null, state: SIGNED_OUT };
    });
    return after.state;
  } finally {
    // Also when Chrome can't store it, say because the disk is full.
    tellJobs("cloud:forget");
    if (token) end(token);
  }
}

function end(token: string): void {
  void api.endSession(token).catch(() => {});
}

/** Stops what the offscreen document is doing for the account. */
export function tellJobs(type: "cloud:stop" | "cloud:forget" | "cloud:cancel"): void {
  const message: OffscreenRequest = { type, target: "offscreen" };
  // Nobody hears it when the document isn't open, and then there is nothing to stop.
  void chrome.runtime.sendMessage(message).catch(() => {});
}

/** One at a time. Answers when it is over, or at once when one is already running. */
export async function signIn(): Promise<AccountState> {
  if (!signingIn) {
    const mine = new AbortController();
    signingIn = mine;
    await runSignIn(mine.signal).finally(() => {
      if (signingIn === mine) signingIn = null;
    });
  }
  return (await read()).state;
}

async function runSignIn(signedOut: AbortSignal): Promise<void> {
  // After a sign-out, nothing this still has to say counts.
  const store = (change: (now: Stored) => Stored) =>
    update((now) => (signedOut.aborted || now.session ? null : change(now)));
  try {
    if (chrome.runtime.id !== STORE_ID) throw new Stopped("store-only");
    // This is the check for Chrome's version too. It comes before anything is sent.
    await closeToContentScripts().catch(() => {
      throw new Stopped("update-chrome");
    });
    const started = await store((now) => ({
      ...now,
      state: { ...now.state, signingIn: true, notice: null },
    }));
    if (started.after === started.before) return;

    const { session, name, email } = await askGoogle(signedOut);
    // Koelony Cloud is each account's own choice. This may not be the one that chose it before.
    const { after } = await store(() => ({
      session,
      state: {
        ...SIGNED_OUT,
        account: { name, email, plan: "free", usage: null, stale: false },
        offerCloud: true,
      },
    }));
    // The user signed out while Koelony Cloud was answering: don't leave a session behind there.
    if (after.session !== session) end(session.token);
    else await refresh();
  } catch (e) {
    if (signedOut.aborted) return;
    const notice = noticeFor(e);
    if (notice) warn("sw", `sign-in: ${notice}`, e instanceof api.CloudError ? e.status : "");
    await store((now) => ({ ...now, state: { ...now.state, signingIn: false, notice } }));
  }
}

function noticeFor(e: unknown): SignInNotice | null {
  if (e instanceof Stopped) return e.notice;
  if (!(e instanceof api.CloudError)) return "failed";
  if (e.status === 0) return "offline";
  if (e.status === 429) return "too-many";
  return e.status === 404 || e.status >= 500 ? "unavailable" : "failed";
}

/** The OAuth code flow with PKCE. Koelony Cloud exchanges the code, so Koel sees no Google token. */
async function askGoogle(signedOut: AbortSignal) {
  const { nonce, clientId } = await api.beginGoogleSignIn();
  signedOut.throwIfAborted();
  const state = random();
  const codeVerifier = random();
  const challenge = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  const redirectUri = chrome.identity.getRedirectURL();
  const request = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    state,
    nonce,
    code_challenge: base64url(new Uint8Array(challenge)),
    code_challenge_method: "S256",
  });
  const url = await openWindow(`${GOOGLE}?${request}`);
  signedOut.throwIfAborted();
  const answer = new URL(url).searchParams;
  if (answer.get("state") !== state) throw new Stopped("failed");
  if (answer.get("error") === "access_denied") throw new Stopped(null);
  const code = answer.get("code");
  if (!code) throw new Stopped("failed");
  return api.signInWithGoogle(nonce, { code, codeVerifier, redirectUri });
}

/** Google's window, until it reaches Koel's redirect address, which Chrome never loads. */
async function openWindow(url: string): Promise<string> {
  try {
    return (await chrome.identity.launchWebAuthFlow({ url, interactive: true })) ?? "";
  } catch (e) {
    // Chrome has only words for the reason. This is also the one for a closed window.
    const reason = String(e);
    if (reason.includes("did not approve")) throw new Stopped(null);
    throw new Stopped(reason.includes("load") ? "offline" : "failed");
  }
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
