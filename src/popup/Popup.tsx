import { useEffect, useState } from "react";
import { ABSENT, type ModelState } from "../shared/model";
import type { AppId, Settings } from "../shared/settings";
import { About } from "./components/About";
import { Apps } from "./components/Apps";
import { Featured } from "./components/Featured";
import { Header } from "./components/Header";
import { Model } from "./components/Model";
import type { PopupDeps, WebGpuState } from "./deps";

/**
 * The popup. It draws once the stored settings and model state are in, the WebGPU line when its
 * check is done (it can take a moment), and follows changes made elsewhere: another window, or the
 * offscreen document's download.
 */
export function Popup({ deps }: { deps: PopupDeps }) {
  const { t } = deps;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [model, setModel] = useState<ModelState>(ABSENT);
  // First paint waits for the stored state (a few ms), so nothing shows a wrong state and then
  // animates to the right one (the switches would slide from off to on).
  const [loaded, setLoaded] = useState(false);
  const [gpu, setGpu] = useState<WebGpuState>({ status: "checking" });

  useEffect(() => {
    let live = true;
    void Promise.all([deps.settings.load(), deps.model.load()]).then(([s, m]) => {
      if (!live) return;
      setSettings(s);
      setModel(m);
      setLoaded(true);
    });
    void deps.webgpu().then((g) => live && setGpu(g));
    const offSettings = deps.settings.onChange(setSettings);
    const offModel = deps.model.onChange(setModel);
    return () => {
      live = false;
      offSettings();
      offModel();
    };
  }, [deps]);

  const toggle = (id: AppId, on: boolean) => {
    setSettings((s) => s && { apps: { ...s.apps, [id]: on } });
    void deps.settings.setApp(id, on);
  };

  if (!loaded) return null;
  return (
    <div
      lang={t("htmlLang")}
      className="koel-popup w-[360px] bg-paper font-normal font-sans text-[0.875rem]/[1.5] text-ink-2 antialiased caret-eye"
    >
      <Header t={t} version={deps.version} />
      <Apps t={t} settings={settings} onToggle={toggle} />
      <Model t={t} state={model} gpu={gpu} actions={deps.model} />
      <Featured t={t} locale={deps.locale} />
      <About t={t} locale={deps.locale} />
    </div>
  );
}
