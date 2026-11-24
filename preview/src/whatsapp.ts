/**
 * The WhatsApp widget's design options on one page: for each option, every state (idle, working,
 * a short and a long transcript, failed) in an incoming and an outgoing voice bubble, dark and
 * light. scripts/preview.ts bundles it into preview/whatsapp-widget.html. The shipped widget is
 * src/content/widget.ts; these are proposals.
 */
import { bubble, type Side } from "./whatsapp/bubble";
import { OPTIONS, type OptionKey, type State } from "./whatsapp/options";
import css from "./whatsapp/whatsapp.css?inline";

const STATES: { key: State; label: string }[] = [
  { key: "idle", label: "Idle: the action" },
  { key: "working", label: "Working" },
  { key: "short", label: "Transcript, short" },
  { key: "long", label: "Transcript, long (3+ lines)" },
  { key: "error", label: "Failed" },
];

const TILES: { theme: "dark" | "light"; side: Side; label: string }[] = [
  { theme: "dark", side: "in", label: "Dark, incoming" },
  { theme: "dark", side: "out", label: "Dark, outgoing" },
  { theme: "light", side: "in", label: "Light, incoming" },
  { theme: "light", side: "out", label: "Light, outgoing" },
];

function el(tag: string, cls: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);
document.body.className = "wa-page";

function tile(theme: "dark" | "light", side: Side, state: State, key: OptionKey): HTMLElement {
  const chat = el("div", "wa");
  chat.dataset.theme = theme;
  const b = bubble(side, {
    author: side === "in" ? "Person" : undefined,
    duration: state === "long" ? "0:21" : "0:04",
    time: "14:39",
  });
  chat.append(b.root);
  // Render once attached, so the widget can sample the bubble's colours.
  queueMicrotask(() => OPTIONS[key].render(b, state));
  return chat;
}

const main = document.getElementById("options");

// ---------- Side by side: states down, options across, at a reduced scale ----------
for (const [theme, side, caption] of [
  ["dark", "in", "Side by side: dark, incoming"],
  ["light", "out", "Side by side: light, outgoing"],
] as const) {
  const section = el("section", "");
  section.append(el("h2", "", caption));
  const grid = el("div", "wa-compare");
  grid.append(el("div", ""));
  for (const key of Object.keys(OPTIONS) as OptionKey[])
    grid.append(el("div", "wa-compare-head", OPTIONS[key].title));
  for (const state of STATES) {
    grid.append(el("div", "wa-compare-state", state.label));
    for (const key of Object.keys(OPTIONS) as OptionKey[]) {
      const cell = el("div", "wa-compare-cell");
      cell.append(tile(theme, side, state.key, key));
      grid.append(cell);
    }
  }
  section.append(grid);
  main?.append(section);
}

// ---------- Each option in full: every state, incoming and outgoing, dark and light ----------
for (const key of Object.keys(OPTIONS) as OptionKey[]) {
  const opt = OPTIONS[key];
  const section = el("section", "");
  section.id = `option-${key}`;
  section.append(el("h2", "", opt.title), el("p", "lede", opt.note));
  for (const state of STATES) {
    section.append(el("h3", "", state.label));
    const row = el("div", "wa-tiles");
    for (const t of TILES) {
      const fig = el("figure", "wa-tile");
      fig.append(tile(t.theme, t.side, state.key, key), el("figcaption", "", t.label));
      row.append(fig);
    }
    section.append(row);
  }
  main?.append(section);
}
