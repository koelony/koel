import { expect, test } from "bun:test";
import { DICTS, fromDict } from "../src/i18n";

test("both locales have the same keys", () => {
  expect(Object.keys(DICTS.zh_HK).sort()).toEqual(Object.keys(DICTS.en).sort());
});

test("placeholders resolve like chrome.i18n", () => {
  expect(fromDict(DICTS.en)("statusDownloading", ["42"])).toBe("Downloading 42%");
  expect(fromDict(DICTS.zh_HK)("progressOf", ["490 MB", "1.17 GB"])).toBe("490 MB／1.17 GB");
});

test("no message is a middle-dot list", () => {
  for (const dict of Object.values(DICTS))
    for (const { message } of Object.values(dict)) expect(message).not.toContain(" · ");
});
