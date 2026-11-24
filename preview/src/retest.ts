/**
 * What Sennett checks before retesting, on one small page: the shipped WhatsApp widget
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
import { mountWidget } from "../../src/content/widget";
import { DICTS } from "../../src/i18n";
import pageCss from "./retest.css?inline";
import { bubble, type Side } from "./whatsapp/bubble";
import css from "./whatsapp/whatsapp.css?inline";

// The widget reads its copy through chrome.i18n (when it renders): give it Cantonese.
Object.assign(globalThis, {
  chrome: {
    i18n: {
      getMessage: (k: string) =>
        (DICTS.zh_HK as Record<string, { message: string }>)[k]?.message ?? "",
    },
  },
});

const SAMPLES = {
  short: "收到，我哋七點喺門口等。",
  // Latin and digits in the mix, to check justification leaves no odd gaps around them.
  long: "OK，我啱啱落咗車，而家行緊過嚟，大概再10分鐘到。你哋可以先入去攞位，唔使等我。記得幫我叫多杯凍檸茶，少甜走冰，唔該晒！如果客滿就打電話俾我。",
};

type State = "idle" | "working" | "short" | "long" | "hidden" | "failed";
const STATES: { key: State; label: string }[] = [
  { key: "idle", label: "未撳" },
  { key: "working", label: "轉緊" },
  { key: "short", label: "短文字" },
  { key: "long", label: "長文字（3 行以上）" },
  { key: "hidden", label: "收埋咗" },
  { key: "failed", label: "失敗" },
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
const widgets = el("section", "");
widgets.append(el("h2", "", "WhatsApp：轉文字（option C）"));
const grid = el("div", "rt-grid");
grid.append(el("div", ""));
for (const t of TILES) grid.append(el("div", "rt-head", t.label));
widgets.append(grid);
main?.append(widgets);

const presses: Promise<void>[] = [];
for (const state of STATES) {
  grid.append(el("div", "rt-state", state.label));
  for (const t of TILES) {
    const cell = el("div", "rt-cell");
    const chat = el("div", "wa");
    chat.dataset.theme = t.theme;
    const b = bubble(t.side, {
      author: t.side === "in" ? "Person" : undefined,
      duration: state.key === "long" ? "0:21" : "0:04",
      time: "14:39",
    });
    chat.append(b.root);
    cell.append(chat);
    grid.append(cell);
    const text = state.key === "long" ? SAMPLES.long : SAMPLES.short;
    const action = mountWidget({ anchor: b.audioRow, duration: b.duration, meta: b.meta }, () =>
      state.key === "working"
        ? new Promise(() => {})
        : Promise.resolve(
            state.key === "failed"
              ? { ok: false as const, error: "failed" as const }
              : { ok: true as const, text, seconds: 4, backend: "preview" },
          ),
    );
    if (state.key === "idle") continue;
    const press = () =>
      action.shadowRoot?.querySelector<HTMLButtonElement>("button.action")?.click();
    presses.push(
      (async () => {
        press();
        await new Promise((r) => setTimeout(r, 0));
        if (state.key === "hidden") press();
      })(),
    );
  }
}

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

void Promise.all(presses);
