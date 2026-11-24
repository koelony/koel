/**
 * The control Koel adds under a voice message: a "轉文字" button, then the transcript (or an error)
 * in its place. It lives in a shadow root, themed with the Koelony tokens, and knows nothing about
 * the chat app: the app's content script tells it how to get the audio.
 *
 * Plain DOM on purpose, while the popup is React. This script is injected into every WhatsApp Web
 * tab and adds one widget per voice message, so its cost is paid on every page load and multiplied
 * by the length of the chat. React DOM would grow the script from about 7 kB to about 230 kB (the
 * popup's bundle shows the size), parsed in each tab, and each widget would be a React root in its
 * own shadow root. For a button and a paragraph that is not worth it. Revisit if the widget grows
 * real UI (an editor, a history).
 */

import markSvg from "../brand/mark.inline.svg?raw";
import tokensCss from "../brand/tokens.css?inline";
import { chromeT, type MessageKey } from "../i18n";
import type { TranscribeResult } from "../shared/messages";
import widgetCss from "./widget.css?inline";

export const HOST_TAG = "koel-transcribe";

const ERRORS: Record<string, MessageKey> = {
  "no-model": "errNoModel",
  "no-webgpu": "errNoWebgpu",
  "no-audio": "errNoAudio",
  failed: "errFailed",
};

export type GetText = () => Promise<TranscribeResult | { ok: false; error: "no-audio" }>;

export function createWidget(theme: () => "light" | "dark", getText: GetText): HTMLElement {
  const host = document.createElement(HOST_TAG);
  host.style.display = "block";
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = tokensCss + widgetCss;
  const box = document.createElement("div");
  box.className = "koel";
  box.lang = chromeT("htmlLang");

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "koel-btn";
  const mark = document.createElement("span");
  mark.className = "koel-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.innerHTML = markSvg;
  const label = document.createElement("span");
  label.textContent = chromeT("transcribe");
  btn.append(mark, label);

  const out = document.createElement("p");
  out.setAttribute("aria-live", "polite");
  out.hidden = true;

  btn.addEventListener("click", async (e) => {
    // Keep the chat app from treating the click as its own (opening the message, etc.).
    e.stopPropagation();
    e.preventDefault();
    box.dataset.theme = theme();
    btn.disabled = true;
    label.textContent = chromeT("transcribing");
    out.hidden = true;
    let res: Awaited<ReturnType<GetText>>;
    try {
      res = await getText();
    } catch {
      res = { ok: false, error: "failed" };
    }
    if (res.ok && res.text) {
      out.className = "koel-text";
      out.textContent = res.text;
      btn.hidden = true;
    } else {
      out.className = "koel-error";
      out.textContent = chromeT(ERRORS[res.ok ? "failed" : res.error] ?? "errFailed");
      btn.disabled = false;
      label.textContent = chromeT("transcribe");
    }
    out.hidden = false;
  });

  box.dataset.theme = theme();
  box.append(btn, out);
  root.append(style, box);
  return host;
}
