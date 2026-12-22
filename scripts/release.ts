/**
 * Cutting a release (docs/releasing.md):
 *
 *   bun run release prepare 0.2.0    set the version and turn Unreleased into that version's entry
 *   bun run release check            build, then check what Chrome and its Web Store require
 *   bun run release notes [0.2.0]    print the GitHub release's description
 *   bun run release pack             check, then write release/koel-<version>.zip and SHA256SUMS
 *
 * `check` and `pack` take --tag v0.2.0, which must match the version and have a changelog entry.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");
const output = join(root, "release");

/**
 * The access Koel ships with. Asking for more makes Chrome turn Koel off until each user accepts,
 * and the Web Store wants a reason, so a change here also changes store/listing.md.
 */
export const ACCESS = {
  permissions: ["identity", "offscreen", "storage", "unlimitedStorage"],
  hosts: ["https://demo.koelony.com/*"],
  pages: ["https://web.whatsapp.com/*"],
};

export type Entry = { version: string; date?: string; changes: string[] };

/** "0.2.0" → [0, 2, 0]. Chrome's version numbers go up to 65535 and have no -beta suffix. */
export function parseVersion(version: string): [number, number, number] {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  const parts = match?.slice(1).map(Number) ?? [];
  if (!match || parts.some((n) => n > 65535))
    throw new Error(`"${version}" is not a version like 0.2.0`);
  return parts as [number, number, number];
}

export function isNewer(a: string, b: string): boolean {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  const i = x.findIndex((n, at) => n !== y[at]);
  return i >= 0 && x[i] > y[i];
}

/** The changelog's sections, newest first; the first is always Unreleased. */
export function parseChangelog(text: string): Entry[] {
  const entries: Entry[] = [];
  for (const line of text.split("\n")) {
    const heading = /^## (\S+)(?: \((\d{4}-\d{2}-\d{2})\))?\s*$/.exec(line);
    if (heading) entries.push({ version: heading[1], date: heading[2], changes: [] });
    else if (line.startsWith("## ")) throw new Error(`CHANGELOG.md: can't read "${line}"`);
    else if (line.startsWith("- ") && entries.length) entries.at(-1)?.changes.push(line.slice(2));
  }
  const [unreleased, ...released] = entries;
  if (unreleased?.version !== "Unreleased")
    throw new Error('CHANGELOG.md must start with "## Unreleased"');
  for (const [i, entry] of released.entries()) {
    parseVersion(entry.version);
    if (!entry.date) throw new Error(`CHANGELOG.md: ${entry.version} has no date`);
    const older = released[i + 1];
    if (older && !isNewer(entry.version, older.version))
      throw new Error(`CHANGELOG.md: ${entry.version} is above ${older.version}`);
  }
  return entries;
}

/** The changelog with Unreleased turned into `version`, and a new empty Unreleased above it. */
export function releaseChangelog(text: string, version: string, date: string): string {
  const [unreleased, latest] = parseChangelog(text);
  parseVersion(version);
  if (latest && !isNewer(version, latest.version))
    throw new Error(`${version} is not newer than ${latest.version}`);
  if (!unreleased.changes.length)
    throw new Error("CHANGELOG.md has nothing under Unreleased to release");
  return text.replace(/^## Unreleased[ \t]*$/m, `## Unreleased\n\n## ${version} (${date})`);
}

export function releaseNotes(entry: Entry): string {
  return `## What's new

${entry.changes.map((change) => `- ${change}`).join("\n")}

## Install

**[Get Koel from the Chrome Web Store](https://chromewebstore.google.com/detail/koel/ijmojahaplbglgmngoboblemehojbfeb)**, and Chrome keeps it up to date. A new version gets there after Google's review.

To install this version by hand:

1. Download \`koel-${entry.version}.zip\` below and unzip it. Keep the folder: Chrome runs Koel from it.
2. Open \`chrome://extensions\` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder.
4. Click Koel's icon and download the speech model (1.17 GB, once).
5. Open or reload [WhatsApp Web](https://web.whatsapp.com).

To update by hand, replace the folder's contents with the new version, click the reload icon on Koel's card in \`chrome://extensions\`, then reload WhatsApp Web.

\`SHA256SUMS\` lists the ZIP's checksum. In the folder you downloaded both to, run \`shasum -a 256 -c SHA256SUMS\`.
`;
}

type Manifest = {
  manifest_version: number;
  key?: string;
  version: string;
  name: string;
  description: string;
  icons: Record<string, string>;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: { matches: string[]; js: string[] }[];
};

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** What is wrong with a built extension, in words; empty when it can be released. */
export function buildProblems(dir: string, version: string): string[] {
  const problems: string[] = [];
  const read = (file: string) => readFileSync(join(dir, file), "utf8");
  const manifest: Manifest = JSON.parse(read("manifest.json"));
  if (manifest.manifest_version !== 3) problems.push("the manifest is not version 3");
  if (manifest.version !== version)
    problems.push(`the manifest says ${manifest.version}, package.json ${version}`);
  if (manifest.key) problems.push("the manifest has a key, which the store refuses");

  const same = (a: string[] = [], b: string[] = []) =>
    JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...b].sort());
  const scripts = manifest.content_scripts ?? [];
  if (
    !same(manifest.permissions, ACCESS.permissions) ||
    !same(manifest.host_permissions, ACCESS.hosts) ||
    !same(
      scripts.flatMap((script) => script.matches),
      ACCESS.pages,
    ) ||
    manifest.optional_permissions?.length ||
    manifest.optional_host_permissions?.length
  )
    problems.push("the permissions changed: see ACCESS in scripts/release.ts");

  const all = files(dir);
  const needed = [
    ...Object.values(manifest.icons),
    ...scripts.flatMap((script) => script.js),
    "licenses/NOTICES.txt",
    "licenses/onnxruntime-ThirdPartyNotices.txt",
  ];
  for (const file of needed) if (!all.includes(file)) problems.push(`${file} is missing`);

  // The Web Store's limits for the name and the one-line summary, in every language.
  for (const file of all.filter((name) => /^_locales\/.*messages\.json$/.test(name))) {
    const messages: Record<string, { message: string }> = JSON.parse(read(file));
    const text = (value: string) =>
      value.replace(/^__MSG_(.+)__$/, (_, key: string) => messages[key]?.message ?? "");
    for (const [field, limit] of [
      ["name", 75],
      ["description", 132],
    ] as const) {
      const { length } = text(manifest[field]);
      if (length < 1 || length > limit)
        problems.push(`${file}: the ${field} has ${length} characters (1 to ${limit})`);
    }
  }

  for (const file of all.filter((name) => /\.(js|css|html)$/.test(name))) {
    const text = read(file);
    if (text.includes("koel-debug")) problems.push(`${file} is a --debug build`);
    if (text.includes("sourceMappingURL=")) problems.push(`${file} has a source map`);
  }
  for (const file of all)
    if (/(^|\/)\.|\.map$/.test(file)) problems.push(`${file} should not be in the extension`);
  return problems;
}

function run(command: string[], cwd = root, env: Record<string, string> = {}): string {
  const result = Bun.spawnSync(command, { cwd, env: { ...process.env, ...env } });
  if (!result.success)
    throw new Error(`${command.join(" ")} failed\n${result.stdout}${result.stderr}`);
  return result.stdout.toString().trim();
}

const packageFile = join(root, "package.json");
const changelogFile = join(root, "CHANGELOG.md");
const packageVersion = (): string => JSON.parse(readFileSync(packageFile, "utf8")).version;
const changelog = () => parseChangelog(readFileSync(changelogFile, "utf8"));

function entryFor(version: string): Entry {
  const entry = changelog().find((candidate) => candidate.version === version);
  if (!entry?.changes.length) throw new Error(`CHANGELOG.md has no changes for ${version}`);
  return entry;
}

function prepare(version: string): void {
  const current = packageVersion();
  if (isNewer(current, version)) throw new Error(`package.json is already at ${current}`);
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  const text = releaseChangelog(readFileSync(changelogFile, "utf8"), version, date);
  const pkg = readFileSync(packageFile, "utf8");
  writeFileSync(changelogFile, text);
  writeFileSync(packageFile, pkg.replace(/("version": ")[^"]+/, `$1${version}`));
  console.log(`Koel ${version} is ready to review: package.json and CHANGELOG.md`);
}

/** Builds and checks; returns the version. */
function check(tag?: string): string {
  const version = packageVersion();
  parseVersion(version);
  changelog();
  if (tag !== undefined) {
    if (tag !== `v${version}`) throw new Error(`the tag is ${tag}, package.json says ${version}`);
    entryFor(version);
  }
  run(["bun", "scripts/build.ts"]);
  const problems = buildProblems(dist, version);
  if (problems.length) throw new Error(problems.join("\n"));
  console.log(`Koel ${version} can be released`);
  return version;
}

/** The ZIP has the manifest at its root and the commit's date, so the same commit gives the same files. */
function pack(tag?: string): void {
  const version = check(tag);
  const date = new Date(Number(run(["git", "log", "-1", "--format=%ct"])) * 1000);
  const all = files(dist);
  for (const file of all) utimesSync(join(dist, file), date, date);
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output);
  const name = `koel-${version}.zip`;
  run(["zip", "-X", "-q", "-9", join(output, name), ...all], dist, { TZ: "UTC" });
  const hash = createHash("sha256")
    .update(readFileSync(join(output, name)))
    .digest("hex");
  writeFileSync(join(output, "SHA256SUMS"), `${hash}  ${name}\n`);
  console.log(`release/${name}\n${hash}`);
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const at = args.indexOf("--tag");
    const tag = at < 0 ? undefined : (args.splice(at, 2)[1] ?? "");
    const [command, version, ...extra] = args;
    if (extra.length) throw new Error(`unexpected: ${extra.join(" ")}`);
    if (command === "prepare" && version && tag === undefined) prepare(version);
    else if (command === "check" && !version) check(tag);
    else if (command === "notes" && tag === undefined)
      process.stdout.write(releaseNotes(entryFor(version ?? packageVersion())));
    else if (command === "pack" && !version) pack(tag);
    else
      throw new Error(
        "usage: bun run release prepare <version> | check [--tag v<version>] | notes [version] | pack [--tag v<version>]",
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
