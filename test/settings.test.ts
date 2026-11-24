import { expect, test } from "bun:test";
import { APPS, DEFAULTS, isOn } from "../src/shared/settings";

test("WhatsApp is on by default; Telegram is listed but not wired", () => {
  expect(DEFAULTS.apps.whatsapp).toBe(true);
  expect(APPS.find((a) => a.id === "telegram")?.wired).toBe(false);
  expect(isOn({ apps: { whatsapp: true, telegram: true } }, "telegram")).toBe(false);
});
