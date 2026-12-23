/**
 * What to check before a retest, on one small page: the shipped WhatsApp widget
 * (src/content/widget.ts, option C) in every state on a WhatsApp-like bubble, and the toolbar icon
 * in both sets on light and dark Chrome toolbars. scripts/preview.ts bundles it into
 * preview/retest.html. Sample texts are invented.
 */

import light16 from "../../public/icons/icon-16.png";
import light32 from "../../public/icons/icon-32.png";
import light48 from "../../public/icons/icon-48.png";
import light128 from "../../public/icons/icon-128.png";
import dark16 from "../../public/icons/icon-dark-16.png";
import dark32 from "../../public/icons/icon-dark-32.png";
import dark48 from "../../public/icons/icon-dark-48.png";
import dark128 from "../../public/icons/icon-dark-128.png";
import { mountWidget, type Result } from "../../src/content/widget";
import { DICTS, fromDict, type MessageKey } from "../../src/i18n";
import pageCss from "./retest.css?inline";
import { bubble, type Side } from "./whatsapp/bubble";
import css from "./whatsapp/whatsapp.css?inline";

// The widget reads its copy through chrome.i18n (when it renders): Cantonese, then English.
let copy = fromDict(DICTS.zh_HK);
Object.assign(globalThis, {
  chrome: {
    i18n: { getMessage: (key: MessageKey, subs?: string[]) => copy(key, subs) },
  },
});

const SAMPLES = {
  short: "收到，我哋七點喺門口等。",
  // Latin and digits in the mix, to check justification leaves no odd gaps around them.
  long: "OK，我啱啱落咗車，而家行緊過嚟，大概再10分鐘到。你哋可以先入去攞位，唔使等我。記得幫我叫多杯凍檸茶，少甜走冰，唔該晒！如果客滿就打電話俾我。",
};
const text = (text: string): Result => ({ ok: true, text, seconds: 4, backend: "preview" });

type State = {
  label: string;
  duration?: string;
  /** What each run comes back with; "working" never does. */
  runs: (Result | "working")[];
  /** How often the action is pressed: once for each run, unless given. */
  presses?: number;
};
const STATES: State[] = [
  { label: "未撳", runs: [] },
  { label: "轉緊", runs: ["working"] },
  { label: "短文字", runs: [text(SAMPLES.short)] },
  { label: "長文字（3 行以上）", runs: [text(SAMPLES.long)], duration: "0:21" },
  { label: "收埋咗", runs: [text(SAMPLES.short)], presses: 2 },
  { label: "失敗", runs: [{ ok: false, error: "failed" }] },
];
/** What Koelony Cloud can answer instead of the whole text. */
const PARTIAL: Result = { ok: false, error: "cloud-busy", partial: SAMPLES.long };
const CLOUD_STATES: State[] = [
  { label: "登出咗", runs: [{ ok: false, error: "signed-out" }] },
  {
    label: "字數用晒",
    runs: [{ ok: false, error: "no-words", resetsAt: "2031-12-29T00:00:00+08:00" }],
  },
  { label: "太多請求", runs: [{ ok: false, error: "rate-limited" }] },
  { label: "繁忙", runs: [{ ok: false, error: "cloud-busy" }] },
  { label: "用唔到", runs: [{ ok: false, error: "cloud-unavailable" }] },
  { label: "離線", runs: [{ ok: false, error: "offline" }] },
  { label: "得一部分", runs: [PARTIAL], duration: "0:48" },
  { label: "得一部分，再試緊", runs: [PARTIAL, "working"], duration: "0:48" },
];
const TILES: { theme: "dark" | "light"; side: Side; label: string }[] = [
  { theme: "dark", side: "in", label: "Dark, incoming" },
  { theme: "dark", side: "out", label: "Dark, outgoing" },
  { theme: "light", side: "in", label: "Light, incoming" },
  { theme: "light", side: "out", label: "Light, outgoing" },
];

function el(tag: string, cls = "", text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

for (const s of [css, pageCss]) {
  const style = document.createElement("style");
  style.textContent = s;
  document.head.append(style);
}
document.body.className = "wa-page";
const main = document.getElementById("main");

// ---------- The widget ----------
const widgets = el("div", "");
main?.append(widgets);

async function press(action: HTMLElement, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    action.shadowRoot?.querySelector<HTMLButtonElement>("button.action")?.click();
    await new Promise((r) => setTimeout(r, 0));
  }
}

/** The widget on every kind of bubble, a row for each state. Done when all have been pressed. */
async function table(title: string, states: State[]): Promise<void> {
  const section = el("section", "");
  const grid = el("div", "rt-grid");
  grid.append(el("div", ""), ...TILES.map((t) => el("div", "rt-head", t.label)));
  section.append(el("h2", "", title), grid);
  widgets.append(section);
  const pressed: Promise<void>[] = [];
  for (const { label, duration = "0:04", runs, presses = runs.length } of states) {
    grid.append(el("div", "rt-state", label));
    for (const t of TILES) {
      const cell = el("div", "rt-cell");
      const chat = el("div", "wa");
      chat.dataset.theme = t.theme;
      const b = bubble(t.side, {
        author: t.side === "in" ? "Person" : undefined,
        duration,
        time: "14:39",
      });
      chat.append(b.root);
      cell.append(chat);
      grid.append(cell);
      const left = [...runs];
      const action = mountWidget({ anchor: b.audioRow, duration: b.duration, meta: b.meta }, () => {
        const run = left.shift();
        return run && run !== "working" ? Promise.resolve(run) : new Promise(() => {});
      });
      pressed.push(press(action, presses));
    }
  }
  await Promise.all(pressed);
}

async function drawWidgets(): Promise<void> {
  await table("WhatsApp：轉文字（option C）", STATES);
  await table("Koelony Cloud 轉唔到", CLOUD_STATES);
  copy = fromDict(DICTS.en);
  await table("Koelony Cloud 轉唔到（English）", CLOUD_STATES);
}
void drawWidgets();

// ---------- The icon ----------
const ICONS = {
  light: { 16: light16, 32: light32, 48: light48, 128: light128 },
  dark: { 16: dark16, 32: dark32, 48: dark48, 128: dark128 },
};
const TOOLBARS = [
  { name: "Light toolbar (#ffffff)", bg: "#ffffff", fg: "#1f1f1f" },
  { name: "Dark toolbar (#3c3c3c)", bg: "#3c3c3c", fg: "#e3e3e3" },
  { name: "Dark toolbar (#202124)", bg: "#202124", fg: "#e3e3e3" },
];
const icons = el("section", "");
icons.append(
  el("h2", "", "Toolbar icon: 而家 vs 反白（K 白、雀黑）"),
  el(
    "p",
    "lede",
    "Each strip is a toolbar at 1x: the icon at 16 px, as Chrome draws an action (32 px on a 2x screen). The toolbar colours are approximations of Chrome's light and dark themes. With the automatic switch, light Chrome shows 而家 and dark Chrome shows 反白.",
  ),
);
for (const tb of TOOLBARS) {
  const strip = el("div", "rt-toolbar");
  strip.style.background = tb.bg;
  strip.style.color = tb.fg;
  strip.append(el("span", "rt-omni", "koelony.com"));
  for (const [variant, label] of [
    ["light", "而家"],
    ["dark", "反白"],
  ] as const) {
    const slot = el("span", "rt-slot");
    const img = document.createElement("img");
    img.src = ICONS[variant][16];
    img.srcset = `${ICONS[variant][16]} 1x, ${ICONS[variant][32]} 2x`;
    img.width = 16;
    img.height = 16;
    img.alt = label;
    slot.append(img, el("small", "", label));
    strip.append(slot);
  }
  const fig = el("figure", "rt-fig");
  fig.append(strip, el("figcaption", "", tb.name));
  icons.append(fig);
}
const sizes = el("div", "rt-sizes");
for (const variant of ["light", "dark"] as const) {
  const row = el("div", "rt-size-row");
  row.append(el("span", "rt-size-label", variant === "light" ? "而家" : "反白"));
  for (const px of [16, 32, 48, 128] as const) {
    const img = document.createElement("img");
    img.src = ICONS[variant][px];
    img.width = px;
    img.height = px;
    img.alt = `${px}px`;
    const f = el("figure", "rt-size");
    f.append(img, el("figcaption", "", `${px}`));
    row.append(f);
  }
  sizes.append(row);
}
icons.append(sizes);
main?.append(icons);
