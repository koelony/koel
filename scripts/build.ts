/**
 * Builds the extension into dist/, ready for chrome://extensions "Load unpacked".
 *
 *   bun run build            one build
 *   bun run dev              rebuild on change (reload the extension in Chrome afterwards)
 *
 * Two kinds of output, because Chrome loads them differently:
 * - Extension pages and the service worker (popup, offscreen document, background): one Vite build,
 *   ES modules with shared chunks.
 * - Content scripts: one IIFE each, with no imports, since Chrome injects them as classic scripts.
 *
 * Then src/manifest.json is written with the version from package.json, and the locale files
 * from src/i18n/ are written to _locales/.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build, type InlineConfig } from "vite";

const root = resolve(import.meta.dir, "..");
const src = join(root, "src");
const out = join(root, "dist");
const watch = process.argv.includes("--watch");

/** Content scripts: [entry under src/, output path under dist/]. */
export const CONTENT_SCRIPTS: [string, string][] = [
  ["content/whatsapp.ts", "content/whatsapp.js"],
  ["content/whatsapp-main.ts", "content/whatsapp-main.js"],
];

/** Extension pages and the service worker. */
const PAGES: Record<string, string> = {
  popup: join(src, "popup/index.html"),
  offscreen: join(src, "offscreen/index.html"),
  background: join(src, "background.ts"),
};

function pagesConfig(): InlineConfig {
  return {
    root: src,
    base: "/",
    publicDir: join(root, "public"),
    logLevel: "warn",
    build: {
      outDir: out,
      emptyOutDir: false,
      target: "chrome120",
      modulePreload: false,
      sourcemap: watch ? "inline" : false,
      watch: watch ? {} : null,
      rollupOptions: {
        input: Object.fromEntries(Object.entries(PAGES).filter(([, f]) => existsSync(f))),
        output: {
          // The service worker is named in the manifest, so it keeps a fixed name.
          entryFileNames: (chunk) =>
            chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js",
        },
      },
    },
  };
}

function contentConfig(entry: string, file: string): InlineConfig {
  return {
    root: src,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir: out,
      emptyOutDir: false,
      target: "chrome120",
      sourcemap: watch ? "inline" : false,
      watch: watch ? {} : null,
      lib: { entry: join(src, entry), formats: ["iife"], name: "koel", fileName: () => file },
    },
  };
}

export function writeManifest(): void {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(src, "manifest.json"), "utf8"));
  manifest.version = pkg.version;
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** src/i18n/<locale>.json are the source; Chrome wants _locales/<locale>/messages.json. */
export function writeLocales(): void {
  const dir = join(src, "i18n");
  if (!existsSync(dir)) return;
  for (const locale of ["en", "zh_HK", "zh_TW"]) {
    // Hong Kong users whose Chrome reports zh-TW get the Cantonese copy too.
    const from = locale === "zh_TW" ? "zh_HK" : locale;
    const file = join(dir, `${from}.json`);
    if (!existsSync(file)) continue;
    const dest = join(out, "_locales", locale);
    mkdirSync(dest, { recursive: true });
    cpSync(file, join(dest, "messages.json"));
  }
}

/** onnxruntime-web loads its WebAssembly (and the .mjs glue) by name at run time. */
export function copyOrt(): void {
  const dist = join(root, "node_modules/onnxruntime-web/dist");
  if (!existsSync(dist)) return;
  mkdirSync(join(out, "ort"), { recursive: true });
  for (const name of [
    "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm",
  ])
    if (existsSync(join(dist, name))) cpSync(join(dist, name), join(out, "ort", name));
}

if (import.meta.main) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const builds = [
    build(pagesConfig()),
    ...CONTENT_SCRIPTS.filter(([entry]) => existsSync(join(src, entry))).map(([entry, file]) =>
      build(contentConfig(entry, file)),
    ),
  ];
  // Vite builds run one after the other in watch mode too; each keeps its own watcher.
  for (const b of builds) await b;
  writeManifest();
  writeLocales();
  copyOrt();
  console.log(watch ? "built dist/, watching for changes" : "built dist/");
}
