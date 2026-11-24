/** The model's download state in chrome.storage.local: written by the offscreen document. */
import { ABSENT, MODEL_STATE_KEY, type ModelState } from "./model";

export async function loadModelState(): Promise<ModelState> {
  const got = await chrome.storage.local.get(MODEL_STATE_KEY);
  return (got[MODEL_STATE_KEY] as ModelState | undefined) ?? ABSENT;
}

export async function saveModelState(state: ModelState): Promise<void> {
  await chrome.storage.local.set({ [MODEL_STATE_KEY]: state });
}

export function onModelStateChange(cb: (s: ModelState) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && MODEL_STATE_KEY in changes)
      cb((changes[MODEL_STATE_KEY].newValue as ModelState | undefined) ?? ABSENT);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
