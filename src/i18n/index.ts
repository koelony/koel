/**
 * Copy, through chrome.i18n. src/i18n/<locale>.json are the source; the build writes them to
 * _locales/ (zh_HK also as zh_TW, for Hong Kong users whose Chrome reports zh-TW).
 *
 * `Translator` is the one shape the UI uses. In the extension it is chrome.i18n.getMessage; the
 * previews and tests pass a dictionary instead (`fromDict`), so one page can show both languages.
 */
import en from "./en.json";
import zhHK from "./zh_HK.json";

export type MessageKey = keyof typeof en;
export type Translator = (key: MessageKey, substitutions?: string[]) => string;
type Entry = { message: string; placeholders?: Record<string, { content: string }> };
export type Dict = Record<string, Entry>;

export const DICTS = { en, zh_HK: zhHK } as const satisfies Record<string, Dict>;
export type UiLocale = keyof typeof DICTS;

/** The extension's own translator. */
export const chromeT: Translator = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

/** A translator from one locale's messages.json, with Chrome's $NAME$ placeholders resolved. */
export function fromDict(dict: Dict): Translator {
  const sub = (text: string, subs: string[]) =>
    text.replace(/\$(\d)/g, (_, n: string) => subs[Number(n) - 1] ?? "");
  return (key, subs = []) => {
    const entry = dict[key];
    if (!entry) return key;
    let text = entry.message;
    for (const [name, { content }] of Object.entries(entry.placeholders ?? {}))
      text = text.replaceAll(`$${name.toUpperCase()}$`, sub(content, subs));
    return sub(text, subs);
  };
}
