/**
 * Every popup state on one page, for design review: the real view.ts with the chrome APIs replaced
 * by fixed states. scripts/preview.ts bundles this, with all CSS and fonts inlined, into
 * preview/popup-states.html, which opens straight from disk.
 */

import { DICTS, fromDict, type UiLocale } from "../../src/i18n";
import popupCss from "../../src/popup/popup.css?inline";
import { mountPopup, type WebGpuState } from "../../src/popup/view";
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

function style(css: string) {
  const el = document.createElement("style");
  el.textContent = css;
  document.head.append(el);
}

function el(tag: string, cls: string, text?: string) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

style(popupCss);
style(pageCss);

const app = document.getElementById("grid");
if (app) {
  for (const state of STATES) {
    const row = el("section", "row");
    row.id = state.key;
    row.append(el("h2", "row-title", state.title));
    const tiles = el("div", "tiles");
    for (const col of COLUMNS) {
      const tile = el("figure", "tile");
      tile.dataset.theme = col.theme;
      const frame = el("div", "frame");
      const root = el("div", "");
      frame.append(root);
      tile.append(frame, el("figcaption", "caption", col.label));
      tiles.append(tile);
      let settings: Settings = structuredClone(DEFAULTS);
      void mountPopup(root, {
        t: fromDict(DICTS[col.locale]),
        locale: col.locale === "en" ? "en" : "zh-hk",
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
      });
    }
    row.append(tiles);
    app.append(row);
  }
}
