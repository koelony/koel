/** The popup in the extension: Popup with chrome.storage, chrome.i18n and the service worker. */
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { chromeT } from "../i18n";
import { reportDevError, watchDevErrors } from "../shared/dev-log";
import type { SchemeReport } from "../shared/icon";
import { send } from "../shared/messages";
import { loadModelState, onModelStateChange } from "../shared/model-state";
import { loadSettings, onSettingsChange, setAppEnabled } from "../shared/settings";
import { checkWebGpu } from "../shared/webgpu";
import type { PopupDeps } from "./deps";
import { Popup } from "./Popup";

if (__KOEL_DEBUG__) {
  watchDevErrors(window, (event, error) => reportDevError("popup", event, error));
}

const deps: PopupDeps = {
  t: chromeT,
  locale: chromeT("htmlLang") === "en" ? "en" : "zh-hk",
  version: chrome.runtime.getManifest().version,
  settings: { load: loadSettings, setApp: setAppEnabled, onChange: onSettingsChange },
  model: {
    load: loadModelState,
    onChange: onModelStateChange,
    download: () => void send({ type: "model:download" }),
    cancel: () => void send({ type: "model:cancel" }),
    remove: () => void send({ type: "model:delete" }),
  },
  webgpu: () => checkWebGpu(),
};

document.documentElement.lang = chromeT("htmlLang");
const root = document.getElementById("app");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Popup deps={deps} />
    </StrictMode>,
  );
// The stored state can be stale (cache cleared, download cut off); ask for a fresh look.
void send({ type: "model:verify" }).catch((error: unknown) => {
  if (__KOEL_DEBUG__) void reportDevError("popup", "verify-request-failed", error);
});
// The popup is a rendered page, so its colour scheme is exact: set the toolbar icon to match now,
// rather than waiting for the offscreen document's next check.
const scheme: SchemeReport = {
  source: "popup",
  type: "scheme",
  scheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
};
void chrome.runtime.sendMessage(scheme).catch(() => {});
