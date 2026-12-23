import { beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { CAPTURE_AUDIO, FROM_MAIN } from "../src/content/bridge";
import type { GetText, InitialState } from "../src/content/widget";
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

function mount(getText: () => Promise<unknown> | ReturnType<GetText>, initial?: InitialState) {
  const [v] = findVoiceMessages(win.document as unknown as ParentNode, () => false);
  const meta = v.message.querySelector<HTMLElement>('[data-testid="msg-meta"]');
  const action = mountWidget(
    { anchor: v.anchor, duration: v.duration, meta },
    getText as never,
    initial,
  );
  const btn = () => action.shadowRoot?.querySelector<HTMLButtonElement>("button.action");
  const busy = () => action.shadowRoot?.querySelector<HTMLElement>('[role="status"]');
  const textHost = () => v.message.querySelector<HTMLElement>('koel-transcribe[data-part="text"]');
  return { v, action, btn, busy, textHost };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test("the widget shows queue position and announces when transcription starts", async () => {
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
  const { action, btn, busy } = mount(() => pending);
  btn()?.click();
  expect(busy()?.textContent).toBe("排隊中 (2)");
  notify(1);
  expect(busy()?.textContent).toBe("排隊中 (1)");
  notify(0);
  expect(busy()?.textContent).toBe("轉緊文字…");
  expect(action.shadowRoot?.querySelector('[role="progressbar"]')).toBeNull();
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
  expect(para?.querySelector(".spacer")).toBeNull();
  expect(para?.nextElementSibling?.matches("button.copy[aria-label='複製']:not([hidden])")).toBe(
    true,
  );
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
  expect(textHost()?.shadowRoot?.querySelector<HTMLButtonElement>("button.copy")?.hidden).toBe(
    true,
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

// ---------------- Koelony Cloud ----------------

const RESET = "2026-12-27T16:00:00Z"; // Monday 28 December, 00:00 in Hong Kong

/** What the message shows below its row: the text, the line under it, and whether Copy is there. */
function shown(textHost: () => HTMLElement | null) {
  const root = textHost()?.shadowRoot;
  const [para, note] = root?.querySelectorAll("p") ?? [];
  return {
    text: para?.classList.contains("text") ? para.textContent : "",
    error: para?.classList.contains("error") ? para.textContent : note?.textContent,
    copy: root?.querySelector<HTMLButtonElement>("button.copy")?.hidden === false,
  };
}

test.each([
  ["signed-out", DICTS.zh_HK.errSignedOut.message],
  ["rate-limited", DICTS.zh_HK.errRateLimited.message],
  ["cloud-busy", DICTS.zh_HK.errCloudBusy.message],
  ["cloud-unavailable", DICTS.zh_HK.errCloudUnavailable.message],
  ["offline", DICTS.zh_HK.errOffline.message],
])("Koelony Cloud's %s is explained, with 再試", async (error, message) => {
  const { btn, textHost } = mount(async () => ({ ok: false, error }));
  btn()?.click();
  await settle();
  expect(shown(textHost)).toEqual({ text: "", error: message, copy: false });
  expect(btn()?.textContent).toBe("再試");
});

test("no words left says when they come back, in Hong Kong time", async () => {
  const { btn, textHost } = mount(async () => ({ ok: false, error: "no-words", resetsAt: RESET }));
  btn()?.click();
  await settle();
  // The ICU in macOS also puts a space before the day of the week.
  const error = shown(textHost).error?.replace("日 週", "日週");
  expect(error).toBe(fromDict(DICTS.zh_HK)("errNoWords", ["12月28日週一 00:00"]));
  expect(error).toContain("12月28日週一 00:00");
  expect(btn()?.textContent).toBe("再試");
});

test.each([[undefined], [""], ["soon"]])(
  "no words left without a usable reset time (%p) leaves no hole in the sentence",
  async (resetsAt) => {
    const { btn, textHost } = mount(async () => ({ ok: false, error: "no-words", resetsAt }));
    btn()?.click();
    await settle();
    expect(shown(textHost).error).toBe(DICTS.zh_HK.errCloudUnavailable.message);
  },
);

test("a code this version does not know is still a plain failure", async () => {
  const { btn, textHost } = mount(async () => ({ ok: false, error: "brand-new" }));
  btn()?.click();
  await settle();
  expect(shown(textHost).error).toBe(DICTS.zh_HK.errFailed.message);
});

const partly = (reason: string) => fromDict(DICTS.zh_HK)("errPartial", [reason]);

test("text that stops part of the way shows with the reason; a retry replaces it", async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
  let finish!: (v: unknown) => void;
  const runs = [
    Promise.resolve({ ok: false, error: "cloud-busy", partial: "收到，我哋七點" }),
    // Fails before it gets anywhere: what there was stays.
    Promise.resolve({ ok: false, error: "offline" }),
    new Promise((r) => {
      finish = r;
    }),
  ];
  const { btn, busy, textHost } = mount(() => runs.shift() as Promise<unknown>);
  btn()?.click();
  await settle();
  expect(shown(textHost)).toEqual({
    text: "收到，我哋七點",
    error: partly(DICTS.zh_HK.errCloudBusy.message),
    copy: true,
  });
  expect(btn()?.textContent).toBe("再試");
  textHost()?.shadowRoot?.querySelector<HTMLButtonElement>("button.copy")?.click();
  await settle();
  expect(copied).toEqual(["收到，我哋七點"]);

  btn()?.click();
  await settle();
  expect(shown(textHost)).toEqual({
    text: "收到，我哋七點",
    error: partly(DICTS.zh_HK.errOffline.message),
    copy: true,
  });

  // While it tries again the text stays, without the old reason.
  btn()?.click();
  await settle();
  expect(busy()?.textContent).toBe("轉緊文字…");
  expect(btn()?.hidden).toBe(true);
  expect(shown(textHost)).toEqual({ text: "收到，我哋七點", error: "", copy: true });

  finish({ ok: true, text: "收到，我哋七點喺門口等。", seconds: 4, backend: "cloud" });
  await settle();
  expect(shown(textHost)).toEqual({ text: "收到，我哋七點喺門口等。", error: "", copy: true });
  expect(btn()?.textContent).toBe("收埋");
  textHost()?.shadowRoot?.querySelector<HTMLButtonElement>("button.copy")?.click();
  await settle();
  expect(copied.at(-1)).toBe("收到，我哋七點喺門口等。");
});

test("empty partial text is a plain error", async () => {
  const { btn, textHost } = mount(async () => ({ ok: false, error: "offline", partial: "" }));
  btn()?.click();
  await settle();
  expect(shown(textHost)).toEqual({
    text: "",
    error: DICTS.zh_HK.errOffline.message,
    copy: false,
  });
});

test("remounting brings partial text back, with the reason and 再試, also during a retry", async () => {
  const failure = { ok: false, error: "offline", partial: "收到，" } as const;
  let runs = 0;
  const back = mount(
    async () => {
      runs++;
      return { ok: true, text: "收到，七點見。", seconds: 2, backend: "cloud" };
    },
    { failure },
  );
  expect(shown(back.textHost)).toEqual({
    text: "收到，",
    error: partly(DICTS.zh_HK.errOffline.message),
    copy: true,
  });
  expect(back.btn()?.textContent).toBe("再試");
  expect(runs).toBe(0);
  back.btn()?.click();
  await settle();
  expect(runs).toBe(1);
  expect(shown(back.textHost)).toEqual({ text: "收到，七點見。", error: "", copy: true });

  win.document.body.innerHTML = REAL;
  const retrying = mount(async () => ({ ok: false, error: "failed" }), {
    failure,
    pending: new Promise(() => {}),
  });
  expect(retrying.busy()?.hidden).toBe(false);
  expect(shown(retrying.textHost)).toEqual({ text: "收到，", error: "", copy: true });
});

// happy-dom has no layout; the boxes and the zoom are given.
test("the text clears the hanging duration under CSS zoom too", async () => {
  const { v, btn, textHost } = mount(async () => ({ ok: false, error: "offline" }));
  const box = (bottom: number) => () => ({ bottom }) as DOMRect;
  Object.assign(v.anchor, { getBoundingClientRect: box(100) });
  Object.assign(v.duration as HTMLElement, { getBoundingClientRect: box(109) });
  const clear = () => textHost()?.style.getPropertyValue("--koel-clear");
  btn()?.click();
  await settle();
  expect(clear()).toBe("15px");
  Object.defineProperty(v.anchor, "currentCSSZoom", { value: 0.5 });
  btn()?.click();
  await settle();
  expect(clear()).toBe("24px");
});

// whatsapp.ts itself. The page's helper, the audio decoder and the service worker are played here.
test("a message WhatsApp draws again shows its partial text, the reason and 再試 again", async () => {
  const answers = [
    { ok: false, error: "cloud-busy", partial: "收到，" },
    { ok: false, error: "offline" },
    { ok: true, text: "收到，七點見。", seconds: 1, backend: "cloud" },
  ];
  const asked: { clickedAt: number }[] = [];
  let settings!: (changes: object, area: string) => void;
  let mutated!: () => void;
  const names = ["window", "MutationObserver", "CustomEvent", "OfflineAudioContext"] as const;
  const before = names.map((name) => [name, Reflect.get(globalThis, name)]);
  const { chrome: page } = globalThis;
  Object.assign(globalThis, {
    __KOEL_DEBUG__: false,
    window: win,
    // happy-dom holds an observer's callback in a WeakRef only: it stops after a garbage collection.
    MutationObserver: class {
      constructor(callback: typeof mutated) {
        mutated = callback;
      }
      observe() {}
      disconnect() {}
    },
    CustomEvent: win.CustomEvent,
    OfflineAudioContext: class {
      decodeAudioData = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { numberOfChannels: 1, getChannelData: () => new Float32Array(16000) };
      };
    },
    chrome: {
      ...page,
      runtime: {
        sendMessage: async (request: (typeof asked)[number]) => {
          asked.push(request);
          return answers.shift();
        },
      },
      storage: {
        sync: { get: async () => ({}) },
        onChanged: {
          addListener: (listener: typeof settings) => {
            settings = listener;
          },
        },
      },
    },
  });
  win.document.addEventListener(CAPTURE_AUDIO, (e) => {
    const { detail: id } = e as unknown as CustomEvent<number>;
    const data = { source: FROM_MAIN, type: "audio", id, mime: "", data: new ArrayBuffer(1) };
    win.dispatchEvent(new win.MessageEvent("message", { source: win, data }));
  });
  const part = (name: string) =>
    win.document.querySelector(`koel-transcribe[data-part="${name}"]`) as HTMLElement | null;
  const btn = () => part("action")?.shadowRoot?.querySelector<HTMLButtonElement>("button.action");
  const until = async (done: () => unknown) => {
    const end = performance.now() + 20_000;
    while (!done()) {
      if (performance.now() > end) throw new Error(`never happened: ${done}`);
      await settle();
    }
  };
  /** A new element for the same message, as when it scrolls out of the list and back. */
  const draw = async () => {
    win.document.body.innerHTML = `<div data-id="message-1">${REAL}</div>`;
    mutated();
    await until(btn);
  };
  const press = async () => {
    const left = answers.length;
    btn()?.click();
    const clicked = Date.now();
    await until(() => answers.length < left && btn()?.hidden === false);
    // Koelony Cloud only gets what was clicked after it was chosen, so this is not the time it is sent.
    expect(asked.at(-1)?.clickedAt).toBeWithin(clicked - 1000, clicked + 1);
  };
  try {
    await import("../src/content/whatsapp");
    await until(() => mutated);
    await draw();
    expect(shown(() => part("text")).text).toBe("");
    for (const reason of [DICTS.zh_HK.errCloudBusy.message, DICTS.zh_HK.errOffline.message]) {
      await press();
      const failed = { text: "收到，", error: partly(reason), copy: true };
      expect(shown(() => part("text"))).toEqual(failed);
      await draw();
      expect(shown(() => part("text"))).toEqual(failed);
      expect(btn()?.textContent).toBe("再試");
    }
    await press();
    await draw();
    expect(shown(() => part("text"))).toEqual({ text: "收到，七點見。", error: "", copy: true });
    expect(answers).toEqual([]);
  } finally {
    // Off in the popup: Koel leaves the page.
    settings({ settings: { newValue: { apps: { whatsapp: false } } } }, "sync");
    expect(part("action")).toBeNull();
    Object.assign(globalThis, Object.fromEntries(before), { chrome: page });
  }
}, 30_000);
