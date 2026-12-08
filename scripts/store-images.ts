/**
 * Draws the Chrome Web Store images into store/images/<locale>/, from preview/src/store.tsx:
 * three 1280×800 screenshots and a 440×280 promo tile. Run it after a visible change to Koel.
 *
 *   bun run store-images
 *
 * Needs the network (the display font) and Playwright's Chromium: bunx playwright install chromium
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { buildPage } from "./preview";

const root = resolve(import.meta.dir, "..");
const page = join(root, "node_modules/.koel-store.html");
await buildPage(page, "store.tsx", "store.html");

const browser = await chromium.launch();
for (const locale of ["en", "zh_HK"]) {
  const out = join(root, "store/images", locale);
  mkdirSync(out, { recursive: true });
  for (const [i, shot] of ["chat", "mixed", "private", "promo"].entries()) {
    const viewport = shot === "promo" ? { width: 440, height: 280 } : { width: 1280, height: 800 };
    const tab = await browser.newPage({ viewport });
    tab.on("pageerror", (e) => {
      throw e;
    });
    await tab.goto(`${pathToFileURL(page)}#${locale}/${shot}`, { waitUntil: "networkidle" });
    await tab.evaluate(() => document.fonts.ready);
    await tab.waitForTimeout(300); // the widget settles its layout
    await tab.screenshot({
      path: join(out, shot === "promo" ? "promo-440x280.png" : `${i + 1}-${shot}.png`),
      animations: "disabled",
    });
    await tab.close();
  }
}
await browser.close();
console.log("wrote store/images/");
