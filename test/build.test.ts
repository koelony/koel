import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { manifestFor } from "../scripts/build";
import { CLOUD_API, STORE_ID } from "../src/shared/account";

/** How Chrome makes an extension's ID from its public key: 16 bytes of SHA-256, in a to p. */
const idOf = (key: string) =>
  createHash("sha256")
    .update(Buffer.from(key, "base64"))
    .digest("hex")
    .slice(0, 32)
    .replace(/./g, (digit) => "abcdefghijklmnop"[Number.parseInt(digit, 16)]);

test("a --debug build has the store's ID, so sign-in works in it", () => {
  expect(idOf(manifestFor(true).key)).toBe(STORE_ID);
});

test("a release build has no key, which the store refuses", () => {
  expect(manifestFor(false)).not.toHaveProperty("key");
});

test("Koelony Cloud needs no access to its site, and the extension's own policy lets it through", () => {
  const { host_permissions, permissions, content_security_policy } = manifestFor(false);
  expect(permissions).toContain("identity");
  expect(host_permissions).toEqual(["https://demo.koelony.com/*"]);
  const policy: string = content_security_policy.extension_pages;
  for (const rule of policy.split(";").map((part) => part.trim()))
    if (/^(default|connect)-src/.test(rule)) expect(rule).toContain(CLOUD_API);
});
