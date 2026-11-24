import { expect, test } from "bun:test";
import { wanted } from "../scripts/fonts";
import chars from "../src/fonts/chars.json";

test("the display font covers every character of the copy (else: bun run fonts)", () => {
  const want = wanted();
  for (const weight of ["700", "900"] as const) {
    const missing = [...want[weight]].filter((c) => !chars[weight].includes(c));
    expect(missing.join("")).toBe("");
  }
});
