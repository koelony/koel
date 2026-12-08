# Working on Koel

Koel is a Chrome extension. Start with the [README](README.md): how to build it, and where things are.

- Run `bun run check` before every commit.
- After changing the popup, run `bun run preview` and commit `preview/`. After changing the copy in `src/i18n/`, also run `bun run fonts`.
- If people will notice a change, add a line under **Unreleased** in `CHANGELOG.md`.
- `src/brand/` and `public/icons/` are generated. Don't edit them.
- To release, follow the [release-koel skill](.agents/skills/release-koel/SKILL.md).
