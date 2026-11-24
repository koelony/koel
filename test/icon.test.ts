import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { actionIcon } from "../src/shared/icon";

test("each scheme's toolbar icon exists at 16 and 32", () => {
  for (const scheme of ["light", "dark"] as const)
    for (const path of Object.values(actionIcon(scheme)))
      expect(existsSync(join(import.meta.dir, "..", "public", path))).toBe(true);
  expect(actionIcon("dark")[16]).toBe("icons/icon-dark-16.png");
  expect(actionIcon("light")[32]).toBe("icons/icon-32.png");
});
