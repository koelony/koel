/**
 * Every popup state on one page, for design review: the real Popup component with the chrome APIs
 * replaced by fixed states. scripts/preview.ts bundles this, with all CSS and fonts inlined, into
 * preview/popup-states.html, which opens straight from disk.
 */

import { createRoot } from "react-dom/client";
import { DICTS, fromDict, type UiLocale } from "../../src/i18n";
import appCss from "../../src/popup/app.css?inline";
import type { PopupDeps, WebGpuState } from "../../src/popup/deps";
import { Popup } from "../../src/popup/Popup";
import { type Account, type AccountState, SIGNED_OUT } from "../../src/shared/account";
import { MODEL, type ModelState } from "../../src/shared/model";
import { DEFAULTS, type Settings } from "../../src/shared/settings";
import pageCss from "./page.css?inline";

type State = {
  key: string;
  title: string;
  model: ModelState;
  gpu: WebGpuState;
  /** Signed out, on this computer, unless given. */
  account?: AccountState;
  /** Clicks Koelony Cloud, which opens the question under it. */
  pickCloud?: boolean;
};

const FREE: Account = {
  name: "Chan Tai Man",
  email: "taiman@example.com",
  plan: "free",
  usage: {
    plan: "free",
    used: 766,
    limit: 2000,
    // A Monday far enough ahead: the popup hides the numbers of a week that is over.
    resetsAt: "2031-12-29T00:00:00+08:00",
    bonus: 0,
    recent: 912,
  },
  stale: false,
};

/** An account's numbers with some of them changed. */
const usage = (change: Partial<NonNullable<Account["usage"]>>) => ({
  ...(FREE.usage as NonNullable<Account["usage"]>),
  ...change,
});

const STATES: State[] = [
  {
    key: "absent",
    title: "Model not downloaded",
    model: { status: "absent" },
    gpu: { status: "ok", adapter: "apple metal-3" },
  },
  {
    key: "downloading",
    title: "Downloading 42%",
    model: { status: "downloading", done: Math.round(MODEL.bytes * 0.42), total: MODEL.bytes },
    gpu: { status: "ok", adapter: "apple metal-3" },
  },
  {
    key: "ready",
    title: "Ready",
    model: { status: "ready", total: MODEL.bytes },
    gpu: { status: "ok", adapter: "apple metal-3" },
  },
  {
    key: "error",
    title: "Download failed",
    model: { status: "error", message: "HTTP 503", done: 0, total: MODEL.bytes },
    gpu: { status: "ok" },
  },
  {
    key: "no-webgpu",
    title: "WebGPU unavailable",
    model: { status: "absent" },
    gpu: { status: "missing", reason: "navigator.gpu is undefined" },
  },
  {
    key: "cloud-question",
    title: "Koelony Cloud picked, signed out",
    model: { status: "absent" },
    gpu: { status: "ok" },
    pickCloud: true,
  },
  {
    key: "signing-in",
    title: "Signing in",
    model: { status: "absent" },
    gpu: { status: "ok" },
    account: { ...SIGNED_OUT, signingIn: true },
  },
  {
    key: "sign-in-notice",
    title: "Sign-in failed",
    model: { status: "absent" },
    gpu: { status: "ok" },
    account: { ...SIGNED_OUT, notice: "offline" },
  },
  {
    key: "cloud-offer",
    title: "Signed in, not chosen yet",
    model: { status: "absent" },
    gpu: { status: "ok" },
    account: { ...SIGNED_OUT, account: FREE, offerCloud: true },
  },
  {
    key: "cloud-free",
    title: "Koelony Cloud, free plan",
    model: { status: "absent" },
    gpu: { status: "ok" },
    account: { ...SIGNED_OUT, source: "cloud", account: FREE },
  },
  {
    key: "cloud-no-words",
    title: "Koelony Cloud, no words left",
    model: { status: "absent" },
    gpu: { status: "ok" },
    account: {
      ...SIGNED_OUT,
      source: "cloud",
      account: { ...FREE, usage: usage({ used: 2000 }) },
    },
  },
  {
    key: "cloud-lite",
    title: "Koelony Cloud, Lite plan, long name, no WebGPU",
    model: { status: "absent" },
    gpu: { status: "missing" },
    account: {
      ...SIGNED_OUT,
      source: "cloud",
      account: {
        ...FREE,
        name: "Alexandrina Chan-Fitzgerald Tai Man of the Western District",
        email: "alexandrina.chan-fitzgerald.tai-man@mail.example.com",
        plan: "lite",
        usage: usage({ plan: "lite", limit: 0, resetsAt: "", recent: 12480 }),
      },
    },
  },
  {
    key: "cloud-expired",
    title: "Koelony Cloud, session ended",
    model: { status: "absent" },
    gpu: { status: "ok" },
    account: { ...SIGNED_OUT, source: "cloud", notice: "expired" },
  },
  {
    key: "signed-in-local",
    title: "Signed in, on this computer, offline, bonus words",
    model: { status: "ready", total: MODEL.bytes },
    gpu: { status: "ok" },
    account: {
      ...SIGNED_OUT,
      account: { ...FREE, usage: usage({ used: 2000, bonus: 500 }), stale: true },
    },
  },
];

const COLUMNS: { locale: UiLocale; theme: "light" | "dark"; label: string }[] = [
  { locale: "zh_HK", theme: "light", label: "廣東話, light" },
  { locale: "zh_HK", theme: "dark", label: "廣東話, dark" },
  { locale: "en", theme: "light", label: "English, light" },
  { locale: "en", theme: "dark", label: "English, dark" },
];

/** Fixed dependencies for one tile; the switches and the choice still work, nothing is stored. */
function mock(state: State, locale: UiLocale): PopupDeps {
  let settings: Settings = structuredClone(DEFAULTS);
  let account = state.account ?? SIGNED_OUT;
  let onAccount = (_: AccountState) => {};
  const change = (next: Partial<AccountState>) => {
    account = { ...account, ...next };
    onAccount(account);
  };
  return {
    t: fromDict(DICTS[locale]),
    locale: locale === "en" ? "en" : "zh-hk",
    version: "0.1.0",
    settings: {
      load: async () => settings,
      setApp: async (id, on) => {
        settings = { apps: { ...settings.apps, [id]: on } };
      },
      onChange: () => () => {},
    },
    model: {
      load: async () => state.model,
      onChange: () => () => {},
      download: () => {},
      cancel: () => {},
      remove: () => {},
    },
    account: {
      load: async () => account,
      onChange: (cb) => {
        onAccount = cb;
        return () => {};
      },
      signIn: () => change({ signingIn: true, notice: null }),
      signOut: () => change(SIGNED_OUT),
      use: (source) => change({ source, offerCloud: false, notice: null }),
    },
    webgpu: async () => state.gpu,
  };
}

/** Clicks Koelony Cloud's radio as soon as the popup in `frame` has drawn it. */
function pickCloud(frame: HTMLElement | null) {
  if (!frame) return;
  const observer = new MutationObserver(() => {
    const radios = frame.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    if (!radios.length) return;
    observer.disconnect();
    radios[1].click();
  });
  observer.observe(frame, { childList: true, subtree: true });
}

/** Built once, so a re-render never hands a popup new dependencies. */
const TILES = STATES.map((state) => ({
  state,
  tiles: COLUMNS.map((col) => ({ col, deps: mock(state, col.locale) })),
}));

function Grid() {
  return (
    <>
      {TILES.map(({ state, tiles }) => (
        <section key={state.key} id={state.key} className="row">
          <h2 className="row-title">{state.title}</h2>
          <div className="tiles">
            {tiles.map(({ col, deps }) => (
              <figure key={col.label} className="tile" data-theme={col.theme}>
                <div className="frame" ref={state.pickCloud ? pickCloud : undefined}>
                  <Popup deps={deps} />
                </div>
                <figcaption className="caption">{col.label}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

for (const css of [appCss, pageCss]) {
  const el = document.createElement("style");
  el.textContent = css;
  document.head.append(el);
}
const app = document.getElementById("grid");
if (app) createRoot(app).render(<Grid />);
