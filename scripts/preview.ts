/**
 * Writes preview/popup-states.html: every popup state (see preview/src/grid.tsx) in one file that
 * opens from disk with no server, since the script, the CSS and the fonts are all inlined.
 *
 *   bun run preview
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";

const root = resolve(import.meta.dir, "..");
const tmp = join(root, "node_modules/.koel-preview");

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
      entry: join(root, "preview/src/grid.tsx"),
      formats: ["iife"],
      name: "koelPreview",
      fileName: () => "grid.js",
    },
  },
});

const js = readFileSync(join(tmp, "grid.js"), "utf8");
const shell = readFileSync(join(root, "preview/src/index.html"), "utf8");
// A literal </script> inside the bundle would end the tag early.
const html = shell
  .replace("<!--style-->", "")
  .replace("<!--script-->", () => `<script>${js.replaceAll("</script", "<\\/script")}</script>`);
writeFileSync(join(root, "preview/popup-states.html"), html);
rmSync(tmp, { recursive: true, force: true });
console.log(`wrote preview/popup-states.html (${Math.round(html.length / 1024)} kB)`);
