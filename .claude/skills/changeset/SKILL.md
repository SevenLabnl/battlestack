---
name: changeset
description: Write or update the changeset for a battlestack change. Use whenever a change touches packages/ (outside a package's own test/ and README.md), when CI's "Changelog entry" check fails, or when asked for a changelog entry or release note. Never edit CHANGELOG.md directly.
---

# Writing a changeset

Battlestack keeps release notes as one file per change in `.changeset/`. The release
(`pnpm version-packages`) turns them into the `CHANGELOG.md` section and picks the
version. `.changeset/README.md` is the reference; this is the short form.

1. Look in `.changeset/` for a file about the same change. If one exists, edit it.
2. Otherwise write `.changeset/<kebab-name-of-the-change>.md`:

   ```md
   ---
   "battlestack": patch
   ---

   - `nuxt4:<feature>` <what changes for someone using battlestack>. Run
     `battlestack pull`.
   ```

   - `"battlestack"` always: the packages release together.
   - `patch` for a fix, `minor` for something new, `major` only for a breaking change
     to the CLI itself.
   - Entries are `- ` bullets wrapped near 80 columns. Name the feature and its new
     version when it was bumped, and say what the user has to do: `battlestack pull`,
     a new `NUXT_*` env var, a migration, a deploy step.
   - Something a user must act on before upgrading goes under `### Breaking changes`
     in the same file; the rest of that file's bullets follow under `### All changes`.
3. Check it: `CHANGELOG_CHECK_BASE=origin/main node scripts/changelog-check.mjs`.

Do not mention internal trackers, issue numbers from private repos, review tools or
client names: the repository is public.
