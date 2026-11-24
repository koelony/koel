import { expect, test } from "bun:test";
import { formatBytes, MODEL, percent } from "../src/shared/model";

test("sizes read like the download shelf", () => {
  expect(formatBytes(MODEL.bytes)).toBe("1.17 GB");
  expect(formatBytes(489_306_702)).toBe("489 MB");
});

test("percent never passes 100", () => {
  expect(percent(42, 100)).toBe(42);
  expect(percent(200, 100)).toBe(100);
  expect(percent(1, 0)).toBe(0);
});
