# Releasing Koel

A version tag on `main` makes the [release workflow](../.github/workflows/release.yml) build the
extension and **draft** a GitHub release. Publishing that draft and uploading to the Chrome Web
Store stay manual, so nothing becomes public by accident.

Agents: use the [release-koel skill](../.agents/skills/release-koel/SKILL.md).

## Every release

1. **Choose the version.** Koel uses `X.Y.Z`: raise `Z` for fixes, `Y` for features, and `X` for a
   change people have to act on, such as a new model download or a new permission. Chrome allows no
   `-beta` suffixes.
2. **Prepare it** on a branch from `main`:

   ```sh
   git switch main && git pull
   git switch -c release/prepare-X.Y.Z
   bun run release prepare X.Y.Z   # sets the version, dates the changelog entry
   ```

   Read the entry in `CHANGELOG.md`. It becomes the release's description, so write it for people
   who use Koel: what they can now do, in a few short lines.
3. **Check it:** `bun run check`, then `bun run release pack`. Then try the ZIP, as below.
4. **Open a pull request** titled `Release X.Y.Z`, and merge it once CI passes.
5. **Tag the merge commit:**

   ```sh
   git switch main && git pull
   git tag -a vX.Y.Z -m "Koel X.Y.Z"
   git push origin vX.Y.Z
   ```

6. **Review the draft** on GitHub: the notes, the ZIP and `SHA256SUMS`. Try the ZIP. Then publish.
7. **Upload the same ZIP** to the [Chrome Web Store](https://chrome.google.com/webstore/devconsole),
   update the listing if [`store/listing.md`](../store/listing.md) or `store/images/` changed, and
   submit it for
   review. Google's review can take a few days.

Never move or reuse a tag that has been published: fix the problem and release the next version. If
the workflow fails before there is a draft, delete the tag, fix the problem on `main`, and tag again.

## Try the ZIP

Unzip it, and load that folder in Chrome with **Load unpacked**, in a profile without Koel.

- [ ] The popup opens in English and in Hong Kong Cantonese, in light and dark.
- [ ] The model downloads, and a second start finds it ready.
- [ ] On the real WhatsApp Web: short, long and several queued voice messages turn into text, and
      Copy, Hide and Retry work. WhatsApp changes its pages without notice, and the automatic tests
      only use a saved copy.
- [ ] Turning WhatsApp off in the popup removes the buttons.
- [ ] Updating from the previous version keeps the model and settings.
- [ ] Without an account, everything above works and nothing is sent to Koelony Cloud.

The ZIP can't sign in, because an unpacked copy has its own extension ID. Try Koelony Cloud with
`bun run build --debug`, which has the store's ID, in the same kind of profile:

- [ ] Signing in shows the account and the same words left as Munia.
- [ ] After **Use Koelony Cloud**, a short voice message and one over a minute turn into text, and the
      words left go down in both apps.
- [ ] With no words left, Koel and Munia both refuse Koelony Cloud, and this computer still works.
- [ ] Signing out goes back to this computer.

`bun run e2e` covers the popup, the download and a transcription in Chromium. It downloads the
model (1.17 GB). `bun run e2e:cloud` covers signing in and Koelony Cloud against local stand-ins.

## What `release check` refuses

CI runs `bun run release check` on every pull request. It fails when:

- the version or the changelog can't be read, or don't match the tag;
- the extension asks for **different permissions**. Asking for more turns Koel off for everyone
  until they accept, so it needs a decision. Then update `ACCESS` in `scripts/release.ts` and
  [`store/listing.md`](../store/listing.md);
- the name or summary is too long for the store;
- a license is missing, or the build has debug code, source maps or a `key`, which the store
  refuses. After updating a dependency that ships in the extension, refresh `public/licenses/`.
