import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ACCESS,
  buildProblems,
  isNewer,
  parseChangelog,
  parseVersion,
  releaseChangelog,
  releaseNotes,
} from "../scripts/release";
import manifest from "../src/manifest.json";

const root = join(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "koel-release-"));
afterAll(() => rmSync(dir, { recursive: true }));

const CHANGELOG = `# Changelog

## Unreleased

- New thing.

## 0.2.0 (2026-12-01)

- Second.

## 0.1.0 (2026-11-01)

- First.
`;

test("versions are what Chrome accepts", () => {
  expect(parseVersion("0.10.0")).toEqual([0, 10, 0]);
  for (const bad of ["1", "1.2", "v1.2.3", "1.2.3-beta", "01.2.3", "1.2.65536", ""])
    expect(() => parseVersion(bad)).toThrow();
  expect(isNewer("0.10.0", "0.9.9")).toBe(true);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect(isNewer("0.9.9", "0.10.0")).toBe(false);
});

test("the changelog reads, newest first", () => {
  expect(parseChangelog(CHANGELOG).map((e) => e.version)).toEqual(["Unreleased", "0.2.0", "0.1.0"]);
  expect(() => parseChangelog("## 0.1.0 (2026-11-01)")).toThrow("Unreleased");
  expect(() => parseChangelog("## Unreleased\n## 0.1.0")).toThrow("no date");
  expect(() =>
    parseChangelog("## Unreleased\n## 0.1.0 (2026-11-01)\n## 0.2.0 (2026-12-01)"),
  ).toThrow("above");
  parseChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"));
});

test("a release takes over what was unreleased", () => {
  const [unreleased, released] = parseChangelog(releaseChangelog(CHANGELOG, "0.3.0", "2026-12-08"));
  expect(unreleased.changes).toEqual([]);
  expect(released).toEqual({ version: "0.3.0", date: "2026-12-08", changes: ["New thing."] });
  expect(() => releaseChangelog(CHANGELOG, "0.2.0", "2026-12-08")).toThrow("not newer");
  expect(() =>
    releaseChangelog(CHANGELOG.replace("- New thing.\n", ""), "0.3.0", "2026-12-08"),
  ).toThrow("nothing under Unreleased");
});

test("the notes list the changes and name the file to download", () => {
  const notes = releaseNotes({ version: "0.3.0", date: "2026-12-08", changes: ["A.", "B."] });
  expect(notes).toContain("- A.\n- B.\n");
  expect(notes).toContain("koel-0.3.0.zip");
});

const put = (file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const messages = (name: string, description: string) =>
  JSON.stringify({ extName: { message: name }, extDescription: { message: description } });

/** A build with nothing wrong. */
beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  put("manifest.json", JSON.stringify({ ...manifest, version: "0.3.0" }));
  for (const icon of Object.values(manifest.icons)) put(icon, "");
  for (const script of manifest.content_scripts) for (const js of script.js) put(js, "");
  put("licenses/NOTICES.txt", "");
  put("licenses/onnxruntime-ThirdPartyNotices.txt", "");
  put("_locales/en/messages.json", messages("Koel", "Short."));
});

test("the manifest in the repo has exactly the access Koel ships with", () => {
  expect(buildProblems(dir, "0.3.0")).toEqual([]);
  expect(manifest.permissions.toSorted()).toEqual(ACCESS.permissions);
});

test("a build that Chrome or the store would not take is refused", () => {
  const problem = (change: () => void) => {
    change();
    return buildProblems(dir, "0.3.0").join("; ");
  };
  expect(buildProblems(dir, "0.4.0")).toEqual(["the manifest says 0.3.0, package.json 0.4.0"]);
  expect(problem(() => rmSync(join(dir, "licenses/NOTICES.txt")))).toContain(
    "NOTICES.txt is missing",
  );
  expect(
    problem(() => put("_locales/en/messages.json", messages("Koel", "x".repeat(133)))),
  ).toContain("133 characters");
  expect(problem(() => put("assets/a.js", "fetch('http://127.0.0.1/koel-debug')"))).toContain(
    "--debug",
  );
  expect(problem(() => put("assets/b.js", "//# sourceMappingURL=data:,"))).toContain("source map");
  expect(problem(() => put("icons/.DS_Store", ""))).toContain(".DS_Store");
  expect(
    problem(() =>
      put("manifest.json", JSON.stringify({ ...manifest, version: "0.3.0", key: "MIIB" })),
    ),
  ).toContain("has a key");
  for (const more of [
    { permissions: [...manifest.permissions, "tabs"] },
    { host_permissions: ["<all_urls>"] },
    { optional_permissions: ["history"] },
    { content_scripts: [{ matches: ["<all_urls>"], js: [] }] },
  ])
    expect(
      problem(() =>
        put("manifest.json", JSON.stringify({ ...manifest, version: "0.3.0", ...more })),
      ),
    ).toContain("permissions changed");
});
