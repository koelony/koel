---
name: release-koel
description: Prepare, tag and draft a release of Koel, the Chrome extension - version, changelog, checks, ZIP, GitHub release notes and Chrome Web Store text. Use when asked to release, version, tag, package or publish Koel, or whether it is ready to release.
---

# Release Koel

Follow [docs/releasing.md](../../../docs/releasing.md). It has the steps, the manual test list and what blocks the first public release. This skill only adds how an agent should go about it.

## Is it ready?

1. On an up-to-date `main`: `bun install --frozen-lockfile && bun run check && bun run release pack`.
2. Check open pull requests, CI on `main`, **Unreleased** in `CHANGELOG.md`, and "Before the first public release" in the guide.
3. Answer yes or no first, then what is missing and who has to do it.

## Release

1. **Version and changelog.** Read every merged change since the last tag (`git log $(git describe --tags --abbrev=0)..main`; all of it if there is no tag). Make **Unreleased** complete: short lines, what people can now do, no internals. Suggest a version from the guide's rule. `bun run release prepare X.Y.Z`.
2. **Pull request.** Run the checks, open `Release X.Y.Z`, and say what was tested and what wasn't. A passing `bun run e2e` is not a test on the real WhatsApp Web: that needs a person's signed-in account, so ask for it.
3. **Stop for approval.** Merge, then tag, only when the user has said to release this version. A tag starts the workflow.
4. **Check the draft.** Wait for the workflow. Download the draft's files, run `shasum -a 256 -c SHA256SUMS`, and confirm the ZIP's manifest version. Show the user the notes.
5. **Publish.** Publishing the GitHub release, making the repository public, and uploading or submitting to the Chrome Web Store each need their own yes. Upload the ZIP from the published release, never a local build, and take the text from `store/listing.md`.

## Rules

- Never force-push, or move or reuse a published tag. The fix for a bad release is the next version.
- Never skip or loosen `release check` to get a release out. Changed permissions are the user's decision.
- Use made-up chats in screenshots. Keep credentials out of the repository, logs and messages.
