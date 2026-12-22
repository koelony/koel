/** The popup in the extension: Popup with chrome.storage, chrome.i18n and the service worker. */
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { chromeT } from "../i18n";
import { ACCOUNT_KEY, type AccountState, SIGNED_OUT } from "../shared/account";
import { reportDevError, watchDevErrors } from "../shared/dev-log";
import type { SchemeReport } from "../shared/icon";
import { send, sendAccount } from "../shared/messages";
import { loadModelState, onModelStateChange } from "../shared/model-state";
import { loadSettings, onSettingsChange, setAppEnabled } from "../shared/settings";
import { checkWebGpu } from "../shared/webgpu";
import type { PopupDeps } from "./deps";
import { Popup } from "./Popup";

if (__KOEL_DEBUG__) {
  watchDevErrors(window, (event, error) => reportDevError("popup", event, error));
}

/** The service worker stores every change to the account; the popup only reads it. */
function onAccountChange(cb: (state: AccountState) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && ACCOUNT_KEY in changes)
      cb((changes[ACCOUNT_KEY].newValue as AccountState | undefined) ?? SIGNED_OUT);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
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
  account: {
    load: () => sendAccount({ type: "account:get" }),
    onChange: onAccountChange,
    signIn: () => void sendAccount({ type: "account:sign-in" }),
    signOut: () => void sendAccount({ type: "account:sign-out" }),
    use: (source) => void sendAccount({ type: "account:use", source }),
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
