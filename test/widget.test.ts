import { beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import type { GetText } from "../src/content/widget";
import { DICTS, fromDict } from "../src/i18n";

const REAL = readFileSync(join(import.meta.dir, "fixtures/whatsapp-voice-message.html"), "utf8");

// The widget runs in a page: give it one, and chrome.i18n in Cantonese.
const win = new Window();
Object.assign(globalThis, {
  document: win.document,
  getComputedStyle: win.getComputedStyle.bind(win),
  ResizeObserver: win.ResizeObserver,
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
  chrome: {
    i18n: {
      getMessage: fromDict(DICTS.zh_HK),
    },
  },
});
const { findVoiceMessages } = await import("../src/content/whatsapp-dom");
const { mountWidget } = await import("../src/content/widget");

beforeEach(() => {
  win.document.body.innerHTML = REAL;
});

function mount(
  getText: () => Promise<unknown> | ReturnType<GetText>,
  initial?: Parameters<typeof mountWidget>[2],
) {
  const [v] = findVoiceMessages(win.document as unknown as ParentNode, () => false);
  const meta = v.message.querySelector<HTMLElement>('[data-testid="msg-meta"]');
  const action = mountWidget(
    { anchor: v.anchor, duration: v.duration, meta },
    getText as never,
    initial,
  );
  const btn = () => action.shadowRoot?.querySelector<HTMLButtonElement>("button.action");
  const busy = () => action.shadowRoot?.querySelector<HTMLElement>("span.busy");
  const progress = () => action.shadowRoot?.querySelector<HTMLElement>('[role="progressbar"]');
  const textHost = () => v.message.querySelector<HTMLElement>('koel-transcribe[data-part="text"]');
  return { v, action, btn, busy, progress, textHost };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test("the widget shows queue position while waiting and a progress bar while active", async () => {
  let notify!: (position: number) => void;
  let finish!: (value: { ok: false; error: "no-model" }) => void;
  let subscribed = true;
  const pending = {
    result: new Promise<{ ok: false; error: "no-model" }>((resolve) => {
      finish = resolve;
    }),
    subscribe(listener: (position: number) => void) {
      notify = listener;
      listener(2);
      return () => {
        subscribed = false;
      };
    },
  };
  const { btn, busy, progress } = mount(() => pending);
  btn()?.click();
  expect(busy()?.textContent).toBe("排隊中 (2)");
  expect(progress()?.hidden).toBe(true);
  notify(1);
  expect(busy()?.textContent).toBe("排隊中 (1)");
  notify(0);
  expect(busy()?.textContent).toBe("轉緊文字…");
  expect(progress()?.hidden).toBe(false);
  finish({ ok: false, error: "no-model" });
  await settle();
  expect(busy()?.hidden).toBe(true);
  expect(subscribed).toBe(false);
});

// happy-dom has no layout, so nothing can be measured: the action takes its fallback place, its
// own line below the audio row. Placement on the duration's line is tested in placement.test.ts
// (boxes) and in the e2e check (a real browser).
test("without room on the duration's line the action gets its own line below the row", () => {
  const { v, action, btn, textHost } = mount(async () => ({ ok: true, text: "x" }));
  expect(v.anchor.nextElementSibling).toBe(action);
  expect(action.style.display).toBe("block");
  expect(btn()?.textContent).toBe("轉文字");
  expect(textHost()).toBeNull();
});

test("transcribe, hide and show again without a second run", async () => {
  let runs = 0;
  const { btn, textHost } = mount(async () => {
    runs++;
    return { ok: true, text: "收到，我哋七點喺門口等。", seconds: 4, backend: "test" };
  });
  btn()?.click();
  await settle();
  const host = textHost();
  // The transcript follows the action's own line.
  expect(host?.previousElementSibling?.getAttribute("data-part")).toBe("action");
  expect(host?.tagName.toLowerCase()).toBe("koel-transcribe");
  const para = host?.shadowRoot?.querySelector("p.text");
  expect(para?.textContent).toBe("收到，我哋七點喺門口等。");
  // No trailing room for the timestamp any more (it stays on the duration's line), and a copy button.
  expect(para?.querySelector(".spacer")).toBeNull();
  expect(para?.querySelector("button.copy")?.getAttribute("aria-label")).toBe("複製");
  expect(btn()?.textContent).toBe("收埋");

  btn()?.click();
  expect(host?.hidden).toBe(true);
  expect(btn()?.textContent).toBe("轉文字");
  btn()?.click();
  expect(host?.hidden).toBe(false);
  expect(runs).toBe(1);
});

test("a failure says why below the row and offers 再試", async () => {
  const { btn, textHost } = mount(async () => ({ ok: false, error: "no-model" }));
  btn()?.click();
  await settle();
  expect(textHost()?.shadowRoot?.querySelector("p.error")?.textContent).toBe(
    DICTS.zh_HK.errNoModel.message,
  );
  expect(btn()?.textContent).toBe("再試");
});

test("switching chats or removing the action mid-run does not inject a ghost transcript", async () => {
  let resolveRun!: (v: unknown) => void;
  const { action, btn, textHost } = mount(
    () =>
      new Promise((r) => {
        resolveRun = r;
      }),
  );
  btn()?.click();
  // Simulate undecorate() or chat switch removing the action host while the worker is still running.
  action.remove();
  resolveRun({ ok: true, text: "唔應該彈出嚟", seconds: 2, backend: "test" });
  await settle();
  expect(textHost()).toBeNull();
});

test("remounting after switching chats restores a cached transcript or attaches to an in-flight run", async () => {
  let calls = 0;
  const restored = mount(
    async () => {
      calls++;
      return { ok: true, text: "should not re-run" };
    },
    { transcript: "之前轉好咗嘅內容。" },
  );
  expect(restored.textHost()?.shadowRoot?.querySelector("p.text")?.textContent).toBe(
    "之前轉好咗嘅內容。",
  );
  expect(restored.btn()?.textContent).toBe("收埋");
  expect(calls).toBe(0);

  win.document.body.innerHTML = REAL;
  let finish!: (v: { ok: true; text: string; seconds: number; backend: string }) => void;
  const pending = new Promise<{ ok: true; text: string; seconds: number; backend: string }>((r) => {
    finish = r;
  });
  const resumed = mount(async () => ({ ok: false, error: "failed" }), { pending });
  expect(resumed.busy()?.hidden).toBe(false);
  expect(resumed.btn()?.hidden).toBe(true);
  finish({ ok: true, text: "轉完返嚟見到喇。", seconds: 3, backend: "test" });
  await settle();
  expect(resumed.textHost()?.shadowRoot?.querySelector("p.text")?.textContent).toBe(
    "轉完返嚟見到喇。",
  );
  expect(resumed.btn()?.textContent).toBe("收埋");
});
