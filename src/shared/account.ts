/**
 * The Koelony account and Koelony Cloud, as every part of Koel sees them. Cloud is optional: without
 * an account nothing here runs, and voice messages stay on this computer.
 *
 * The session itself is not here on purpose. Only the service worker reads it (src/cloud/account.ts).
 */

/** Koelony Cloud's public API. */
export const CLOUD_API = "https://api.koelony.com";
/** Plans, billing and everything else about the account. */
export const ACCOUNT_SITE = "https://app.koelony.com/account";
export const PRIVACY_PAGE = "https://koelony.com/privacy/#koel";

/**
 * Koel's ID in the Chrome Web Store. Koelony Cloud accepts sign-in from this ID only, so a copy
 * loaded by hand, which gets another ID, can't sign in. A --debug build has the store's ID.
 */
export const STORE_ID = "ijmojahaplbglgmngoboblemehojbfeb";

/** Where voice messages are turned into text. "cloud" only ever comes from the user's own choice. */
export type Source = "local" | "cloud";

export type Plan = "free" | "lite";

/** Words counted by the server for the whole account, so Koel and Munia show the same numbers. */
export type Usage = {
  plan: Plan;
  /** Used this week. */
  used: number;
  /** A week's free words; 0 when the plan has no weekly limit. */
  limit: number;
  /** RFC 3339: when the week starts again. Empty when there is no weekly limit. */
  resetsAt: string;
  /** Extra words, used after the weekly ones. */
  bonus: number;
  /** Used in the last seven days. Null when Koelony Cloud can't tell. */
  recent: number | null;
};

export type Account = {
  name: string;
  email: string;
  plan: Plan;
  /** Null until it has been fetched once. */
  usage: Usage | null;
  /** The last refresh could not reach Koelony Cloud, so the numbers may be old. */
  stale: boolean;
};

/** Why nobody is signed in, when that needs saying. */
export type SignInNotice =
  /** The server ended the session. */
  | "expired"
  | "failed"
  | "offline"
  | "unavailable"
  | "too-many"
  /** This copy of Koel does not have the store's ID. */
  | "store-only"
  /** Chrome is older than 140, the first that can keep the session away from content scripts. */
  | "update-chrome";

/** What the popup draws. It never holds the session. */
export type AccountState = {
  source: Source;
  /** When the user chose Koelony Cloud (Date.now()). What they clicked before that stays here. */
  cloudSince: number;
  account: Account | null;
  /** Google's window is open. */
  signingIn: boolean;
  /** Sign-in has just finished and the user has not chosen yet: the popup offers Cloud. */
  offerCloud: boolean;
  notice: SignInNotice | null;
};

export const SIGNED_OUT: AccountState = {
  source: "local",
  cloudSince: 0,
  account: null,
  signingIn: false,
  offerCloud: false,
  notice: null,
};

/** chrome.storage.local key of the stored AccountState. */
export const ACCOUNT_KEY = "account";

/** Free words left this week, before bonus words. */
export function wordsLeft(usage: Usage): number {
  return Math.max(0, usage.limit - usage.used);
}

/** Whether Koelony Cloud will refuse the next voice message. */
export function outOfWords(usage: Usage): boolean {
  return usage.limit > 0 && wordsLeft(usage) === 0 && usage.bonus <= 0;
}

/**
 * "Mon 29 Dec, 00:00" for a reset time. In Hong Kong time, as in Munia: the week starts at midnight
 * on Monday there. `lang` is the copy's language (the htmlLang message). Empty for a bad date.
 */
export function formatReset(resetsAt: string | undefined, lang: string): string {
  const time = Date.parse(resetsAt ?? "");
  if (!Number.isFinite(time)) return "";
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Hong_Kong",
  }).format(time);
}
