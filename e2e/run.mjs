/**
 * End-to-end check in a real Chromium, with dist/ loaded unpacked. Not part of CI: it downloads
 * the model (1.17 GB) and needs WebGPU.
 *
 *   bun run build && bun run e2e            popup, download, transcribe, WhatsApp fixture
 *   bun run e2e -- --popup                  popup only (no download)
 *
 * The audio is FLEURS yue_hant_hk test clip 00 (CC BY 4.0), from the public model repo; the
 * expected text is the PyTorch reference for that clip. The WhatsApp step serves a stand-in
 * web.whatsapp.com page with one voice message (the same clip), so it checks Koel's own chain:
 * button, audio capture, decode, transcript. It does not check WhatsApp's real markup.
 *
 * Needs Playwright's Chromium once: bunx playwright install chromium
 */
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const CLIP =
  "https://raw.githubusercontent.com/koelony/qwen3-asr-cantonese-hk/main/web/test/wav/00.wav";
const EXPECTED =
  "此群島位於半島以北一百二十公里處，最大的島為喬治王子島，該島是人類定居點拉斯-埃斯特雷亞斯鎮的所在地。";
const popupOnly = process.argv.includes("--popup");

/** The model status line, its parts joined by spaces ("Ready 1.17 GB"). */
const statusOf = (page) =>
  page.locator("[role=status]").evaluate((el) =>
    [...el.childNodes]
      .map((n) => n.textContent.trim())
      .filter(Boolean)
      .join(" "),
  );

/** Bytes on disk under a folder: the profile should hold about one copy of the model. */
const sizeOf = (dir) =>
  readdirSync(dir, { withFileTypes: true }).reduce((a, e) => {
    const p = join(dir, e.name);
    return a + (e.isDirectory() ? sizeOf(p) : e.isFile() ? statSync(p).size : 0);
  }, 0);

const fail = (msg) => {
  console.error(`FAIL ${msg}`);
  process.exitCode = 1;
};

// A fresh profile per run, removed afterwards (it holds the 1.17 GB model).
const profile = mkdtempSync(join(tmpdir(), "koel-e2e-"));
const ctx = await chromium.launchPersistentContext(profile, {
  headless: !process.env.HEADED,
  channel: "chromium",
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  // biome-ignore lint/suspicious/noConfusingLabels: one early exit that still runs `finally`
  run: {
    let [sw] = ctx.serviceWorkers();
    sw ??= await ctx.waitForEvent("serviceworker");
    const id = new URL(sw.url()).host;

    // ---------- popup ----------
    const popup = await ctx.newPage();
    popup.on("pageerror", (e) => fail(`popup: ${e.message}`));
    await popup.setViewportSize({ width: 360, height: 760 });
    await popup.goto(`chrome-extension://${id}/popup/index.html`);
    await popup.locator("[data-status]").waitFor();
    // The popup only speaks up about WebGPU when it is missing.
    const noGpu = await popup.locator("[role=alert]").count();
    console.log(`popup: ${await statusOf(popup)}; WebGPU ${noGpu ? "missing" : "available"}`);
    if (popupOnly) break run;
    if (noGpu) fail("no WebGPU here; the rest needs it");

    // ---------- download ----------
    const t0 = Date.now();
    await popup.locator("section:has([data-status]) button").click();
    await popup
      .locator('[data-status="ready"], [data-status="error"]')
      .waitFor({ timeout: 30 * 60_000 });
    console.log(`download: ${await statusOf(popup)} in ${Math.round((Date.now() - t0) / 1000)} s`);

    // ---------- transcribe through the runtime ----------
    const wav = Buffer.from(await (await fetch(CLIP)).arrayBuffer()).toString("base64");
    const res = await popup.evaluate(async (b64) => {
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const buf = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes.buffer);
      const f = buf.getChannelData(0);
      const pcm = Int16Array.from(f, (x) => Math.max(-1, Math.min(1, x)) * 0x7fff);
      const pb = new Uint8Array(pcm.buffer);
      let s = "";
      for (let i = 0; i < pb.length; i += 0x8000)
        s += String.fromCharCode(...pb.subarray(i, i + 0x8000));
      const t = performance.now();
      const r = await chrome.runtime.sendMessage({
        type: "transcribe",
        pcm16: btoa(s),
        seconds: f.length / 16000,
      });
      return { ...r, wall: (performance.now() - t) / 1000 };
    }, wav);
    console.log(`transcribe: ${JSON.stringify(res)}`);
    if (res.text !== EXPECTED) fail("transcript differs from the reference");

    // ---------- WhatsApp stand-in ----------
    const clip = Buffer.from(wav, "base64");
    const page = `<!doctype html><body class="dark" style="background:#111b21;color:#e9edef">
<div role="row"><div data-id="false_1@c.us_A"><div>
  <div><button><span data-icon="audio-play"></span></button><div role="slider"></div></div>
</div></div></div>
<script>
document.querySelector("button").addEventListener("click", async () => {
  const buf = await fetch("/voice.wav").then((r) => r.arrayBuffer());
  const a = new Audio(URL.createObjectURL(new Blob([buf], { type: "audio/wav" })));
  a.play();
});
</script>`;
    await ctx.route("https://web.whatsapp.com/**", (route) =>
      new URL(route.request().url()).pathname === "/voice.wav"
        ? route.fulfill({ body: clip, contentType: "audio/wav" })
        : route.fulfill({ body: page, contentType: "text/html" }),
    );
    const wa = await ctx.newPage();
    await wa.goto("https://web.whatsapp.com/");
    const widget = wa.locator("koel-transcribe");
    await widget.locator(".koel-btn").click();
    const out = widget.locator(".koel-text, .koel-error");
    await out.waitFor({ timeout: 120_000 });
    const shown = await out.textContent();
    const shot = join(tmpdir(), "koel-e2e-whatsapp.png");
    await wa.screenshot({ path: shot });
    console.log(`whatsapp: ${shown} (screenshot ${shot})`);
    if (shown !== EXPECTED) fail("the WhatsApp widget shows something else");
  }
} finally {
  await ctx.close();
  console.log(`profile: ${(sizeOf(profile) / 1e9).toFixed(2)} GB on disk`);
  rmSync(profile, { recursive: true, force: true });
}
console.log(process.exitCode ? "e2e: FAILED" : "e2e: ok");
