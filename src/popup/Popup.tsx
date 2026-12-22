import { useEffect, useState } from "react";
import { type AccountState, SIGNED_OUT } from "../shared/account";
import { ABSENT, type ModelState } from "../shared/model";
import type { AppId, Settings } from "../shared/settings";
import { About } from "./components/About";
import { Apps } from "./components/Apps";
import { Featured } from "./components/Featured";
import { Header } from "./components/Header";
import { Model } from "./components/Model";
import { Source } from "./components/Source";
import type { PopupDeps, WebGpuState } from "./deps";

/** How long the first paint waits for the account: the service worker may have to start first. */
const ACCOUNT_WAIT_MS = 1000;

/**
 * The popup. It draws once the stored settings, model state and account are in, the WebGPU line
 * when its check is done (it can take a moment), and follows changes made elsewhere: another
 * window, the offscreen document's download, or the account's refresh.
 */
export function Popup({ deps }: { deps: PopupDeps }) {
  const { t } = deps;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [model, setModel] = useState<ModelState>(ABSENT);
  // First paint waits for the stored state (a few ms), so nothing shows a wrong state and then
  // animates to the right one (the switches would slide from off to on).
  const [loaded, setLoaded] = useState(false);
  const [gpu, setGpu] = useState<WebGpuState>({ status: "checking" });
  // Null until it is known. Its section stays out until then: no account is better than a wrong one.
  const [account, setAccount] = useState<AccountState | null>(null);
  // Whether the user opened or closed the question about Cloud; null while they did neither.
  const [asked, setAsked] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    const accountIn = deps.account
      .load()
      .then(
        (a) => a ?? SIGNED_OUT,
        () => SIGNED_OUT,
      )
      // A change that came first is newer than this answer.
      .then((a) => live && setAccount((now) => now ?? a));
    const waited = new Promise((resolve) => setTimeout(resolve, ACCOUNT_WAIT_MS));
    void Promise.all([
      deps.settings.load(),
      deps.model.load(),
      Promise.race([accountIn, waited]),
    ]).then(([s, m]) => {
      if (!live) return;
      setSettings(s);
      setModel(m);
      setLoaded(true);
    });
    void deps.webgpu().then((g) => live && setGpu(g));
    const offSettings = deps.settings.onChange(setSettings);
    const offModel = deps.model.onChange(setModel);
    const offAccount = deps.account.onChange(setAccount);
    return () => {
      live = false;
      offSettings();
      offModel();
      offAccount();
    };
  }, [deps]);

  const toggle = (id: AppId, on: boolean) => {
    setSettings((s) => s && { apps: { ...s.apps, [id]: on } });
    void deps.settings.setApp(id, on);
  };

  const local = account?.source === "local";
  // Cloud is chosen but signed out: it asks to sign in again. Otherwise it asks when the user picks
  // Cloud, while and after they sign in, and after a sign-in that failed, until they answer.
  const asking =
    account !== null &&
    (local
      ? account.signingIn || account.offerCloud || (asked ?? account.notice !== null)
      : !account.account);

  if (!loaded) return null;
  return (
    <div
      lang={t("htmlLang")}
      className="koel-popup w-[360px] bg-paper font-normal font-sans text-[0.875rem]/[1.5] text-ink-2 antialiased caret-eye"
    >
      <Header t={t} version={deps.version} />
      <Apps t={t} settings={settings} onToggle={toggle} />
      {account && (
        <Source t={t} state={account} asking={asking} onAsk={setAsked} actions={deps.account} />
      )}
      <Model
        t={t}
        state={model}
        gpu={gpu}
        needed={local}
        primary={local && !asking}
        actions={deps.model}
      />
      <Featured t={t} locale={deps.locale} />
      <About t={t} locale={deps.locale} />
    </div>
  );
}
