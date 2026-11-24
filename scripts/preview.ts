/**
 * Writes the review pages in preview/, each one file that opens from disk with no server (the
 * script, the CSS and the fonts are all inlined):
 *
 *   preview/popup-states.html     every popup state (preview/src/grid.tsx)
 *   preview/whatsapp-widget.html  the WhatsApp widget's design options (preview/src/whatsapp.ts)
 *   preview/retest.html           the shipped widget in every state and the toolbar icons
 *                                 (preview/src/retest.ts)
 *
 *   bun run preview
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";

const root = resolve(import.meta.dir, "..");
const tmp = join(root, "node_modules/.koel-preview");

/** Output page → [entry script, HTML shell], both under preview/src/. */
export const PAGES: Record<string, [string, string]> = {
  "popup-states.html": ["grid.tsx", "popup-states.html"],
  "whatsapp-widget.html": ["whatsapp.ts", "whatsapp-widget.html"],
  "retest.html": ["retest.ts", "retest.html"],
};

for (const [page, [entry, shellFile]] of Object.entries(PAGES)) {
  await build({
    configFile: join(root, "vite.config.ts"),
    root,
    publicDir: false,
    logLevel: "warn",
    // Library mode does not set it, and React reads it to pick its production build.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: tmp,
      emptyOutDir: true,
      target: "chrome121",
      assetsInlineLimit: 50_000_000,
      lib: {
        entry: join(root, "preview/src", entry),
        formats: ["iife"],
        name: "koelPreview",
        fileName: () => "page.js",
      },
    },
  });
  const js = readFileSync(join(tmp, "page.js"), "utf8");
  const shell = readFileSync(join(root, "preview/src", shellFile), "utf8");
  // A literal </script> inside the bundle would end the tag early.
  const html = shell
    .replace("<!--style-->", "")
    .replace("<!--script-->", () => `<script>${js.replaceAll("</script", "<\\/script")}</script>`);
  writeFileSync(join(root, "preview", page), html);
  console.log(`wrote preview/${page} (${Math.round(html.length / 1024)} kB)`);
}
rmSync(tmp, { recursive: true, force: true });
