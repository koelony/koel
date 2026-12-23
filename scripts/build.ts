/**
 * Builds the extension into dist/, ready for chrome://extensions "Load unpacked".
 *
 *   bun run build            one build
 *   bun run dev              rebuild on change (reload the extension in Chrome afterwards)
 *   bun run build --debug    opt in to local error reporting
 *
 * Two kinds of output, because Chrome loads them differently:
 * - Extension pages and the service worker (popup, offscreen document, background): one Vite build,
 *   ES modules with shared chunks.
 * - Content scripts: one IIFE each, with no imports, since Chrome injects them as classic scripts.
 *
 * onnxruntime-web's WebAssembly is emitted by Vite as an asset of the worker, so it ships inside
 * the extension; nothing is loaded from a CDN (MV3 forbids remote code anyway).
 *
 * Then src/manifest.json is written with the version from package.json, and the locale files
 * from src/i18n/ are written to _locales/.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build, type InlineConfig } from "vite";
import { DEV_LOG_HOST } from "../src/shared/dev-log";

const root = resolve(import.meta.dir, "..");
const src = join(root, "src");
const out = join(root, "dist");
const watch = process.argv.includes("--watch");
const debug = process.argv.includes("--debug");
const define = { __KOEL_DEBUG__: JSON.stringify(debug) };

/** The Web Store item's public key: with it an unpacked build gets the store's ID, for sign-in. */
const STORE_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxOZi3wKeNaYki4skvpdbzEJO+CczZJIpd+CUk1Hyj+T506gND6xAkDHo+yGBv0ZUBJp3uf3W9NaHBfsne5EQujtPrKBp1H776BEKjdXft4CamgdMi5/8grTEkNUxUuSVxIUmFObRlcAnuwhjVUyeVv/wKHyVDbjJB9KvnF9/iZyL/eZGPxU2vaqpia1JgSDxKQLbnA8cD06CWCwQoeiJxSj0omC49jRQnVtBHc3zaIcE79CHXUZuqRaUBJANEF5ZZnRjVG+GZDyiGmwG3JiNWY/j2H86K+Hn2Ra6Ki0EsMgD6bjmqtuaJR8ZoCGHadjtY6huPTPo646iyNoW+q231QIDAQAB";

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

/** The repo's vite.config.ts (React, Tailwind) under every build. */
const configFile = join(root, "vite.config.ts");

function pagesConfig(): InlineConfig {
  return {
    configFile,
    define,
    root: src,
    base: "/",
    publicDir: join(root, "public"),
    logLevel: "warn",
    build: {
      outDir: out,
      emptyOutDir: false,
      target: "chrome121",
      modulePreload: false,
      sourcemap: watch || debug ? "inline" : false,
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
    configFile,
    define,
    root: src,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir: out,
      emptyOutDir: false,
      target: "chrome121",
      sourcemap: watch || debug ? "inline" : false,
      watch: watch ? {} : null,
      lib: { entry: join(src, entry), formats: ["iife"], name: "koel", fileName: () => file },
    },
  };
}

export function manifestFor(debug: boolean) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(src, "manifest.json"), "utf8"));
  manifest.version = pkg.version;
  if (debug) {
    manifest.host_permissions.push(`http://${DEV_LOG_HOST}/*`);
    // The store refuses a key, so only a --debug build has it.
    manifest.key = STORE_KEY;
  }
  return manifest;
}

export function writeManifest(): void {
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifestFor(debug), null, 2)}\n`);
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
  console.log(watch ? "built dist/, watching for changes" : "built dist/");
}
