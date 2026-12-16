# Changesets

Release notes for the next version live here, one file per change, instead of
under a heading in `CHANGELOG.md`. Two pull requests never edit the same lines,
so the changelog no longer conflicts. Tool: [Changesets](https://github.com/changesets/changesets).

## Adding one

Every pull request that changes what ships (anything under `packages/` other
than a package's own `test/` and `README.md`) adds or edits a file here. Run
`pnpm changeset` and pick a package and a bump, or write the file by hand:

```md
---
"battlestack": patch
---

- `nuxt4:storage` gives up on a storage request after 30 seconds instead of
  waiting forever. Run `battlestack pull`.
```

- **Package.** All publishable packages are released together at one version
  (`fixed` in `config.json`), so naming any one of them is enough. Use
  `"battlestack"`.
- **Bump.** `patch` for fixes, `minor` for something new, `major` only when the
  battlestack CLI itself breaks. The highest bump among the pending changesets
  sets the next version.
- **Text.** One or more `- ` entries, written for someone using battlestack:
  what changes for them, which feature, and whether they need `battlestack pull`
  or a deploy step. A change that needs action before upgrading goes under a
  `### Breaking changes` heading in the same file; the release puts those
  entries first.
- **One change, one file.** When a pull request changes something that already
  has a pending changeset, edit that file instead of adding a second one.

Agents follow the `changeset` skill in `.claude/skills/changeset/`.

Never edit `CHANGELOG.md` yourself and never add a `## Unreleased` section. The
**Changelog entry** check in CI fails on both, and on a malformed changeset. A
change with nothing to tell users takes the `skip-changelog` label.

## Releasing

**Prepare release** runs `pnpm version-packages`
(`scripts/changeset-version.mjs`): `changeset version` sets the new version on
every publishable package and deletes the changesets, and their text becomes
the new section at the top of `CHANGELOG.md`, above the commit list. See
[docs/releasing.md](../docs/releasing.md).
