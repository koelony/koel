/**
 * The toolbar icon follows Chrome's light or dark mode: the mark on a paper tile in light, the
 * brand's inverse mark on an ink tile in dark. MV3 has no dark icon in the manifest, and a service
 * worker cannot run matchMedia, so the offscreen document (open for the whole session) checks
 * prefers-color-scheme every 5 s and the popup reports it when opened; the service worker sets the
 * icon with chrome.action.setIcon.
 */
export type Scheme = "light" | "dark";

/** The action icon per scheme: 16 for 1x toolbars, 32 for 2x. */
export function actionIcon(scheme: Scheme): Record<16 | 32, string> {
  const prefix = scheme === "dark" ? "icons/icon-dark-" : "icons/icon-";
  return { 16: `${prefix}16.png`, 32: `${prefix}32.png` };
}

/** Offscreen document or popup → service worker: Chrome's colour scheme. */
export type SchemeReport = { source: "offscreen" | "popup"; type: "scheme"; scheme: Scheme };
