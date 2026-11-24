/**
 * User settings: which chat apps Koel works in. Kept in chrome.storage.sync, so they follow the
 * user's Chrome profile; the content scripts read them and listen for changes.
 */

export type AppId = "whatsapp" | "telegram";

/** The chat apps, in the order the popup lists them. `wired`: a content script exists. */
export const APPS: { id: AppId; wired: boolean }[] = [
  { id: "whatsapp", wired: true },
  { id: "telegram", wired: false },
];

export type Settings = { apps: Record<AppId, boolean> };

export const DEFAULTS: Settings = { apps: { whatsapp: true, telegram: false } };

const KEY = "settings";

function merge(stored: unknown): Settings {
  const apps = (stored as Partial<Settings> | undefined)?.apps ?? {};
  return { apps: { ...DEFAULTS.apps, ...apps } };
}

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.sync.get(KEY);
  return merge(got[KEY]);
}

export async function setAppEnabled(id: AppId, on: boolean): Promise<Settings> {
  const next = await loadSettings();
  next.apps[id] = on;
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}

/** Calls back with the new settings whenever they change (in any tab or the popup). */
export function onSettingsChange(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "sync" && KEY in changes) cb(merge(changes[KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Whether an app is on: on in the settings and wired up. */
export function isOn(settings: Settings, id: AppId): boolean {
  return settings.apps[id] && APPS.some((a) => a.id === id && a.wired);
}
