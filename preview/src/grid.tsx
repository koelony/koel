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
import { MODEL, type ModelState } from "../../src/shared/model";
import { DEFAULTS, type Settings } from "../../src/shared/settings";
import pageCss from "./page.css?inline";

type State = { key: string; title: string; model: ModelState; gpu: WebGpuState };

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
];

const COLUMNS: { locale: UiLocale; theme: "light" | "dark"; label: string }[] = [
  { locale: "zh_HK", theme: "light", label: "廣東話, light" },
  { locale: "zh_HK", theme: "dark", label: "廣東話, dark" },
  { locale: "en", theme: "light", label: "English, light" },
  { locale: "en", theme: "dark", label: "English, dark" },
];

/** Fixed dependencies for one tile; the switches still flip, nothing is stored. */
function mock(state: State, locale: UiLocale): PopupDeps {
  let settings: Settings = structuredClone(DEFAULTS);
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
    webgpu: async () => state.gpu,
  };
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
                <div className="frame">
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
