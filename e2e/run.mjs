/**
 * End-to-end check in a real Chromium, with dist/ loaded unpacked. Not part of CI: it downloads
 * the model (1.17 GB) and needs WebGPU.
 *
 *   bun run build && bun run e2e            popup, download, transcribe, WhatsApp fixture
 *   bun run e2e -- --popup                  popup only (no download)
 *   bun run e2e -- --block-hf               Hugging Face unreachable: the download must fall back
 *                                           to the demo's host
 *
 * The audio is FLEURS yue_hant_hk test clip 00 (CC BY 4.0), from the public model repo; the
 * expected text is the PyTorch reference for that clip. The WhatsApp step serves a stand-in
 * web.whatsapp.com page holding the real markup of one voice message
 * (test/fixtures/whatsapp-voice-message.html) whose play button plays the same clip, so it checks
 * detection on that markup and Koel's chain: button, audio capture, decode, transcript. WhatsApp's
 * own scripts (how it really plays audio) are not part of it.
 *
 * Needs Playwright's Chromium once: bunx playwright install chromium
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
/** One real WhatsApp Web voice message (see the file's comment). */
const VOICE_MESSAGE = readFileSync(join(ROOT, "test/fixtures/whatsapp-voice-message.html"), "utf8");
const CLIP =
  "https://raw.githubusercontent.com/koelony/qwen3-asr-cantonese-hk/9e621373c6b109bce7c51f0c65a2ad802b915aad/web/test/wav/00.wav";
const EXPECTED =
  "此群島位於半島以北一百二十公里處，最大的島為喬治王子島，該島是人類定居點拉斯-埃斯特雷亞斯鎮的所在地。";
const popupOnly = process.argv.includes("--popup");
const blockHf = process.argv.includes("--block-hf");

/** Read the fixture before spending time and disk space downloading the model. */
async function loadClip() {
  if (process.env.KOEL_E2E_CLIP) return readFileSync(process.env.KOEL_E2E_CLIP);
  const response = await fetch(CLIP);
  if (!response.ok)
    throw new Error(
      `Test clip returned HTTP ${response.status}. Set KOEL_E2E_CLIP to web/test/wav/00.wav from the model repository.`,
    );
  return Buffer.from(await response.arrayBuffer());
}

const clip = popupOnly ? null : await loadClip();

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
  args: [
    "--mute-audio",
    `--disable-extensions-except=${DIST}`,
    `--load-extension=${DIST}`,
    // Hugging Face and its CDN do not resolve: the model must come from the fallback.
    ...(blockHf
      ? ["--host-resolver-rules=MAP huggingface.co ~NOTFOUND, MAP *.hf.co ~NOTFOUND"]
      : []),
  ],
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
    const model = await popup.evaluate(async () => (await chrome.storage.local.get("model")).model);
    console.log(
      `download: ${await statusOf(popup)} from ${model?.source} in ${Math.round((Date.now() - t0) / 1000)} s`,
    );
    const want = blockHf ? "fallback" : "primary";
    if (model?.source !== want) fail(`the model came from ${model?.source}, not the ${want}`);

    // ---------- transcribe through the runtime ----------
    const wav = clip.toString("base64");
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
    // The real markup of one voice message; its play button plays the clip through a blob: URL
    // and an Audio element, as WhatsApp does.
    const page = `<!doctype html><meta charset="utf-8"><body class="dark" style="background:#111b21;color:#e9edef">
<style>
  /* Two of WhatsApp's generated classes, enough for the duration to hang under the waveform as it
     does on WhatsApp: x1n2onr6 is position: relative, x10l6tqk is position: absolute. */
  .x1n2onr6 { position: relative; }
  .x10l6tqk { position: absolute; }
  /* The bubble: 6 px around the content, as measured on real WhatsApp Web. */
  [data-testid="msg-container"] { width: 300px; padding: 6px; font: 14px / 19px system-ui; background: #202c33; border-radius: 7.5px; }
  [role="slider"] canvas { display: block; }
  /* The duration hangs under the waveform; the timestamp sits at the bubble's bottom right, on the
     duration's line (as on real WhatsApp, where it once covered our action). */
  [data-testid="msg-container"] div.x10l6tqk[aria-hidden="true"] { top: 30px; left: 0; font-size: 11px; line-height: 15px; }
  [data-testid="msg-container"] div.x10l6tqk:has(> [data-testid="msg-meta"]) { right: 7px; bottom: 0; font-size: 11px; line-height: 15px; }
</style>
<div role="application">${VOICE_MESSAGE}</div>
<script>
// Put the timestamp exactly on the duration's line: lift it by the difference.
{
  const duration = document.querySelector('[data-testid="msg-container"] div.x10l6tqk[aria-hidden="true"]');
  const meta = document.querySelector('[data-testid="msg-meta"]').parentElement;
  const lift = meta.getBoundingClientRect().top - duration.getBoundingClientRect().top;
  meta.style.bottom = lift + "px";
}
const play = [...document.querySelectorAll("button")].find((b) => b.querySelector("svg > title"));
play.addEventListener("click", async () => {
  const buf = await fetch("/voice.wav").then((r) => r.arrayBuffer());
  const a = new Audio(URL.createObjectURL(new Blob([buf], { type: "audio/ogg; codecs=opus" })));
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
    const action = wa.locator('koel-transcribe[data-part="action"] button.action');
    await action.waitFor();
    // The action sits on the duration's line, clear of the duration and of the timestamp.
    const clear = () =>
      wa.evaluate(() => {
        const r = (el) => el.getBoundingClientRect();
        const hit = (a, b) =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const a = r(document.querySelector('koel-transcribe[data-part="action"]'));
        const d = r(
          document.querySelector('[data-testid="msg-container"] div.x10l6tqk[aria-hidden="true"]'),
        );
        const m = r(document.querySelector('[data-testid="msg-meta"]'));
        // The audio row: from the slider up to the first box whose parent holds the timestamp.
        let row = document.querySelector('[role="slider"]');
        while (row.parentElement && !row.parentElement.querySelector('[data-testid="msg-meta"]'))
          row = row.parentElement;
        const ro = r(row);
        const bubble = r(document.querySelector('[data-testid="msg-container"]'));
        const t = document.querySelector('koel-transcribe[data-part="text"]');
        const tr = t && !t.hidden ? r(t) : null;
        const para = tr ? t.shadowRoot.querySelector("p.text") : null;
        const copy = para ? t.shadowRoot.querySelector("button.copy:not([hidden])") : null;
        const copyRect = copy ? r(copy) : null;
        const css = para ? getComputedStyle(para) : null;
        const padding = css ? [parseFloat(css.paddingLeft), parseFloat(css.paddingRight)] : null;
        return {
          onLine: Math.abs(a.top - d.top) < 2,
          metaOnLine: Math.abs(m.top - d.top) < 2,
          hitsMeta: hit(a, m),
          hitsDuration: hit(a, d),
          // Where the timestamp sits relative to the audio row: must not move.
          meta: [Math.round((m.top - ro.top) * 10) / 10, Math.round((m.left - ro.left) * 10) / 10],
          // The transcript's insets from the bubble's edges: must be equal.
          insets: tr
            ? [tr.left - bubble.left, bubble.right - tr.right].map(
                (v, i) => Math.round((v + (padding?.[i] ?? 0)) * 10) / 10,
              )
            : null,
          padding,
          copyAtCorner: copyRect
            ? Math.abs(copyRect.right - (tr.right - padding[1])) < 1 &&
              Math.abs(copyRect.bottom - tr.bottom) < 1 &&
              copyRect.top >= r(para).bottom &&
              copyRect.bottom <= bubble.bottom
            : null,
          // How far each line of the text stops short of the text box's right edge.
          lineGaps: (() => {
            if (!para?.firstChild) return null;
            const range = document.createRange();
            range.selectNodeContents(para.firstChild);
            const ends = new Map();
            for (const rect of range.getClientRects()) {
              const line = Math.round(rect.top);
              ends.set(line, Math.max(ends.get(line) ?? 0, rect.right));
            }
            const rightEdge = r(para).right - padding[1];
            return [...ends.values()].map((right) => Math.round((rightEdge - right) * 10) / 10);
          })(),
        };
      });
    const before = await clear();
    console.log(`whatsapp: before ${JSON.stringify(before)}`);
    if (!before.metaOnLine) fail("the stand-in's timestamp is not on the duration's line");
    if (!before.onLine || before.hitsMeta || before.hitsDuration)
      fail("the action is not on the duration's line clear of the duration and the timestamp");
    await action.click();
    const out = wa.locator('koel-transcribe[data-part="text"]').locator("p.text, p.error");
    await out.waitFor({ timeout: 120_000 });
    const shown = await out.textContent();
    const shot = join(tmpdir(), "koel-e2e-whatsapp.png");
    await wa.screenshot({ path: shot });
    console.log(`whatsapp: ${shown} (screenshot ${shot})`);
    if (shown !== EXPECTED) fail("the WhatsApp widget shows something else");
    const after = await clear();
    console.log(`whatsapp: with the transcript ${JSON.stringify(after)}`);
    if (after.hitsMeta || after.hitsDuration)
      fail("with the transcript, the action covers the time or the duration");
    if (
      Math.abs(after.meta[0] - before.meta[0]) > 1 ||
      Math.abs(after.meta[1] - before.meta[1]) > 1
    )
      fail("the transcript moved WhatsApp's timestamp");
    if (!after.insets || Math.abs(after.insets[0] - after.insets[1]) > 1)
      fail("the transcript's left and right insets differ");
    if (after.padding?.[0] !== 4 || after.padding[1] !== 4)
      fail("the transcript must have 4 px of added padding on each side");
    if (!after.copyAtCorner) fail("the copy button is not at the bottom right of the message");
    // Every full line ends at the right edge (justified); only the last may stop short.
    if (
      !after.lineGaps ||
      after.lineGaps.length < 2 ||
      after.lineGaps.slice(0, -1).some((g) => g > 1)
    )
      fail("the transcript's full lines do not end at the right edge");
    // The action now hides the transcript, and shows it again without another run.
    const hideLabel = await action.textContent();
    await action.click();
    const hidden = await wa.locator('koel-transcribe[data-part="text"]').isHidden();
    await action.click();
    const back = await out.isVisible();
    console.log(`whatsapp: action "${hideLabel}", hides: ${hidden}, shows again: ${back}`);
    if (!hidden || !back) fail("hide / show again does not work");
  }
} finally {
  await ctx.close();
  console.log(`profile: ${(sizeOf(profile) / 1e9).toFixed(2)} GB on disk`);
  rmSync(profile, { recursive: true, force: true });
}
console.log(process.exitCode ? "e2e: FAILED" : "e2e: ok");
