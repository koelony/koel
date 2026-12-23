/**
 * Turns a voice message into text with Koelony Cloud, piece by piece. This is in the offscreen
 * document because a service worker may stop at any time.
 *
 * Koelony Cloud counts a piece's words when it answers. So a piece is sent again only after an answer
 * that says it was not taken, and the text of finished pieces is kept, in memory only: trying again
 * sends just the rest. It is kept for a while after the message is done too: if the page was reloaded
 * meanwhile, the text never reached the chat.
 */
import { CloudError, transcribePiece } from "../cloud/api";
import { joinTexts, splitAtPauses, wavFile } from "../cloud/pieces";
import { reportDevError } from "../shared/dev-log";
import { log, warn } from "../shared/log";
import type {
  CloudRequest,
  CloudResult,
  TranscribeError,
  TranscribeResult,
} from "../shared/messages";
import { pcm16FromBase64 } from "../shared/pcm";
import { createQueue } from "../shared/queue";

type Job = Extract<CloudRequest, { type: "cloud:transcribe" }>;

/** How long one piece waits, in all, for Koelony Cloud to have room. Its limits are per minute. */
const PATIENCE_S = 75;
const DEFAULT_WAIT_S = 2;
/** Pieces to keep the text of: more than an hour of speech. */
const KEEP = 200;
/** How long the text of a finished message is kept. */
const KEEP_DONE_MS = 10 * 60_000;

const inOrder = createQueue();
let running = new AbortController();
const kept = new Map<string, string>();

/** One message at a time: an account can have only two requests running, and Munia may need one. */
export function transcribeInCloud(job: Job): Promise<CloudResult> {
  const { signal } = running;
  return inOrder(() => run(job, signal));
}

/** Ends the message that is running and those that wait, with this as their answer. */
export function stopCloud(why: "stopped" | "signed-out" | "failed" = "stopped"): void {
  running.abort(why);
  running = new AbortController();
}

/** The user signed out: stops everything and keeps nothing. */
export function forgetCloud(): void {
  stopCloud("signed-out");
  kept.clear();
}

async function run({ pcm16, session }: Job, stopped: AbortSignal): Promise<CloudResult> {
  const started = performance.now();
  const pcm = pcm16FromBase64(pcm16);
  const pieces = splitAtPauses(pcm);
  const names = await Promise.all(pieces.map((piece) => nameOf(piece, session)));
  const texts: string[] = [];
  for (const [i, piece] of pieces.entries()) {
    let patience = PATIENCE_S;
    let backoff = DEFAULT_WAIT_S;
    let text = kept.get(names[i]);
    while (text === undefined) {
      const answer = await transcribePiece(wavFile(piece), session, stopped).catch(asCloudError);
      if (stopped.aborted)
        return stopped.reason === "stopped"
          ? { ok: false, error: "stopped" }
          : failure(stopped.reason, texts);
      if (typeof answer === "string") {
        text = answer.trim();
        keep(names[i], text);
        break;
      }
      const full = answer.status === 429 || answer.busy;
      // Every "busy" uses up one of the account's requests for the minute, so ask less each time.
      const wait = Math.max(answer.busy ? backoff : 1, answer.retryAfter ?? DEFAULT_WAIT_S);
      if (!full || wait > patience) {
        const error = reasonFor(answer);
        warn("offscreen", `cloud: piece ${i + 1} of ${pieces.length}: ${answer.message}`);
        if (__KOEL_DEBUG__) void reportDevError("offscreen", `cloud:${error}`, answer);
        return failure(error, texts, answer);
      }
      patience -= wait;
      if (answer.busy) backoff *= 2;
      await pause(wait, stopped);
    }
    texts.push(text);
  }
  setTimeout(() => {
    for (const name of names) kept.delete(name);
  }, KEEP_DONE_MS);
  const seconds = pcm.length / 16000;
  const took = (performance.now() - started) / 1000;
  log(
    "offscreen",
    `cloud: ${seconds.toFixed(1)} s of audio, ${pieces.length} pieces, in ${took.toFixed(1)} s`,
  );
  return { ok: true, text: joinTexts(texts), seconds, backend: "cloud" };
}

const asCloudError = (e: unknown) => (e instanceof CloudError ? e : new CloudError(0));

function failure(error: TranscribeError, texts: string[], answer?: CloudError): TranscribeResult {
  const partial = joinTexts(texts);
  return {
    ok: false,
    error,
    ...(answer && { detail: answer.message }),
    ...(answer?.resetsAt && { resetsAt: answer.resetsAt }),
    ...(partial && { partial }),
  };
}

function reasonFor({ status, busy, timedOut }: CloudError): TranscribeError {
  switch (status) {
    case 0:
      return timedOut ? "cloud-busy" : "offline";
    case 400:
    case 413:
    case 422:
      return "failed";
    case 401:
      return "signed-out";
    case 402:
      return "no-words";
    case 429:
      return "rate-limited";
    default:
      return busy ? "cloud-busy" : "cloud-unavailable";
  }
}

/** A name for a piece in one session that gives away neither. */
async function nameOf(piece: Int16Array, session: string): Promise<string> {
  const both = await new Blob([session, piece as Int16Array<ArrayBuffer>]).arrayBuffer();
  return String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", both)));
}

function keep(name: string, text: string): void {
  kept.set(name, text);
  // A Map lists its oldest first.
  for (const oldest of kept.keys()) {
    if (kept.size <= KEEP) break;
    kept.delete(oldest);
  }
}

/** Ends early when the message is stopped. */
function pause(seconds: number, stopped: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      stopped.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, seconds * 1000);
    stopped.addEventListener("abort", end);
  });
}
