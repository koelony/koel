/**
 * The display face: Chiron GoRound TC (SIL OFL 1.1, src/fonts/OFL.txt), a Hong Kong rounded
 * gothic. The full family is tens of MB, so this fetches it from Google Fonts cut down to the
 * characters Koel's copy uses, and stores the result in the repo:
 *
 *   src/fonts/goround-700.woff2   every character of src/i18n/*.json (headings, buttons, tags)
 *   src/fonts/goround-900.woff2   the name, "Koel"
 *   src/fonts/chars.json          what each file covers (test/fonts.test.ts checks it)
 *
 *   bun run fonts      after changing the copy
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DICTS } from "../src/i18n";

const dir = join(import.meta.dir, "..", "src", "fonts");
const FAMILY = "Chiron GoRound TC";
const LATIN =
  " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~" +
  "©·×–—‘’“”…";
const UA_WOFF2 =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const uniq = (s: string) => [...new Set(s)].sort().join("");

/** The characters each weight must cover. */
export function wanted(): Record<"700" | "900", string> {
  const copy = Object.values(DICTS)
    .flatMap((d) => Object.values(d).map((e) => e.message))
    .join("");
  return { "700": uniq(LATIN + copy), "900": uniq("Koel") };
}

async function fetchWoff2(weight: string, text: string): Promise<Uint8Array> {
  const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(FAMILY)}:wght@${weight}&text=${encodeURIComponent(text)}`;
  const css = await fetch(url, { headers: { "User-Agent": UA_WOFF2 } }).then((r) => {
    if (!r.ok) throw new Error(`Google Fonts CSS ${r.status} for weight ${weight}`);
    return r.text();
  });
  const src = css.match(/url\((https:[^)]+)\)\s*format\('woff2'\)/);
  if (!src) throw new Error(`expected a woff2 file, got: ${css.slice(0, 200)}`);
  const file = await fetch(src[1]);
  if (!file.ok) throw new Error(`font file ${file.status}`);
  return new Uint8Array(await file.arrayBuffer());
}

if (import.meta.main) {
  const want = wanted();
  for (const [weight, text] of Object.entries(want)) {
    const bytes = await fetchWoff2(weight, text);
    await writeFile(join(dir, `goround-${weight}.woff2`), bytes);
    console.log(`goround-${weight}.woff2: ${text.length} characters, ${bytes.length} bytes`);
  }
  await writeFile(join(dir, "chars.json"), `${JSON.stringify(want, null, 2)}\n`);
}
