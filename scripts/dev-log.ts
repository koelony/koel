import { appendFileSync, mkdirSync, statSync, truncateSync } from "node:fs";
import { resolve } from "node:path";
import { DEV_LOG_HOST, DEV_LOG_PATH, DEV_LOG_PORT, parseDevEntry } from "../src/shared/dev-log";

const directory = resolve(import.meta.dir, "../.koel-debug");
const file = resolve(directory, "errors.ndjson");
mkdirSync(directory, { recursive: true, mode: 0o700 });

Bun.serve({
  hostname: DEV_LOG_HOST,
  port: DEV_LOG_PORT,
  maxRequestBodySize: 8192,
  async fetch(request) {
    if (new URL(request.url).pathname !== DEV_LOG_PATH || request.method !== "POST")
      return new Response(null, { status: 404 });
    const origin = request.headers.get("Origin");
    if (!origin || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))
      return new Response(null, { status: 403 });
    if (request.headers.get("Content-Type") !== "application/json")
      return new Response(null, { status: 415 });
    const entry = parseDevEntry(await request.json().catch(() => null));
    if (!entry) return new Response(null, { status: 400 });

    // Keep each line intact and cap disk use across collector restarts.
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= 512 * 1024) truncateSync(file, 0);
    appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`, {
      mode: 0o600,
    });
    return new Response(null, { status: 204 });
  },
});

appendFileSync(file, "", { mode: 0o600 });
console.log(`Koel debug collector is listening at http://${DEV_LOG_HOST}:${DEV_LOG_PORT}`);
console.log(`Log: ${file}`);
