/**
 * What the popup needs from the outside world. main.tsx passes the real thing (chrome.storage,
 * chrome.i18n, the service worker); the previews pass fixed states, so both render the same
 * components.
 */
import type { Translator } from "../i18n";
import type { ModelState } from "../shared/model";
import type { AppId, Settings } from "../shared/settings";

export type WebGpuState =
  | { status: "checking" }
  | { status: "ok"; adapter?: string }
  | { status: "missing"; reason?: string };

export type PopupDeps = {
  t: Translator;
  /** Which locale's links to use. */
  locale: "en" | "zh-hk";
  version: string;
  settings: {
    load(): Promise<Settings>;
    setApp(id: AppId, on: boolean): Promise<unknown>;
    /** Returns the unsubscribe. */
    onChange(cb: (s: Settings) => void): () => void;
  };
  model: {
    load(): Promise<ModelState>;
    /** Returns the unsubscribe. */
    onChange(cb: (s: ModelState) => void): () => void;
    download(): void;
    cancel(): void;
    remove(): void;
  };
  webgpu(): Promise<WebGpuState>;
};
