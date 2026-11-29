# Changelog

## Unreleased

- A generated project no longer depends on `@ai-sdk/provider-utils-v5` and
  `zod-from-json-schema-v3`. `@mastra/core` stopped importing the first in
  1.64.0 and `@mastra/schema-compat` the second in 1.3.6, and all they still
  did was pull in `undici` 5, `@fastify/busboy` 2 and `zod` 3, which carry
  seven high-severity advisories between them and have no fixed release on
  those majors. Existing projects lose both via `battlestack pull`, as long as
  the Mastra they have installed no longer depends on them; a project on an
  older Mastra keeps them until `battlestack bump` moves it forward and the
  next `pull` runs. An entry whose spec you edited by hand is left alone.
- `battlestack pull` now applies the `nuxt-auth-utils` `^0.5.34` pin to
  existing projects. It reached new scaffolds only, so a project created while
  0.6 was the latest release kept `0.6.2` and a failing type-check after `pull`.
- Plugin authors: `collectDeps()` may return `retired`, a list of specs the
  feature used to declare. `battlestack pull` removes such a dependency from
  `package.json` while it still carries exactly that spec and no enabled
  feature declares the name, and `battlestack remove` strips it with the
  feature.
- Generated projects ignore `.claude/worktrees/`, where Claude Code agents
  create their git worktrees. Each is a full checkout, so git, editors and file
  search treated it as part of the project, and `nuxt dev` and `vitest --watch`
  watched every file in it. `.gitignore` lists it, `nuxt.config.ts` adds it to
  Nuxt's and Nitro's `ignore`, and `vitest.config.ts` leaves it out of watch
  mode. Existing projects get all three via `battlestack pull`.
- The reference `ExampleCalendar` component imports `VueDatePicker` as the
  named export `@vuepic/vue-datepicker` 14 ships, instead of a default import
  that broke `pnpm run build` as soon as a page used it, and turns off the time
  picker through `time-config`, the v14 prop. The Claude Code `vue.md` rule now
  names the named import. Existing projects get both via `battlestack pull`.
- The AI settings page lets an admin pick a reasoning effort per chat model
  config, for models that support one. The levels come from the AI gateway
  when it reports them on `/v1/models` (sluis.ai does), else from a built-in
  table covering GPT-6, GPT-5.x, gpt-oss, Claude, Gemini 2.5 to 4, Mistral
  Large, Grok 3 mini, GLM-5, Qwen 3.5/3.6 and Gemma 4. "Default" sends nothing,
  so the model keeps its provider default, which the picker names (`high` for
  Mistral Large). Existing projects get a
  new nullable `ai_model_configs.reasoning_effort` column via
  `battlestack pull`; run `battlestack db:generate` afterwards and commit the
  migration. Until it is applied the AI settings page errors, while agents
  keep running at their provider default.
- `battlestack login` works in a project that has not yet been pulled past
  nuxt-auth-utils 0.6: it signs the magic link with `NUXT_SESSION_PASSWORD`
  when `.env` has no `NUXT_APP_SECRET`, the key that project's server still
  verifies with. It also waits up to 5 seconds for the dev server, so a cold
  first render is no longer reported as "not reachable".
- A generated project's `.gitignore` lists `.claude/settings.local.json`, Claude
  Code's per-person settings file. Existing projects get the line via
  `battlestack pull`; one that already committed the file still has to run
  `git rm --cached .claude/settings.local.json` once.
- `battlestack --help` lists every plugin command. One whose short name is taken
  by a built-in or feature command (a plugin's `login` next to the auth
  feature's), or provided by two plugins (`deploy`), was hidden or shown in a
  form that does not run; it is now listed as `<namespace>:<command>`.
- Auth moves to nuxt-auth-utils 0.6 and Nuxt 4.6. Sessions are sealed with a
  key derived from `NUXT_APP_SECRET`, which replaces `NUXT_SESSION_PASSWORD`,
  and the session cookie is now `nuxt-auth-session`, so every user is logged
  out once. `battlestack pull` renames the key in `.env` and `.env.example`,
  keeping its value, and removes `session.password`, `sessionHeader` and a
  `name: 'nuxt-session'` from `nuxt.config.ts`. **Set `NUXT_APP_SECRET` in every
  deployed environment before deploying**: pull cannot reach those, and a
  production build without it refuses to boot. `pull` lists this step in
  `.battlestack/pull/REPORT.md`, along with deleting an edited or owned copy of
  the old `server/plugins/00-session-password-guard.ts`, which would stop every
  production boot. Every generated project now requires Nuxt 4.6, with or
  without auth, and `@nuxt/cli` 4.0.3: 4.0.1 crashes `nuxt dev` on Nuxt 4.6.4.
  To move the copy Nuxt itself uses, the install that `pull` and a new project
  run is followed by `pnpm dedupe` or `npm dedupe`. A bun project gets a note to
  run `bun update @nuxt/cli` instead.
  Passkeys need `@simplewebauthn/server` 13.3.2 or later, which `pull` installs.
  nuxt-auth-utils 0.6 no longer reads a session from an `x-<name>-session`
  request header, so a logged-out or revoked session cannot be replayed that
  way.
- The Claude Code rules now ask for `pnpm run typecheck` next to lint and tests,
  and rule out getting checks green by suppressing them (`@ts-ignore`, `as any`,
  `eslint-disable`, skipped tests, `--no-verify`). `security.md` adds that nothing
  secret goes under `runtimeConfig.public` and that user content is never rendered
  with `v-html`. Existing projects get this via `battlestack pull`.
- The generated Dockerfile pins the latest `node:24-alpine` image
  (`sha256:8a32c8c`).
- `@battlestack/theme` requires `@nuxt/kit` `^4.7.0`, in step with Nuxt 4.7.
- `pull` merges upstream changes into files you edited instead of only staging
  them. Edited files get a three-way merge against the version battlestack last
  wrote, with diff3 conflict markers where both sides changed the same lines.
  Those versions are kept in `.battlestack/base/`, which should be committed;
  a project's first merge finds them in git history.
- `pull` no longer overwrites local work. A feature new to the project stages
  its file when you already have one at that path, the Dockerfile is merged
  like any other file, and a check after the update restores and merges any
  edited file a feature (including a plugin's) wrote over.
- `pull` requires a clean working tree (`--allow-dirty` to override), refuses to
  start while a file still has the conflict markers of an earlier pull's
  merge (other markers, such as a `<<<<<<< HEAD` left by git, do not block it),
  writes
  `.battlestack/pull/REPORT.md` with what is left to do and how, and exits with
  code 2 when that list is not empty. A later pull keeps listing a staged
  `.new` or a backup until you delete it, a step until you delete its line
  from the report, and a file no longer managed until you delete the file or
  its line. Console output is one line per feature.
- Lint errors a project already had no longer make every `pull` exit with
  code 2. When `eslint --fix` fails, pull lints the files it changed or added
  and lists lint in `REPORT.md` only when one of those still has errors.
- Generated projects ship a `battlestack-upgrade` skill for AI agents, and the
  generated AGENTS.md and README describe the merge instead of the old staging.
- With `nuxt4:storage` on, every `nuxt4:database` update staged
  `server/database/schema/users.ts` for a manual merge, and taking the staged
  file dropped the `avatar_key` column. The database feature now ships
  `users.ts` with `avatarKey` when storage is on, and an edited `users.ts` is
  merged instead of staged. If an earlier pull already led to a migration that
  drops `users.avatar_key`, `pull` adds a migration that puts the column back
  and lists the dropping migration in `REPORT.md`, so you can take the drop
  out wherever it has not run yet. It does not edit that migration itself,
  since the migrator would run an edited migration again.
- A drizzle journal or snapshot that does not parse no longer stops `pull`
  after it has written the manifest. The avatar repair and any other failure
  while checking for a schema migration become a step in `REPORT.md`.
- `pull` removes a file a feature no longer ships only after every feature has
  updated. A file moving to another feature, whichever of the two updates
  first, is no longer deleted or written back in the same run, and a pull that
  stops halfway leaves it in place. An edited file that moves is merged by its new
  owner and stays tracked, also when the old owner updates first. When there
  is nothing to merge against, it is staged and still tracked by the new owner.
  Before, it was staged, listed as no longer managed and staged again on every
  update.
- When two features ship the same file and the one whose version wins stops
  shipping it, `pull` now writes the other feature's version in the same run,
  whichever of the two updates first. Before, the file could keep the old
  owner's content, which may refer to files that pull just deleted.
- `pull` leaves files claimed with `battlestack own` untouched when their
  feature writes them outside its template folder, such as the Dockerfile, and
  no longer drops a feature's `own` entries when that feature declares
  structural files.
- `shared:github` no longer reports a project's own `production.yml`,
  `staging.yml` or `development.yml` as no longer managed when it never wrote
  that file.
- On Windows, `pull` no longer lists deleting the old nuxt-auth-utils 0.5
  session password guard as a step when it already removed the untouched
  file, which kept every later pull exiting with code 2.
- `battlestack add` no longer erases an earlier pull's unfinished items from
  `.battlestack/pull/REPORT.md`; it puts its own section first. Adding the
  same feature again replaces that section instead of adding a second one.
- `battlestack pull` works on a project in a subfolder of a git repository:
  the clean-tree check, the repair of local edits and the merge base from git
  history only look at the project folder.
- Line-ending and other checkout filters (`.gitattributes`, `core.autocrlf`)
  no longer make untouched files look edited during `pull`, `remove` and
  `doctor`. An untouched file a feature no longer ships is removed instead of
  listed as no longer managed.
- `pull --force` and `pull --overwrite` start even when an earlier pull left
  conflict markers. A local edit that a feature wrote over is kept as
  `.battlestack/pull/<path>.bak` under `--force`, and replaced without a
  backup under `--overwrite`.
- A file `pull` staged for a manual merge is no longer staged again on every
  later update once you took the `.new` as is. Pull remembers the staged
  version in the manifest, so a file that matches it exactly counts as
  unchanged. A file that does not match it, edited further or never taken, is
  staged again with the newer version, never merged against the staged one.
- When `pull` puts back your edits and stages a feature's file, every feature
  tracking that file keeps its earlier record, so the next pull merges against
  the version you actually have. A binary file is staged, never merged as
  text.
- A file `pull` stages after putting back your edits now gets a `.patch` next
  to the `.new`, as the report says. The report lists a restored file once, and
  each feature's line counts merges, conflicts and staged files from all of its
  writes.
- The `battlestack-upgrade` skill for AI agents now covers schema changes:
  finish schema merges first, run `db:generate` in a terminal for renames,
  read every generated migration for dropped columns, and never copy a staged
  schema `.new` over the project's file. It also covers `--force` backups,
  monorepo projects, deleting each finished step from `REPORT.md`, and checking
  that a second pull exits with code 0 once nothing is left.
- A project scaffolded before the 3-day release-age policy can have a
  `pnpm-lock.yaml` with packages younger than the policy allows, and pnpm then
  refuses every script once `pull` adds the policy. `pull` now detects that,
  skips lint and `db:generate`, and lists the fix in `REPORT.md`:
  `pnpm clean --lockfile && pnpm install`, then lint, the tests and
  `db:generate` if the schema changed.
- A feature whose update fails without stopping `pull` keeps its old version
  in the manifest, so the next pull tries it again. `REPORT.md` lists the
  failure and pull exits with code 2. Before, it was recorded at the new
  version and never retried.
- The landing layout has a `#header-actions` target in its header, shown at
  every width, so a page can add an action such as "New chat" with
  `<Teleport to="#header-actions" defer>` instead of editing the layout. The
  layout belongs to your project, so `pull` does not change it: the pull that
  brings this in lists the edits to make under Optional in `REPORT.md`,
  without counting them as work left. The `battlestack-ui` skill tells AI
  agents to check that the page's layout has the target and to add it if not.
- A prompt can be up to 100,000 characters instead of 10,000, and a prompt that
  cannot be saved shows the reason in the toast instead of a bare 400. The e2e
  test for it puts the prompt's own content back afterwards instead of
  resetting it to the seed, so an admin's edit on a dev server survives a run.
- The AI settings e2e test sets the model from `NUXT_AI_GATEWAY_CHAT_MODEL`
  instead of a hard-coded one, and puts the chat model an admin chose back
  afterwards, so a run against a dev server leaves its settings as they were.
- The project's own Mastra agents are registered on boot again: Mastra 1.x
  renamed `getAgents()` to `listAgents()`, so only `default` showed up in the AI
  settings. Boot now warns when it finds no agents.
- `battlestack own` and `disown` apply to every feature that tracks a path, so
  a file tracked by two features, such as `app/app.config.ts`, is really yours.
  `pull`, `add`, `doctor` and `remove` treat a path owned under any feature as
  owned, and `pull` never changes an owned file. Paths owned with an earlier
  version need no migration.
- `battlestack disown` refuses a file of the project shell, such as
  `app/layouts/default.vue`: `pull` hands those back to you on every run, so
  disowning one changed nothing. The message points at
  `battlestack pull --overwrite` to get the shipped version back.
- `pull` no longer adds the theme imports to an owned
  `app/assets/css/main.css`, and the `eslint --fix` pass of `pull` and `add`
  gives every owned file its own bytes back.
- A path owned only under a feature whose plugin did not load stays owned
  during `pull`, as `doctor` already reports it. `battlestack remove` hands a
  path the removed feature owned but did not ship to the features that do
  track it, so the next pull of one of them leaves it alone.
- A feature whose plugin did not load keeps its manifest record on `pull`
  instead of being dropped, so its files stay managed.
- `battlestack remove` of a feature whose plugin did not load refuses when
  another installed feature requires it, unless you pass `--force`. `remove`
  also takes the project lock, so it refuses to run while another battlestack
  command such as `pull` is running.
- `shared:github` drops its records of the deploy workflows it no longer ships.
- `pull` keeps a project's dependency range when it already has a higher floor
  in the same major than the feature asks for. Below 1.0 that has to be the
  same minor, as a caret range means there.
- Ports written into committed files (`docker-compose.yml` defaults, the
  `mastra:studio` script) depend only on the project name, so they no longer
  change between machines. `.env` still overrides them locally.
- A project-mode command run outside a project, such as `battlestack pull`,
  explains that there is no project here instead of starting a new one with
  that name.
- The project name recorded in `.battlestack/manifest.json` now always wins over
  the directory name. Before, any project command in a clone, CI checkout or
  renamed directory silently renamed the project to the directory name, and
  `pull` then rendered that name into compose projects, hostnames, secrets and
  image names. A mismatch now prints a one-line note, except under CI, where
  the checkout directory is usually the repository name. Renaming the
  directory no longer renames the project: use the new `battlestack rename
  <name>`. A project already renamed this way gets its name back with
  `battlestack rename <old-name>` (the old name is in the manifest's
  `previousNames`). The first `pull` after a rename re-renders every feature,
  also at unchanged versions, without touching owned or edited files, and lists
  the tracked files that still contain the old name. When a feature fails or its
  plugin does not load, the rename stays pending for the next pull.

- A skill whose `skills add` fails no longer ends the run on a plain "Scaffold
  complete" or "Update complete": the closing line names the skills that were
  not installed. The warning points at access (`gh auth login` or git
  credentials for the source's host) and `battlestack pull --skills-only`, not at
  the registry.
- `pull` no longer rewrites `runtimeConfig` in `nuxt.config.ts`: it only adds
  the keys a feature needs that are missing, so your comments and the values
  you set (`public.allowRegistration: true`, an `oauthProviders.<provider>:
  false`) stay. Check your `runtimeConfig` for comments or values an earlier
  `pull` reset.
  For preset authors, `mergeShallow` in `@battlestack/core/utils/ts-file.js` is
  now `mergeDefaults`.
- `pull` now stops with a clear error when `runtimeConfig` in `nuxt.config.ts`
  is a variable or shorthand instead of an inline object, where it used to
  crash with a proxy error. A default that cannot be added because its parent
  is not an inline object (for example `public: pub`) is reported as a
  warning instead of being skipped silently, and `pull` lists it as a step in
  `REPORT.md` and exits with code 2. An explicit `null` is kept as your value.
  For preset authors, `mergeDefaults` now returns the paths it could not add,
  and `objectLiteralAt` is exported from `@battlestack/core/utils/ts-file.js`.
- `pull` no longer appends the template's favicon and apple-touch-icon links to
  a project that declares its own icons: browsers take the last matching icon,
  so those links overrode the project's branding. Any `icon`, `shortcut icon` or
  `apple-touch-icon` link counts, in any casing, with a quoted `'rel'` key or an
  upper-case `REL` attribute too, when it is in
  `nuxt.config.ts#app.head.link`, `app/app.vue` or a layout under
  `app/layouts/`. Icon links set in a page, a plugin or `app/error.vue` are not
  detected. `pull` notes when it skips the links, and removes the three
  template links when an earlier pull added them.
- `battlestack pull` runs `db:generate` when it changes a file under
  `server/database/schema/`. Before, the schema change came without a
  migration and never reached production, which applies only committed SQL.
  Pull names the new SQL file to commit. When no file appears (with
  `--skip-install`, a rename drizzle-kit has to ask about, or a schema file
  still waiting for your merge), the step goes into
  `.battlestack/pull/REPORT.md` and pull exits with code 2. Scaffold also
  checks for the SQL file instead of trusting drizzle-kit's exit code.
- `pull` now gates a hardcoded `security.rateLimiter` in `nuxt.config.ts` on
  `NUXT_RATE_LIMIT_DISABLED`, keeping its values, nested options included.
  Projects scaffolded before the gate existed could not switch the
  nuxt-security limiter off for e2e runs. An inline object behind `as` or
  `satisfies` is gated too. A limiter that is `false`, already gated (casts
  included) or set from a variable is left alone.

## v1.4.0 (2026-10-15)

- Keep the generated `AGENTS.md` short: feature sections move to
  `docs/battlestack/<feature>.md`, and `AGENTS.md` keeps the house rules plus one
  pointer line per file (60 KB to 6.5 KB for a full-featured project). On `pull`,
  an edited generated doc is backed up under `.battlestack/pull/`, an owned one
  is left alone, and a disabled feature's pristine doc is removed.
- Show localized inline email/password validation in user-admin create/edit and
  signup forms; reuse the canonical password policy and display API error details.
- Run emitted password-policy and Nuxt form regression tests in generated projects.
- Preserve explicitly owned obsolete template files during updates, including
  the password-policy move from `server/utils/` to `shared/utils/`.
- Translate API password-policy rejections in signup and user-admin forms,
  validate the user-admin name length before sending, and clear a stale create
  error when the dialog reopens.
- Warn on `pull` when an old `server/utils/password-policy.ts` or its test stays
  beside the shared policy.
- Include `shared/**` in generated Vitest coverage.
- Pin generated projects to TypeScript 6: `vue-tsc` and typescript-eslint do not
  support TypeScript 7 yet. A feature's explicit dependency range now also wins
  over a peer pin that `nuxi module add` wrote into the other bucket.
- Install the lefthook git hooks: generated projects get a
  `prepare: lefthook install || exit 0` script, and `pull` runs it once.
- Format the template files with the generated project's own ESLint config, so
  `pull` no longer turns style differences into merge conflicts. CI now lints
  the raw templates with that config.
- `battlestack <command> --help` prints that command's usage, and `--help`
  inside a project lists the core commands (`pull`, `own`, `doctor`, …).
- `/api/health` and `/api/health/ready` no longer return the database driver's
  error message, which could name the host or user; it goes to the server log.
  The same holds for a failed boot task such as the migration on boot: `boot.failed`
  now names the task, not its error.
- Ship Claude Code rules as `.claude/rules/*.md` with `paths:` frontmatter instead
  of Cursor-format `.mdc` files that Claude Code never loaded. Drop the always-on
  `rules/skills/` duplicates of the `.claude/skills/` workflows, the inert
  `.claude/hooks/hooks.json`, and the `k8s.mdc` entry in the generated `AGENTS.md`.
  Align the index naming rule with drizzle (`<table>_<cols>_idx`).
- Pin the production Dockerfile's `node:24-alpine` base image by digest in both
  stages, and remove npm, npx and corepack from the runtime stage, which only
  runs `node`. Updating the base image is now an explicit change to the digest.
- Index every `user_id` foreign key in the scaffold's schema (sessions, files,
  audit events, backup codes, passkeys, reset and verification tokens, OAuth
  accounts), so deleting a user no longer scans each of those tables. Existing
  projects get the schema change on `battlestack pull`; run
  `battlestack db:generate` afterwards and commit the new migration.
- Ship `test/e2e/api/auth.test.ts` with `nuxt4:auth` instead of `nuxt4:vitest`, so a
  project without auth (`nuxt4-minimal`) no longer fails its own e2e suite. `pull`
  removes the untouched file from such projects.
- The `with-db` health check no longer imports `nuxt4:auth`'s `session-password.ts`,
  so a template that enables `nuxt4:database` without `nuxt4:auth` builds. The
  built-in templates always pair them; a plugin template need not.
- `createTestUser` moved from `test/helpers/setup.ts` (`nuxt4:vitest`) to
  `test/helpers/users.ts` (`nuxt4:auth`) and no longer takes an admin cookie: it
  inserts the user directly instead of calling `nuxt4:user-admin`'s `POST /api/users`,
  so the auth-2fa and storage e2e suites pass without user-admin. Update your own
  tests to `import { createTestUser } from '~~/test/helpers/users'` and drop the
  first argument.

### Commits

- chore(deps): bump vitest from 5.0.3 to 5.0.4 in the dev-tooling group (bd26240)
- ci: require a changelog entry for changes that ship (8373b61)
- fix(release): fold the Unreleased notes into the release stanza (e87afb2)
- fix(preset-nuxt4): resolve the two template feature-scope violations (97a89a5)
- test(preset-nuxt4): state each optional call's real guard (cf52953)
- test(preset-nuxt4): check every template's feature scope, not only vitest's (fbc72c5)
- chore: bump auth past the stack base (65c1990)
- fix(bump-check): see the feature a file was moved out of (31d7da3)
- chore: bump auth and vitest past main (ae286d2)
- fix(vitest): ship the auth e2e test with nuxt4:auth (93aa8a5)
- ci: bypass the bump check with a skip-bump-check label (541bb05)
- chore: bump audit-log, auth-2fa, auth-recovery, auth-verification, auth and storage past main (f74fcde)
- chore: bump auth, vitest and docs past main (9881dd7)
- fix(auth): refuse revoked sessions on every request (3f08e8f)
- ci: correct why the theme job links the checkout (6efb206)
- chore: rebump after rebasing onto main (be03513)
- fix(ai-tool-config): point agents at the workflow skills from global.md (b0dd2e2)
- fix(ai-tool-config): ship Claude Code rules in a format Claude Code loads (4eb58d4)
- ci: install the theme scaffold without a frozen lockfile (01c90d2)
- chore: rebump after rebasing onto main (57595c4)
- fix(database): keep a boot task's error out of the health responses (da094c8)
- fix(health): keep the database error out of the public health responses (454c1b4)
- ci(dependabot): keep the template's digest-pinned node image current (25f85cf)
- ci: scaffold with the theme layer and build it (50c97d7)
- chore(deps): drop the postcss override (abde25d)
- chore(deps): regenerate the lockfile and update within ranges (482ee1e)
- fix(cli): print self-update's usage for `self-update --help` instead of running it (252b243)
- fix(preset-nuxt4): patch nuxt.config.ts without reformatting it (cec625c)
- fix(add): run the eslint --fix pass after adding a feature (fa91019)
- chore(deps): bump the dev-tooling group across 1 directory with 2 updates (26485a7)
- chore(deps): bump vite from 8.3.2 to 8.3.4 (5221261)
- chore(deps): bump @nuxt/kit from 4.5.2 to 4.6.1 (63076ad)
- Revert "fix(ai-tool-config): start Playwright MCP with the bundled Chromium" (a109c38)
- fix(ai-tool-config): start Playwright MCP with the bundled Chromium (11729b2)
- fix(cli): show a core command's usage for `<command> --help` (c1845b2)
- fix(nuxt4): format templates with the generated project's ESLint config (27d1e7d)
- fix(ci): install the lefthook git hooks from a prepare script (8ddd0aa)
- feat(docs): keep the generated AGENTS.md an index (90aede9)
- perf(db): index every foreign key in the scaffold's schema (0b6d6e8)
- fix(docker): pin the base image by digest and drop npm from the runtime stage (3eb5180)
- fix(user-admin): drop outstanding reset links on an email or password change (29cfcfa)
- fix(nuxt4): pin generated projects to TypeScript 6 (295bbc8)
- fix(nuxt4): address review on user form validation (943d0b6)
- fix(nuxt4): explain and validate email and password requirements (ce0c0c6)
- fix(core): preserve explicitly owned obsolete template files (85ca934)
- fix(admin): type async-data fetch responses explicitly (dddd0ac)
- fix(mastra): bump past current main feature version (2afd8c2)
- fix(mastra): type admin fetch responses to avoid recursive route inference (f6d2aff)
- fix(auth-2fa): type fetch responses to avoid recursive Nuxt route inference (eac4964)
- fix(docs): bump writer for release workflow documentation update (b30dd65)
- fix(mastra): turn Mastra's PostHog telemetry off by default (f7d6371)
- chore(deps): bump vite from 8.3.1 to 8.3.2 (178a01c)
- fix(docker): pin pnpm to a major in the generated Dockerfile (361ead2)
- fix(release): pass when a retried POST finds the release already created (cd2c879)
- fix(core): keep the recorded project name inside a git worktree (2bfd5c6)
- docs(readme): cover plugin outdated, update and auto-update (68f6f65)
- docs(readme): rewrite in plain language and add a quick start section (cd08363)
- docs(readme): add npm, CI, node and license badges; list all six packages (b65becf)
- fix(release): keep the token out of argv and report every publish failure (6a677d3)
- fix(release): survive old curl and transient API errors when publishing (fe54c02)
- fix(release): publish the release through the REST API, not the gh CLI (a5c2799)
- fix(docs): say what pull really does to an edited file (0c78ea1)
- fix(core): run `skills add` with git and ssh unable to prompt (d7eded3)
- chore(deps): bump the dev-tooling group across 1 directory with 2 updates (b203217)
- feat(cli): plugin update, outdated and an auto-update policy (8b5d5f9)
- chore(deps): bump vite from 8.3.0 to 8.3.1 (5396f15)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v1.3.0...v1.4.0)

## v1.3.0 (2026-09-24)

- fix(release): count only plain tags, see lightweight ones, keep branch names out of the script (3832a58)
- chore: rebump after rebasing onto #25 (ce31cbc)
- fix(landing-shell): keep the layout comment inside the template root (fed8068)
- feat(build-info): report the running version and commit in the app (61d100a)
- chore: bump chat, mastra and docs past the versions #25 took (1763cae)
- fix(chat): one system prompt per call, and authenticate the WebSocket route (551d4de)
- fix(storage): address in-network S3 endpoints path-style (12cd143)
- feat: hold new releases for a fixed 3 days, drop the release-age ramp (2d43e85)
- chore: drop the changelog comments above feature versions (1f55465)
- fix: make scaling replicas up and down safe, not just running them (3cb06b1)
- chore: bump nuxt4:docs to 1.0.21 after a version collision with main (63d31d3)
- fix: address code review on the replica-safety work (a7c9a23)
- feat: make the scaffold safe on multiple replicas (40d188f)
- chore(deps): bump the dev-tooling group with 2 updates (e35bba3)
- fix(pull): stop reporting an unloaded plugin's feature as removed upstream (4dda34f)
- fix(cli): surface a plugin that failed to load, on every command (9e93d12)
- fix(mastra): cast the gateway model past Mastra's stale vendored provider types (7c10537)
- chore: ignore the local .build cache directory (fc286ae)
- test(core): cover all three extension branches advertising into the catalog (06a3825)
- fix(theme): add publish metadata and keep company logos out of the tarball (09a7011)
- feat(core): advertise template-extension features in the framework catalog (fe5439a)
- feat(theme): make @battlestack/theme publishable (ea1b21c)
- chore(deps): bump magicast from 0.5.4 to 0.5.5 (509b11c)
- chore(deps): bump @types/node in the dev-tooling group (8afa476)
- fix: address second review round on PR #12 (a2c22b7)
- fix: stop pull from silently clobbering files shared across features (5c80867)
- fix: Windows rel-path handling + phantom h3 dependency in scaffolds (948bf20)
- fix: address PR #12 review findings (3544628)
- feat: Battlestack design system as a Nuxt UI theme layer (2d297a8)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v1.2.0...v1.3.0)

## v1.2.0 (2026-09-15)

- fix(gitignore): don't emit a double comma when topping up a reflowed block (8bccb9a)
- chore: rebump the three features #35 and #37 took to the same versions (9304a0f)
- fix(gitignore): ignore `.claude/**` so scoped skill content is not linted (e88ceac)
- fix(core): scope `skills add` to the configured agent, non-interactively (4323a9e)
- fix(core): run `skills add` non-interactively (630c6c9)
- fix: ignore .claude in eslint, gate dependency review, name a missing pm (c0270a8)
- docs: narrow README to a pointer, explain the @tiptap peers (d7f9581)
- docs(agents): correct the deploy claim, drop a private-plugin filename (9ed593d)
- docs(agents): close the AGENTS.md gaps a first external scaffold hit (934ba0b)
- fix(docker): resolve npm-aliased deps in the built image, guard the rest (d1f8f1d)
- chore(deps): bump the dev-tooling group across 1 directory with 3 updates (a09f51c)
- fix(core): probe both loopback families before calling a port free (702ec64)
- fix(preflight): gate the pm the scaffold uses, and state the pnpm floor (dace016)
- fix(preflight): fail on pnpm below the supported minimum (2bfa2e6)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v1.1.0...v1.2.0)

## v1.1.0 (2026-09-08)

- core: addDefaultEnabledOptional on extendTemplate (#31) (e94eed5)
- docs: update PRD link in docs README (a79a501)
- docs: rename prd.md to PRD.md (a2183e4)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v1.0.0...v1.1.0)

## v1.0.0 (2026-09-01)

- revert(icons): restore the original apple-touch-icon bytes (3a31a3f)
- fix(icons): make the icon pack actually reach existing projects (12ab48c)
- ci: make CI a required merge gate for main (20457d9)
- chore(deps): bump the dev-tooling group across 1 directory with 4 updates (5ebe19d)
- fix: drop baseUrl so the workspace type-check survives TypeScript 7 (31d2007)
- chore(deps): bump ora from 8.2.0 to 9.4.1 (10d8aa8)
- fix(icons): match the platform separator in structuralFiles() (1ec0a46)
- chore(deps): bump magicast from 0.5.3 to 0.5.4 (a129a28)
- ci: bump actions/setup-node from 6 to 7 (7842b38)
- ci: bump actions/upload-artifact from 4 to 7 (70e8d34)
- feat(icons): ship the battlestack icon pack as the scaffold default (27a5930)
- fix(core): keep binary template assets intact on the pull path (cff4b38)
- chore: take SonarQube out of the public preset (5e1f288)
- docs: add a product requirements document (7460482)
- docs: use security@sevenlab.ai so every contact address shares one domain (0a617d1)
- docs: add a user-facing documentation set and GitHub community files (76b09f7)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v0.9.0...v1.0.0)

## v0.9.0 (2026-08-31)

- fix(health): readiness gates only on applicable config, in both variants (22e6916)
- fix: address the review findings — fail-closed gates, dry-run steady state, bounded docker writes (49baf03)
- chore: fixed the CI from running twice (d48f525)
- fix: bound the docker probes in detectStale, and stop the test spawning (08793b5)
- fix: keep dry runs out of the release environment, gate latest on promote (068ac42)
- fix: quote the release inputs and fail the bump step loudly (e59b4e5)
- fix: harden the version script against bad operator input (c8d5a4b)
- test: stop spawning real docker from the db unit tests (f9ed406)
- feat(health): split probe endpoints — /api/health/live and /api/health/ready (8d0230d)
- docs: scope the v0.1.0 changelog stanza to what 0.1.0 actually shipped (71d2ac0)
- ci: manual-approval releases, lockstep versions, production branch (c2e7d92)
- fix: make --dry-run write nothing during create (12ce8fa)
- fix: resolve plugin command dispatch by token, fqid and dry-run intent (0aa5316)
- fix: dispatch plugin commands through one shared code path in both modes (23fa619)
- cli: plugin-contributed commands work inside project mode (54a0172)
- fix: apply review findings and gate feature version bumps in CI (da02c6b)
- fix: resolve the database feature via enabledHas in generateInitialMigration (01225a8)
- feat: generate the initial drizzle migration at scaffold time (92cb764)
- fix: apply server/database/extensions in every migrate path, not just dev db:push (3667067)
- chore: drop every openai/gpt-4o-mini reference (a9ca404)
- fix: point the chat fallback at an id the catalogue actually serves (49dda58)
- fix: reach for the sluis alias only when the gateway is sluis (0d7ae06)
- refactor: preset-driven gateway defaults, not a provider-named constant (e44cf8e)
- fix: satisfy generated-project typecheck in icon-ssr-fetch plugin (2f49a6e)
- fix: restore SSR icon loading and make test-runner 503-aware (5cd0ea8)
- feat: default chat model to sluis/chat alias, prompt custom gateways (5949b0b)
- ci: publish via npm Trusted Publishing (OIDC) instead of a token (c6a4cb2)

## v0.1.0 (2026-08-13)

- feat: split the CLI into @battlestack/cli plus an unscoped npx wrapper (fcfb034)
- test: reword doctor test fixture flagged by leak-guard (92d3761)
- fix: satisfy generated-project lint in gateway template (2fefd41)
- refactor: address review — drop legacy fallbacks, harden gateway config (6f681cd)
- feat: generic OpenAI-compatible AI gateway with sluis.ai preset (2842d9e)
- docs: add installing and updating section to README (1a3aef4)
- docs: fill README content gaps — why, capabilities, components, authorship (cb49ea6)
- Initial commit (c5c3486)
