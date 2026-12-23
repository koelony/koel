import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { DICTS, fromDict, type MessageKey, type UiLocale } from "../src/i18n";
import type { PopupDeps, WebGpuState } from "../src/popup/deps";
import {
  ACCOUNT_SITE,
  type Account,
  type AccountState,
  formatReset,
  PRIVACY_PAGE,
  SIGNED_OUT,
  type SignInNotice,
  type Usage,
} from "../src/shared/account";
import { MODEL, type ModelState } from "../src/shared/model";
import { DEFAULTS } from "../src/shared/settings";

// React needs a page before it is imported. Other test files bring their own.
const win = new Window();
const before = { window: globalThis.window, document: globalThis.document };
Object.assign(globalThis, {
  window: win,
  document: win.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
afterAll(() => Object.assign(globalThis, before));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Popup } = await import("../src/popup/Popup");

const RESET = "2031-12-28T16:00:00Z"; // Monday 29 December, 00:00 in Hong Kong
const RESET_EN = formatReset(RESET, "en");
const USAGE: Usage = {
  plan: "free",
  used: 766,
  limit: 2000,
  resetsAt: RESET,
  bonus: 0,
  recent: 912,
};
const FREE: Account = {
  name: "Chan Tai Man",
  email: "taiman@example.com",
  plan: "free",
  usage: USAGE,
  stale: false,
};
const free = (usage: Partial<Usage>, stale = false): Account => ({
  ...FREE,
  usage: { ...USAGE, ...usage },
  stale,
});

type Setup = {
  account?: Partial<AccountState>;
  model?: ModelState;
  gpu?: WebGpuState;
  locale?: UiLocale;
  load?: PopupDeps["account"]["load"];
};

let close = () => {};
afterEach(() => close());

/** Opens the popup; `calls` is what it asked the service worker about the account and the model. */
async function open({
  account = {},
  model = { status: "absent" },
  gpu = { status: "ok" },
  locale = "en",
  load = async () => ({ ...SIGNED_OUT, ...account }),
}: Setup = {}) {
  const calls: string[] = [];
  const t = fromDict(DICTS[locale]);
  let onAccount = (_: AccountState) => {};
  const deps: PopupDeps = {
    t,
    locale: locale === "en" ? "en" : "zh-hk",
    version: "1.2.3",
    settings: { load: async () => DEFAULTS, setApp: async () => {}, onChange: () => () => {} },
    model: {
      load: async () => model,
      onChange: () => () => {},
      download: () => calls.push("download"),
      cancel: () => calls.push("cancel"),
      remove: () => calls.push("remove"),
    },
    account: {
      load,
      onChange: (cb) => {
        onAccount = cb;
        return () => {};
      },
      signIn: () => calls.push("sign-in"),
      signOut: () => calls.push("sign-out"),
      use: (source) => calls.push(`use ${source}`),
    },
    webgpu: async () => gpu,
  };
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  close = () => act(() => root.unmount());
  await act(async () => root.render(<Popup deps={deps} />));

  const all = <E extends HTMLElement>(selector: string) => [...page.querySelectorAll<E>(selector)];
  const named = <E extends HTMLElement>(selector: string, key: MessageKey) =>
    all<E>(selector).find((el) => el.textContent === t(key));
  const radio = (key: MessageKey) =>
    all<HTMLInputElement>('input[type="radio"]').find(
      (el) =>
        document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent === t(key),
    ) as HTMLInputElement;
  return {
    calls,
    t,
    page,
    radio,
    button: (key: MessageKey) => named<HTMLButtonElement>("button", key),
    link: (key: MessageKey) => named<HTMLAnchorElement>("a", key),
    click: (el: HTMLElement | undefined) => act(async () => el?.click()),
    /** What the service worker stored. */
    change: (state: Partial<AccountState>) =>
      act(async () => onAccount({ ...SIGNED_OUT, ...state })),
    says: (key: MessageKey, subs?: string[]) => page.textContent?.includes(t(key, subs)) ?? false,
    asks: () => page.textContent?.includes(t("cloudConsent")) ?? false,
    /** Whether there is a button or a link with this label. */
    offers: (key: MessageKey) => named("button, a", key) !== undefined,
    /** The words left as a screen reader hears them; empty without a meter. */
    meter: () =>
      all("meter")
        .map((el) => ["aria-label", "value", "max"].map((name) => el.getAttribute(name)))
        .map(([label, value, max]) => `${label}: ${value} of ${max}`)
        .join(),
    /** The solid red buttons. */
    red: () => all("button, a").filter((el) => /(^| )bg-btn-red( |$)/.test(el.className)),
  };
}

// ---------------- the choice ----------------

test("signed out, Koel works on this computer and asks nothing", async () => {
  const p = await open();
  expect(p.radio("sourceLocal").checked).toBe(true);
  expect(p.radio("sourceCloud").checked).toBe(false);
  expect(p.asks()).toBe(false);
  expect(p.offers("signInGoogle")).toBe(false);
  expect(p.offers("signOut")).toBe(false);
  expect(p.red().map((el) => el.textContent)).toEqual([p.t("downloadModel")]);
  expect(p.calls).toEqual([]);
});

test("the choice is a real radio group: named, with each label and hint tied to its radio", async () => {
  const p = await open();
  const group = p.page.querySelector('[role="radiogroup"]');
  expect(group?.getAttribute("aria-label")).toBe(p.t("sectionSource"));
  const radios = [p.radio("sourceLocal"), p.radio("sourceCloud")];
  expect(new Set(radios.map((r) => r.name)).size).toBe(1);
  for (const [n, key] of (["sourceLocalHint", "sourceCloudHint"] as const).entries()) {
    expect(group?.contains(radios[n])).toBe(true);
    expect(radios[n].closest("label")?.textContent).toContain(p.t(key));
    const hint = document.getElementById(radios[n].getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toBe(p.t(key));
  }
});

test("picking Koelony Cloud signed out says what is sent and offers Google, and switches nothing", async () => {
  const p = await open();
  await p.click(p.radio("sourceCloud"));
  expect(p.asks()).toBe(true);
  expect(p.link("privacyLink")?.href).toBe(PRIVACY_PAGE);
  expect(p.says("signInHint")).toBe(true);
  expect(p.offers("useCloud")).toBe(false);
  // Still on this computer, and the radio says so.
  expect(p.radio("sourceLocal").checked).toBe(true);
  expect(p.radio("sourceCloud").checked).toBe(false);
  expect(p.calls).toEqual([]);
  await p.click(p.button("signInGoogle"));
  expect(p.calls).toEqual(["sign-in"]);
});

test.each([["keepLocal"], ["sourceLocal"]] as const)(
  "%s closes the question and stays on this computer",
  async (answer) => {
    const p = await open();
    await p.click(p.radio("sourceCloud"));
    await p.click(answer === "keepLocal" ? p.button("keepLocal") : p.radio("sourceLocal"));
    expect(p.asks()).toBe(false);
    expect(p.calls).toEqual(["use local"]);
    expect(p.radio("sourceLocal").checked).toBe(true);
    expect(p.radio("sourceLocal") === document.activeElement).toBe(true);
  },
);

test("while Google's window is open it says so and the button waits", async () => {
  const p = await open({ account: { signingIn: true } });
  expect(p.says("signingIn")).toBe(true);
  expect(p.button("signInGoogle")?.disabled).toBe(true);
  await p.click(p.button("signInGoogle"));
  expect(p.calls).toEqual([]);
});

test("closing Google's window leaves the question open to try again", async () => {
  const p = await open();
  await p.click(p.radio("sourceCloud"));
  await p.click(p.button("signInGoogle"));
  await p.change({ signingIn: true });
  await p.change({});
  expect(p.asks()).toBe(true);
  expect(p.says("signingIn")).toBe(false);
  expect(p.button("signInGoogle")?.disabled).toBe(false);
});

test("after signing in it asks before Koelony Cloud is used", async () => {
  const p = await open({ account: { account: FREE, offerCloud: true } });
  expect(p.asks()).toBe(true);
  expect(p.link("privacyLink")?.href).toBe(PRIVACY_PAGE);
  expect(p.radio("sourceLocal").checked).toBe(true);
  expect(p.offers("signInGoogle")).toBe(false);
  expect(p.offers("keepLocal")).toBe(true);
  expect(p.calls).toEqual([]);
  await p.click(p.button("useCloud"));
  expect(p.calls).toEqual(["use cloud"]);
});

test("not now, after signing in: it stays on this computer and stops asking", async () => {
  const p = await open({ account: { account: FREE, offerCloud: true } });
  await p.click(p.button("keepLocal"));
  expect(p.calls).toEqual(["use local"]);
  await p.change({ account: FREE });
  expect(p.asks()).toBe(false);
});

test("picking this computer while Google's window is open doesn't lose the offer after it", async () => {
  const p = await open({ account: { signingIn: true } });
  await p.click(p.radio("sourceLocal"));
  expect(p.calls).toEqual(["use local"]);
  await p.change({ account: FREE, offerCloud: true });
  expect(p.asks()).toBe(true);
  expect(p.offers("useCloud")).toBe(true);
});

test("signed in, picking Koelony Cloud again still asks first", async () => {
  const p = await open({ account: { account: FREE } });
  expect(p.asks()).toBe(false);
  await p.click(p.radio("sourceCloud"));
  expect(p.asks()).toBe(true);
  expect(p.calls).toEqual([]);
  await p.click(p.button("useCloud"));
  expect(p.calls).toEqual(["use cloud"]);
  await p.change({ source: "cloud", account: FREE });
  expect(p.asks()).toBe(false);
  expect(p.radio("sourceCloud").checked).toBe(true);
  expect(p.radio("sourceCloud") === document.activeElement).toBe(true);
});

test("picking this computer switches at once", async () => {
  const p = await open({ account: { source: "cloud", account: FREE } });
  expect(p.radio("sourceCloud").checked).toBe(true);
  await p.click(p.radio("sourceLocal"));
  expect(p.calls).toEqual(["use local"]);
  expect(p.asks()).toBe(false);
});

// ---------------- the account ----------------

test("the time the words reset, in English", () => {
  // Other versions of ICU, such as the one in macOS, put "at" or one more comma in it.
  expect(RESET_EN.replace("Mon,", "Mon").replace(" at ", ", ")).toBe("Mon 29 Dec, 00:00");
});

test("the account: who, which plan, the words left, when they reset, manage, sign out", async () => {
  const p = await open({ account: { source: "cloud", account: FREE } });
  expect(p.page.textContent).toContain("Chan Tai Man");
  expect(p.page.textContent).toContain("taiman@example.com");
  expect(p.says("planFree")).toBe(true);
  expect(p.says("wordsLeft", ["1,234", "2,000"])).toBe(true);
  expect(p.says("wordsReset", [RESET_EN])).toBe(true);
  expect(p.meter()).toBe(`${p.t("wordsUsedLabel")}: 1234 of 2000`);
  expect(p.link("manageAccount")?.href).toBe(ACCOUNT_SITE);
  expect(p.offers("seePlans")).toBe(false);
  await p.click(p.button("signOut"));
  expect(p.calls).toEqual(["sign-out"]);
});

test("the account shows on this computer too", async () => {
  const p = await open({ account: { account: FREE }, locale: "zh_HK" });
  expect(p.radio("sourceLocal").checked).toBe(true);
  expect(p.says("wordsLeft", ["1,234", "2,000"])).toBe(true);
  const reset = formatReset(RESET, "zh-HK");
  // The ICU in macOS also puts a space before the day of the week.
  expect(reset.replace("日 週", "日週")).toBe("12月29日週一 00:00");
  expect(p.says("wordsReset", [reset])).toBe(true);
  expect(p.offers("signOut")).toBe(true);
});

test("a name or address too long for its line can still be read in full", async () => {
  const name = "Alexandrina Chan-Fitzgerald Tai Man of the Western District";
  const p = await open({ account: { account: { ...FREE, name } } });
  const line = [...p.page.querySelectorAll("p")].find((el) => el.textContent === name);
  expect(line?.title).toBe(name);
  expect(line?.className).toContain("truncate");
});

test("a plan without a weekly limit shows recent words, and no meter or reset", async () => {
  const usage: Usage = { ...USAGE, plan: "lite", limit: 0, resetsAt: "", recent: 12480 };
  const p = await open({
    account: { source: "cloud", account: { ...FREE, plan: "lite", usage } },
  });
  expect(p.says("planLite")).toBe(true);
  expect(p.says("wordsRecent", ["12,480"])).toBe(true);
  expect(p.meter()).toBe("");
  expect(p.page.textContent).not.toContain("Resets");

  const unknown = await open({
    account: {
      source: "cloud",
      account: { ...FREE, plan: "lite", usage: { ...usage, recent: null } },
    },
  });
  expect(unknown.says("planLite")).toBe(true);
  expect(unknown.page.textContent).not.toContain("7 days");
});

test("out of words on Koelony Cloud: when they reset, the plans, and this computer", async () => {
  const p = await open({ account: { source: "cloud", account: free({ used: 2100 }) } });
  expect(p.says("noWords", [RESET_EN])).toBe(true);
  expect(p.meter()).toEndWith(": 0 of 2000");
  expect(p.link("seePlans")?.href).toBe(ACCOUNT_SITE);
  await p.click(p.button("useThisComputer"));
  expect(p.calls).toEqual(["use local"]);
});

test("out of words on this computer: no need to switch", async () => {
  const p = await open({ account: { account: free({ used: 2000 }) } });
  expect(p.says("noWords", [RESET_EN])).toBe(true);
  expect(p.offers("seePlans")).toBe(true);
  expect(p.offers("useThisComputer")).toBe(false);
});

test("bonus words count: with some left it is not out of words", async () => {
  const p = await open({
    account: { source: "cloud", account: free({ used: 2000, bonus: 1500 }) },
  });
  expect(p.says("wordsLeft", ["0", "2,000"])).toBe(true);
  expect(p.says("wordsBonus", ["1,500"])).toBe(true);
  expect(p.offers("seePlans")).toBe(false);
});

test("numbers that may be old say so; numbers there are none of say that", async () => {
  const p = await open({ account: { account: free({}, true) } });
  expect(p.says("wordsLeft", ["1,234", "2,000"])).toBe(true);
  expect(p.says("wordsStale")).toBe(true);

  await p.change({ account: { ...FREE, usage: null, stale: true } });
  expect(p.says("wordsUnknown")).toBe(true);
  expect(p.meter()).toBe("");

  // Just signed in: they are on their way.
  await p.change({ account: { ...FREE, usage: null } });
  expect(p.says("wordsUnknown")).toBe(false);
});

test("last week's numbers do not pass for this week's", async () => {
  const old = { used: 2000, resetsAt: "2020-01-05T16:00:00Z" };
  const p = await open({ account: { source: "cloud", account: free(old) } });
  expect(p.offers("seePlans")).toBe(false);
  expect(p.meter()).toBe("");
  await p.change({ source: "cloud", account: free(old, true) });
  expect(p.says("wordsUnknown")).toBe(true);
});

// ---------------- notices ----------------

const NOTICES: [SignInNotice, MessageKey][] = [
  ["expired", "noticeExpired"],
  ["failed", "noticeFailed"],
  ["offline", "noticeOffline"],
  ["unavailable", "noticeUnavailable"],
  ["too-many", "noticeTooMany"],
  ["store-only", "noticeStoreOnly"],
  ["update-chrome", "noticeUpdateChrome"],
];
test.each(NOTICES)(
  "the notice for %s is read out, and signing in is on offer",
  async (notice, key) => {
    for (const locale of ["en", "zh_HK"] as const) {
      const p = await open({ account: { notice }, locale });
      const live = [...p.page.querySelectorAll('[aria-live="polite"]')];
      expect(live.some((el) => el.textContent === p.t(key))).toBe(true);
      expect(p.button("signInGoogle")?.disabled).toBe(false);
      await close();
    }
  },
);

test("a session that ends on Koelony Cloud asks to sign in again or use this computer", async () => {
  const p = await open({ account: { source: "cloud", account: FREE } });
  await p.change({ source: "cloud", notice: "expired" });
  expect(p.says("noticeExpired")).toBe(true);
  // The choice stays the user's: Koel does not go back to this computer by itself.
  expect(p.radio("sourceCloud").checked).toBe(true);
  expect(p.offers("signInGoogle")).toBe(true);
  expect(p.offers("signOut")).toBe(false);
  await p.click(p.button("useThisComputer"));
  expect(p.calls).toEqual(["use local"]);
});

test("a session that ends after the question was closed still says so", async () => {
  const p = await open({ account: { account: FREE } });
  await p.click(p.radio("sourceCloud"));
  await p.click(p.button("keepLocal"));
  await p.change({ notice: "expired" });
  expect(p.says("noticeExpired")).toBe(true);
});

// ---------------- first paint ----------------

test("the popup draws signed out when the account can't be loaded", async () => {
  for (const load of [
    () => Promise.reject(new Error("no receiver")),
    // An extension message nobody answers comes back as undefined.
    async () => undefined as unknown as AccountState,
  ]) {
    const p = await open({ load });
    expect(p.radio("sourceLocal").checked).toBe(true);
    expect(p.offers("downloadModel")).toBe(true);
    expect(p.offers("signOut")).toBe(false);
    await close();
  }
});

test("until the account is known the popup shows none, and does not wait for it for long", async () => {
  let answer!: (state: AccountState) => void;
  const p = await open({
    load: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  });
  expect(p.page.textContent).toBe("");
  await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
  expect(p.offers("downloadModel")).toBe(true);
  expect(p.page.querySelectorAll('input[type="radio"]').length).toBe(0);
  await act(async () => answer({ ...SIGNED_OUT, source: "cloud", account: FREE }));
  expect(p.radio("sourceCloud").checked).toBe(true);
});

test("a change that comes before the first answer is the newer one", async () => {
  let answer!: (state: AccountState) => void;
  const p = await open({
    load: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  });
  await p.change({ source: "cloud", account: FREE });
  await act(async () => answer(SIGNED_OUT));
  expect(p.radio("sourceCloud").checked).toBe(true);
});

// ---------------- the model beside Koelony Cloud ----------------

test("with Koelony Cloud the model is not a problem to fix", async () => {
  const failed: ModelState = { status: "error", message: "Failed to fetch" };
  const gpu: WebGpuState = { status: "missing" };
  const local = await open({ model: failed, gpu });
  expect(local.page.querySelector('[role="alert"]')?.textContent).toBe(
    local.t("webgpuMissingHelp"),
  );
  expect(local.page.querySelector('[data-status="error"]')?.className).toContain("text-red-text");
  await close();
  const cloud = await open({ model: failed, gpu, account: { source: "cloud", account: FREE } });
  expect(cloud.page.querySelector('[role="alert"]')?.textContent).toBeUndefined();
  expect(cloud.page.querySelector('[data-status="error"]')?.className).not.toContain("red");
  // It says why the button is off, and no more.
  expect(cloud.says("webgpuMissingHelp")).toBe(true);
  expect(cloud.button("retryDownload")?.disabled).toBe(true);
});

const ACCOUNTS: [string, Partial<AccountState>, MessageKey[]][] = [
  ["signed out", {}, ["downloadModel"]],
  ["signed in, on this computer", { account: FREE }, ["downloadModel"]],
  ["signing in", { signingIn: true }, []],
  ["a failed sign-in", { notice: "failed" }, []],
  ["the offer after signing in", { account: FREE, offerCloud: true }, ["useCloud"]],
  ["Koelony Cloud", { source: "cloud", account: FREE }, []],
  ["Koelony Cloud, out of words", { source: "cloud", account: free({ used: 2000 }) }, []],
  ["Koelony Cloud, signed out", { source: "cloud", notice: "expired" }, []],
];
test.each(ACCOUNTS)("at most one red button: %s", async (_, account, keys) => {
  const p = await open({ account });
  expect(p.red().map((el) => el.textContent)).toEqual(keys.map((key) => p.t(key)));
  // The model can be downloaded all the same.
  await p.click(p.button("downloadModel"));
  expect(p.calls).toEqual(["download"]);
});

test("a model that is ready stays as it is beside Koelony Cloud", async () => {
  const p = await open({
    model: { status: "ready", total: MODEL.bytes },
    account: { source: "cloud", account: FREE },
  });
  expect(p.offers("deleteModel")).toBe(true);
});
