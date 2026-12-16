# Reviewing battlestack changes

What a review of this repository should look for. [CONTRIBUTING.md](CONTRIBUTING.md) has the rules a change has to follow; this file is about what goes wrong when it does not, and what CI cannot catch.

Battlestack writes code into other people's projects and updates it later with `battlestack pull`. Most serious bugs here are not crashes in the CLI. They are a generated project that silently loses a user's edit, never receives a fix, or stops booting after an upgrade. Review with an existing project in mind, not only a fresh scaffold.

## Report first

### Lost or overwritten user work

`pull` must never overwrite a file the user changed or owns. Flag any change to the update path (`packages/core/src/utils/templates.ts`, `packages/cli/src/commands/pull*.ts`, a feature's `update()`) that:

- writes a file without going through the recorded-hash check, the three-way merge or staging
- treats a file as unchanged because the new content matches, while the recorded hash says the user edited it
- ignores `battlestack own` for a path, under any feature that tracks it
- deletes a file another feature still ships or tracks, or one moving between features in the same run
- compares paths without normalising them (Windows separators, a project in a monorepo subfolder, `core.autocrlf`)
- reports a problem as a warning only, when the user has to act: work left to do belongs in `.battlestack/pull/REPORT.md` with exit code 2

### A fix that never reaches existing projects

`pull` runs a feature's `update()` only when its `version` went up. Check that:

- every feature whose output changed (templates, written files, `package.json` entries) has a higher `version`
- a change to `collectDocs` or `collectEnv` also bumps the feature that writes the file (`nuxt4:docs`, `shared:env`)
- a change to `collectDeps` also bumps `shared:install`, which writes `package.json`
- the new version is above `main` **and** above any open PR that bumps the same feature. Two PRs taking the same number both pass `bump:check`; the second to merge then ships nothing to projects that already pulled the first

### Template code nothing compiles

Files under `packages/*/templates/**` are copied into projects. `pnpm tsc` does not type-check them and the unit tests do not import them; the only check is the scaffold job in CI, which covers one template with one feature set. Read template changes as untested code:

- imports and APIs match the dependency versions the feature declares (a major bump of a template dependency is a template change)
- a server plugin or boot task is safe with several replicas running: locks, the cache bus and readiness instead of in-process state
- an e2e test restores what it changes (settings, prompts, models), so a run against a dev server leaves no trace
- files stay LF

### Database migrations

- A generated migration must not drop or rewrite data the user has. Look for `DROP COLUMN`, `DROP TABLE` and type changes in emitted SQL and in schema templates.
- Never edit a migration that may already have run in a project; add a new one.
- `drizzle-kit generate` exits 0 when it stops at a rename prompt without a TTY. Success means a new `.sql` file exists, not exit code 0.

### Dependency specs

- npm aliases (`name@npm:pkg@^1`) contain more than one `@`. Code that splits a spec has to split at `@npm:` first.
- A user's higher floor in the same major survives; a feature may raise the floor or change the major.
- The release-age policy in `pnpm-workspace.yaml` sets `minimumReleaseAge` and leaves `minimumReleaseAgeStrict` at the pnpm default (strict). `false` makes pnpm write any younger release it resolves into `minimumReleaseAgeExclude`, which undoes the hold.

### Secrets and auth

- `NUXT_APP_SECRET` is the session secret since nuxt-auth-utils 0.6. Code that reads only the legacy `NUXT_SESSION_PASSWORD`, or only the new name where a project may not have pulled yet, breaks login on some projects.
- No secret, token or real credential in code, fixtures, logs or `REPORT.md`. `.battlestack/pull/` is git-ignored because staged files can hold secrets.

## Also report

- **Tests that cannot fail.** A new assertion should go red when the behaviour it covers is removed. A fixture hand-built in a shape production never produces (bare ids equal to fully-qualified ids, an npm alias replaced by a plain name, `--overwrite` state the CLI never creates) hides the bug the test is for.
- **Public repository content.** No internal tracker numbers, incident narrative, internal infrastructure, hostnames or client names in code, docs, commit messages or PR text. Use `acme-` style placeholders.
- **Changelog.** A change under `packages/` (outside a package's `test/` and `README.md`) needs a changeset in `.changeset/`, written for someone using battlestack. An entry that no longer matches what the change does is a bug too, and so is a direct edit of `CHANGELOG.md`.
- **Comments.** Few, short, in English, and only where the code cannot show why. Flag comments that restate the code, tell the story of a bug, or will turn false on the next change.
- **Docs and CLI text.** No em dashes and no filler. A behaviour change updates the matching page in `docs/`.

## Do not report

- Formatting and lint style. ESLint enforces it.
- A feature version that went up by more than needed.
- `bump:check`, `changelog:check`, `version:check`, type errors and failing unit tests. CI reports these; mention them only when the cause is not obvious from the CI output.
- Missing tests for template code that the scaffold job already runs, unless the change is in a feature set that job does not scaffold.
