/**
 * What Koel keeps of the account, in chrome.storage.local: the session, which only
 * src/cloud/account.ts reads, and the AccountState, which the popup draws.
 */
import { ACCOUNT_KEY, type AccountState, SIGNED_OUT } from "../shared/account";
import { createQueue } from "../shared/queue";

const SESSION_KEY = "session";

export type Session = { token: string };
export type Stored = { session: Session | null; state: AccountState };

const inOrder = createQueue();

/**
 * Reads what is stored and, unless `change` returns null, stores its result. One call at a time, so
 * `change` always sees the latest: an answer that comes late finds out here that the user has signed
 * out or that the session is another one.
 */
export function update(
  change: (now: Stored) => Stored | null,
): Promise<{ before: Stored; after: Stored }> {
  return inOrder(async () => {
    const got = await chrome.storage.local.get([SESSION_KEY, ACCOUNT_KEY]);
    const before: Stored = {
      session: (got[SESSION_KEY] as Session | undefined) ?? null,
      state: { ...SIGNED_OUT, ...(got[ACCOUNT_KEY] as AccountState | undefined) },
    };
    const after = change(before);
    if (!after) return { before, after: before };
    // One write for both, so they can't disagree.
    await chrome.storage.local.set({ [SESSION_KEY]: after.session, [ACCOUNT_KEY]: after.state });
    return { before, after };
  });
}

/** What is stored, after every change that was asked for before. */
export const read = async (): Promise<Stored> => (await update(() => null)).after;

/**
 * Content scripts can read chrome.storage.local unless told otherwise. This must succeed before a
 * session is stored; it fails before Chrome 140. Chrome remembers it.
 */
export async function closeToContentScripts(): Promise<void> {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
}
