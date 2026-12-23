/**
 * The six requests Koel makes to Koelony Cloud. Every failure is a CloudError, which holds a status
 * and never what was sent or answered, so it is safe to log.
 */
import { CLOUD_API, type Plan, type Usage } from "../shared/account";

const ACCOUNT_TIMEOUT_MS = 20_000;
/** As in Munia: Koelony Cloud can hold a piece this long when it is busy. */
const PIECE_TIMEOUT_MS = 110_000;

export class CloudError extends Error {
  override name = "CloudError";
  /** "busy" is worth another try soon; any other 503 is not. */
  busy = false;
  /** No answer came in time: more likely a slow Koelony Cloud than no connection. */
  timedOut = false;
  /** Seconds Koelony Cloud asks to wait. */
  retryAfter: number | undefined;
  /** With 402: when the free words reset, RFC 3339. */
  resetsAt: string | undefined;

  constructor(
    /** The HTTP status, or 0 when no answer came. */
    readonly status: number,
  ) {
    super(status ? `Koelony Cloud answered ${status}` : "No answer from Koelony Cloud");
  }
}

/** The status for an answer that is not from the API, such as a proxy's own page. */
const BAD_GATEWAY = 502;

type Json = Record<string, unknown>;

function parse(body: string): Json {
  try {
    const value: unknown = JSON.parse(body);
    if (value && typeof value === "object") return value as Json;
  } catch {
    // JSON.parse quotes the text in its error, and that may be a session.
  }
  throw new CloudError(BAD_GATEWAY);
}

function refusal(response: Response, body: string): CloudError {
  const error = new CloudError(response.status);
  const seconds = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
  if (seconds >= 0) error.retryAfter = seconds;
  try {
    const answer = parse(body);
    error.busy = answer.error === "busy";
    if (typeof answer.resets_at === "string") error.resetsAt = answer.resets_at;
  } catch {
    // The status says enough.
  }
  return error;
}

async function ask(path: string, init: RequestInit, session?: string): Promise<string> {
  try {
    const headers = new Headers(init.headers);
    if (session) headers.set("authorization", `Bearer ${session}`);
    const response = await fetch(CLOUD_API + path, {
      ...init,
      headers,
      credentials: "omit",
      redirect: "error",
    });
    const body = await response.text();
    if (response.ok) return body;
    throw refusal(response, body);
  } catch (e) {
    if (e instanceof CloudError) throw e;
    const error = new CloudError(0);
    error.timedOut = e instanceof DOMException && e.name === "TimeoutError";
    throw error;
  }
}

async function auth(method: string, request: Json, session?: string): Promise<Json> {
  const body = await ask(
    `/koel.cloud.v1.AuthService/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "connect-protocol-version": "1" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
    },
    session,
  );
  return parse(body);
}

/** Fields with an empty value are left out of an answer. */
const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) => (typeof value === "number" ? value : 0);
const plan = (value: unknown): Plan => (value === "lite" ? "lite" : "free");

/** For what Koel can't do without. */
function need(value: unknown): string {
  if (typeof value !== "string" || !value) throw new CloudError(BAD_GATEWAY);
  return value;
}

/** The nonce for one sign-in, and the ID that Google knows Koel by. */
export async function beginGoogleSignIn(): Promise<{ nonce: string; clientId: string }> {
  const answer = await auth("BeginGoogleSignIn", {});
  return { nonce: need(answer.nonce), clientId: need(answer.googleClientId) };
}

export type GoogleCode = { code: string; codeVerifier: string; redirectUri: string };

export async function signInWithGoogle(nonce: string, google: GoogleCode) {
  const answer = await auth("SignInWithGoogle", { nonce, ...google });
  return {
    session: { token: need(answer.token) },
    name: text(answer.displayName),
    email: text(answer.email),
  };
}

export async function getSession(session: string) {
  const answer = await auth("GetSession", {}, session);
  return { name: text(answer.displayName), email: text(answer.email), plan: plan(answer.plan) };
}

export async function endSession(session: string): Promise<void> {
  await auth("SignOut", {}, session);
}

export async function getUsage(session: string): Promise<Usage> {
  const signal = AbortSignal.timeout(ACCOUNT_TIMEOUT_MS);
  const answer = parse(await ask("/usage/current", { signal }, session));
  // Without the limit the popup would say that there is none.
  if (typeof answer.limit !== "number") throw new CloudError(BAD_GATEWAY);
  // Every answer has the free limit in it, whatever the plan. It holds for the free plan only.
  const limited = plan(answer.plan) === "free";
  return {
    plan: plan(answer.plan),
    used: count(answer.week_used),
    limit: limited ? answer.limit : 0,
    resetsAt: limited ? text(answer.resets_at) : "",
    bonus: count(answer.credit_balance),
    recent: typeof answer.recent_words === "number" ? answer.recent_words : null,
  };
}

/** The text of up to 30 seconds of speech. Koelony Cloud counts its words when it answers. */
export function transcribePiece(
  wav: Uint8Array<ArrayBuffer>,
  session: string,
  stopped: AbortSignal,
): Promise<string> {
  return ask(
    "/inference/v1/host",
    {
      method: "POST",
      headers: { "content-type": "audio/wav" },
      body: wav,
      signal: AbortSignal.any([stopped, AbortSignal.timeout(PIECE_TIMEOUT_MS)]),
    },
    session,
  );
}
