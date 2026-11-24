/** The popup in the extension: view.ts with chrome.storage, chrome.i18n and the service worker. */
import "./popup.css";
import { chromeT } from "../i18n";
import { send } from "../shared/messages";
import { loadModelState, onModelStateChange } from "../shared/model-state";
import { loadSettings, onSettingsChange, setAppEnabled } from "../shared/settings";
import { checkWebGpu } from "../shared/webgpu";
import { mountPopup } from "./view";

const root = document.getElementById("app");
if (root) {
  document.documentElement.lang = chromeT("htmlLang");
  void mountPopup(root, {
    t: chromeT,
    locale: chromeT("htmlLang") === "en" ? "en" : "zh-hk",
    version: chrome.runtime.getManifest().version,
    settings: {
      load: loadSettings,
      setApp: setAppEnabled,
      onChange: (cb) => void onSettingsChange(cb),
    },
    model: {
      load: loadModelState,
      onChange: (cb) => void onModelStateChange(cb),
      download: () => void send({ type: "model:download" }),
      cancel: () => void send({ type: "model:cancel" }),
      remove: () => void send({ type: "model:delete" }),
    },
    webgpu: () => checkWebGpu(),
  });
  // The stored state can be stale (cache cleared, download cut off); ask for a fresh look.
  void send({ type: "model:verify" }).catch(() => {});
}
