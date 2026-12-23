/**
 * The Chrome Web Store images: the real popup and widget beside a line of copy. The chat and its
 * texts are made up. scripts/store-images.ts opens this page once per image (`#en/chat`).
 */

import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import mark from "../../src/brand/mark.inline.svg?raw";
import tokensCss from "../../src/brand/tokens.css?inline";
import { mountWidget } from "../../src/content/widget";
import { DICTS, fromDict, type UiLocale } from "../../src/i18n";
import appCss from "../../src/popup/app.css?inline";
import type { PopupDeps } from "../../src/popup/deps";
import { Popup } from "../../src/popup/Popup";
import { SIGNED_OUT } from "../../src/shared/account";
import { MODEL } from "../../src/shared/model";
import { DEFAULTS } from "../../src/shared/settings";
import storeCss from "./store.css?inline";
import { bubble, type Side } from "./whatsapp/bubble";
import waCss from "./whatsapp/whatsapp.css?inline";

const [locale, shot] = location.hash.slice(1).split("/") as [UiLocale, string];
const en = locale === "en";
document.documentElement.lang = en ? "en" : "zh-Hant-HK";
document.documentElement.dataset.theme = "light";

// The widget reads its copy through chrome.i18n.
Object.assign(globalThis, {
  chrome: {
    i18n: {
      getMessage: (k: string) =>
        (DICTS[locale] as Record<string, { message: string }>)[k]?.message ?? "",
    },
  },
});

type Message = { side: Side; time: string } & (
  | { text: string }
  | { duration: string; transcript?: string }
);

const CHATS: Record<string, Message[]> = {
  chat: [
    {
      side: "in",
      time: "18:42",
      duration: "0:13",
      transcript:
        "我啱啱放工，而家搭緊車過嚟，大概八點到。你哋叫嘢食先，唔使等我，幫我叫杯凍檸茶少甜，唔該晒！",
    },
    { side: "out", time: "18:43", text: "好，慢慢嚟" },
    { side: "in", time: "18:45", duration: "0:04" },
  ],
  mixed: [
    {
      side: "in",
      time: "11:20",
      duration: "0:12",
      transcript:
        "個 meeting 改咗做聽日三點，你記得 send 份 proposal 俾個 client 先，佢哋想今晚睇一次。",
    },
    {
      side: "out",
      time: "11:24",
      duration: "0:05",
      transcript: "OK 收到，我 lunch 之後即刻搞掂佢。",
    },
  ],
};

const COPY: Record<string, { title: [string, string]; body: [string, string] }> = {
  chat: {
    title: ["Read voice messages instead of playing them", "語音訊息，睇文字就得"],
    body: [
      "One click turns Cantonese into text, right in WhatsApp Web.",
      "撳一下，廣東話就喺 WhatsApp Web 變成文字。",
    ],
  },
  mixed: {
    title: ["Made for Hong Kong Cantonese", "專為香港廣東話而設"],
    body: [
      "It writes the way people speak, and keeps English words in English.",
      "口語照寫，講到英文就保留英文。",
    ],
  },
  private: {
    title: ["Your voice messages stay on your computer", "語音訊息只留喺你部電腦"],
    body: [
      "The speech model runs in your browser. Free, with no account. Nothing is uploaded unless you choose Koelony Cloud.",
      "語音模型喺你嘅瀏覽器行。\n免費，唔使開帳戶。\n揀咗 Koelony Cloud 先會上載。",
    ],
  },
};
const pick = (pair: [string, string]) => pair[en ? 0 : 1];

function Logo() {
  return (
    <div className="logo">
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own logo file */}
      <span dangerouslySetInnerHTML={{ __html: mark }} />
      Koel
    </div>
  );
}

function Chat({ messages }: { messages: Message[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const m of messages) {
      if ("text" in m) {
        const root = document.createElement("div");
        root.className = `wa-bubble wa-text wa-${m.side}`;
        const time = document.createElement("small");
        time.textContent = m.time;
        root.append(m.text, time);
        box.current?.append(root);
        continue;
      }
      const b = bubble(m.side, m);
      box.current?.append(b.root);
      const { transcript } = m;
      const action = mountWidget({ anchor: b.audioRow, duration: b.duration, meta: b.meta }, () =>
        Promise.resolve({
          ok: true as const,
          text: transcript ?? "",
          seconds: 4,
          backend: "store",
        }),
      );
      if (transcript) action.shadowRoot?.querySelector<HTMLButtonElement>("button.action")?.click();
    }
  }, [messages]);
  return (
    <div className="chat">
      <div className="chat-head">
        <i />
        {en ? "Ka Yan" : "嘉欣"}
      </div>
      <div className="wa" data-theme="light" ref={box} />
    </div>
  );
}

const deps: PopupDeps = {
  t: fromDict(DICTS[locale]),
  locale: en ? "en" : "zh-hk",
  version: "",
  settings: { load: async () => DEFAULTS, setApp: async () => {}, onChange: () => () => {} },
  model: {
    load: async () => ({ status: "ready", total: MODEL.bytes }),
    onChange: () => () => {},
    download: () => {},
    cancel: () => {},
    remove: () => {},
  },
  account: {
    load: async () => SIGNED_OUT,
    onChange: () => () => {},
    signIn: () => {},
    signOut: () => {},
    use: () => {},
  },
  webgpu: async () => ({ status: "ok" }),
};

function Shot() {
  if (shot === "promo")
    return (
      <div className="promo">
        <Logo />
        <p>{en ? "Cantonese voice messages to text" : "廣東話語音訊息轉文字"}</p>
      </div>
    );
  const copy = COPY[shot];
  return (
    <div className="shot">
      <div className="shot-copy" lang={document.documentElement.lang}>
        <Logo />
        <h1>{pick(copy.title)}</h1>
        <p>{pick(copy.body)}</p>
      </div>
      <div className="shot-art">
        {shot === "private" ? (
          <div className="popup">
            <Popup deps={deps} />
          </div>
        ) : (
          <Chat messages={CHATS[shot]} />
        )}
      </div>
    </div>
  );
}

// The popup's base styles would restyle the chat, so each image gets only its own.
for (const css of [tokensCss, ...(shot === "private" ? [appCss] : [waCss]), storeCss]) {
  const el = document.createElement("style");
  el.textContent = css;
  document.head.append(el);
}
const app = document.getElementById("store");
if (app) createRoot(app).render(<Shot />);
