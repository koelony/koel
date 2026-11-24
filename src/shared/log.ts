/**
 * Koel's console lines, all starting with "[Koel]" so they are easy to filter. Where they show:
 * - content script (WhatsApp tab): the page's DevTools console, context "Koel" in the dropdown;
 * - main-world helper: the page's console, context "top";
 * - service worker and offscreen document: chrome://extensions, Koel, "Inspect views".
 */
export function log(where: string, ...args: unknown[]): void {
  console.info(`[Koel ${where}]`, ...args);
}

export function warn(where: string, ...args: unknown[]): void {
  console.warn(`[Koel ${where}]`, ...args);
}
