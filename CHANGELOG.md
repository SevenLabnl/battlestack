# Changelog

## Unreleased

- Prompt defaults now live in one file per prompt, `server/prompts/<key>.md`,
  with `name` and `description` in frontmatter and the prompt text as the
  body. The file name is the key plus `.md`, dots included. A production
  build inlines these files into the server bundle and fails on a malformed
  one, so the Docker image, which only ships `.output`, still has them. The
  seed and Vitest read them from disk. `getDefaultPrompts()` keeps its name
  and return shape.
- New `pnpm prompts:export` (`nuxt4:prompts`) brings prompts tuned in the
  admin back into code. It writes every prompt whose `content` differs from
  `default_content` to `server/prompts/<key>.md`, taking name and description
  from the row. It reads `NUXT_DATABASE_URL` (or `--database-url <url>`),
  only ever reads the database, and `--dry-run` lists what would change. Then
  commit and deploy.
- Existing projects: `battlestack pull` adds `server/prompts/agent.default.system.md`,
  the loader and the `prompts:export` script. An unedited
  `server/utils/prompts/defaults.ts` is replaced. If you added entries to it,
  pull either merges your copy with the new one in place, where your entries
  usually end in a conflict because the shipped entry next to them is gone, or,
  when it has no earlier upstream version to merge against, leaves your file
  as it is and stages the new one in `.battlestack/pull/`. Either way, move
  your entries into the `inCode` list of the new `getDefaultPrompts()`, or into
  their own `server/prompts/<key>.md`: both are read. A file wins over an
  `inCode` entry with the same key and logs a warning, so if you had changed
  the text of `agent.default.system` in `defaults.ts`, put that text in its
  `.md` file. Until the new `defaults.ts` is in place the `.md` files are not
  read, and `prompts:export` says so and exits with an error.

## v1.6.0 (2026-12-08)

### Breaking changes: read before upgrading

- `nuxt4:oauth` no longer links a first GitHub or Google sign-in to an
  existing local account with the same email: it shows `email_in_use`. Set
  `NUXT_OAUTH_LINK_BY_EMAIL=true` to keep linking, which then only happens for
  a verified email. A first sign-in with an unverified email no longer creates
  an account (`email_unverified`).
- If you changed `login.vue`, `useAuth.ts`, `login.post.ts`, `logout.post.ts`,
  `server/utils/auth.ts`, `01.origin-check.ts` or `server/routes/_ws.ts`,
  merge the versions `battlestack pull` stages for the new login hooks.
- With `nuxt4:oidc`, an SSO-linked account signs in through SSO only, also
  while the SSO settings are missing or invalid. Keep one local admin that is
  not linked to SSO.

### All changes

- `@battlestack/theme` requires `@nuxt/kit` `^4.7.1`.
- New opt-in feature `nuxt4:oidc`: single sign-on through an OpenID Connect
  provider such as Authentik, next to password login. It uses the
  authorization code flow with PKCE and nonce, takes the user's role from
  provider groups (`NUXT_SSO_ROLE_MAP`), re-checks access every 15 minutes,
  and logs out in both directions. An account with an SSO identity signs in
  through SSO only. A first sign-in whose email matches a local account is
  refused unless `NUXT_SSO_LINK_BY_EMAIL=true`. The provider must send
  `email_verified: true` (Authentik's default email mapping sends `false`).
  Add it with `battlestack add nuxt4:oidc`, run `battlestack db:generate`,
  fill in the `NUXT_SSO_*` variables and set `NUXT_PUBLIC_SSO_ENABLED=true`.
  A project has to `battlestack pull` first, because the feature needs the
  new login hooks. The SSO-only rule also holds when the SSO settings are
  missing or invalid: SSO-linked accounts are then signed out until the
  settings are fixed, so keep one local admin that is not linked to SSO.
  `battlestack login <email>` works for an SSO-linked account in `nuxt dev`.
- **Breaking:** `nuxt4:oauth` no longer links a first GitHub or Google sign-in
  to an existing local account with the same email; it shows
  `email_in_use` instead. Set `NUXT_OAUTH_LINK_BY_EMAIL=true` to link, which
  then only happens for an email the provider confirms (Google
  `email_verified`, GitHub's verified public email). A first sign-in with an
  email the provider has not verified no longer creates an account; it shows
  `email_unverified` (GitHub's noreply address for an account without a
  public email still works). Emails are stored lowercased and match
  case-insensitively, provider links are looked up per provider, and the link
  is stored only after the session was allowed. `battlestack pull` lists this
  change as a step.
- `nuxt4:auth` gains server hooks that other features can use:
  `auth:password-login` can refuse a password login after the password check, `auth:session-create`
  can refuse any new session (password, passkey, magic link, OAuth),
  `auth:logout` can send the browser elsewhere after logout, and
  `auth:session-live` lets the chat WebSocket apply the same session checks
  as the server middleware, which never runs for a WebSocket. The login page
  shows a single sign-on button when `runtimeConfig.public.sso.enabled` is on.
  Without a feature using them, login, logout and chat behave as before.
  Existing projects get these files via `battlestack pull`; if you changed
  `login.vue`, `useAuth.ts`, `login.post.ts`, `logout.post.ts`,
  `server/utils/auth.ts`, `01.origin-check.ts` or `server/routes/_ws.ts`, you
  merge them.
- New projects from `nuxt4-ai` and `nuxt4-fullstack` get the Battlestack theme
  by default (`nuxt4:battlestack-theme`, opt out at scaffold time with
  `--disable`). `nuxt4-minimal` keeps it off.
- The app shell follows the Battlestack design: a white top bar on a stone
  page, the logo at the left with the menu next to it, the Admin menu as a
  plain list, and a smaller avatar with two initials. A search field in the
  top bar (and `⌘K` / `Ctrl+K`) opens a command palette over every page in the
  menu plus profile and security.
- `app/components/AppLogo.vue` renders the logo in the header and on the
  sign-in screen: `<BsLogo>` with the theme, the app name without it. A
  project that edits or owns the file keeps its own logo.
- The sign-in screen is a split card: an image on the left
  (`public/img/auth-cover.svg`, the Battlestack mark, replaceable by a photo)
  and the form on the right, with the logo, a short description, "Forgot
  password?" under the password field, the single sign-on, passkey and OAuth
  buttons below an "or" separator, and an invite note when sign-up is off.
- Chat uses Nuxt UI's `UChatMessages` and `UChatPrompt`: your messages on the
  right, answers on the left with a copy action, a typing indicator until the
  first token, and suggestions while the chat is empty.
- The users page puts its title, search and filter chips (role, created)
  above the table, sorts on every column and adds a row menu (edit, copy
  email, change role, delete). `GET /api/users` takes `role`, `created`,
  `sort` and `order`. The users and prompts pages keep their titles outside
  the card, like the other pages.
- On Windows, `battlestack pull` no longer deletes `app/layouts/default.vue`
  when `nuxt4:landing-shell` updates. The layout patch recorded the file under
  a `/` path next to the `\` one the template writes, and the update then took
  the `/` entry for a file that is no longer shipped.
- Existing projects get the new templates via `battlestack pull`, which
  stages the new version under `.battlestack/pull/` for any file you have
  changed instead of overwriting it.

### Commits

- fix(nuxt4): leave a project's own AppLogo.vue alone on the first pull (3d9b432)
- fix(nuxt4): fit the single sign-on button into the new sign-in screen (290b5d8)
- fix: address review on the default styling PR (66090b5)
- feat(nuxt4): Battlestack design as the default styling (49bb5f0)
- chore(deps): bump vite to 8.4.1 and the theme's @nuxt/kit to 4.7.1 (7e7b8e4)
- fix(oidc): drop the SsoConfig re-export that Nitro auto-imports twice (1223a35)
- fix(nuxt4): address the review of nuxt4:oidc and the nuxt4:oauth linking change (a7d1a86)
- refactor(nuxt4): move OpenID Connect SSO into its own nuxt4:oidc feature (2f384fd)
- docs(changelog): mark the OAuth email-linking change as breaking (4d0b4a2)
- refactor(nuxt4): fold OpenID Connect SSO into nuxt4:oauth (61b8606)
- fix(nuxt4): no account linking by email unless enabled, password-login hook after the password check (4220194)
- feat(nuxt4): opt-in nuxt4:authentik feature for OpenID Connect sign-in (f34ea4b)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v1.5.0...v1.6.0)

## v1.5.0 (2026-12-02)

### Breaking changes: read before upgrading

- Auth moves to nuxt-auth-utils 0.6 and Nuxt 4.6. `NUXT_APP_SECRET` replaces
  `NUXT_SESSION_PASSWORD`: **set `NUXT_APP_SECRET` in every deployed
  environment before you deploy**, because a production build without it
  refuses to boot. The old value works. `battlestack pull` renames the key in
  `.env` and `.env.example`, but cannot reach deployed secrets.
- The session cookie is now `nuxt-auth-session`, so every user is logged out
  once after the deploy.
- A session is no longer read from an `x-<name>-session` request header.
- Every generated project requires Nuxt 4.6 and `@nuxt/cli` 4.0.3.
- Delete an edited or owned copy of `server/plugins/00-session-password-guard.ts`:
  it stops every production boot.
- After `battlestack pull`, run `battlestack db:generate` and commit the
  migration for `ai_model_configs.reasoning_effort`. Until it is applied the
  AI settings page errors.

### All changes

- A generated project no longer depends on `@ai-sdk/provider-utils-v5` and
  `zod-from-json-schema-v3`. `@mastra/core` stopped importing the first in
  1.64.0 and `@mastra/schema-compat` the second in 1.3.6, and all they still
  did was pull in `undici` 5, `@fastify/busboy` 2 and `zod` 3, which carry
  seven high-severity advisories between them and have no fixed release on
  those majors. Existing projects lose both via `battlestack pull`, as long as
  the Mastra they have installed no longer depends on them. A project on an
  older Mastra keeps them until `battlestack bump` moves it forward, which
  then removes them. A range `pnpm update` raised, such as `^3.0.44`, still
  counts as the original; an exact pin you set by hand is left alone.
- Plugin authors: `collectDeps()` may return `retired`, a list of specs the
  feature used to declare. `battlestack pull` removes such a dependency from
  `package.json` while it carries that spec, or a `^` or `~` range inside it,
  and no enabled feature declares the name. `battlestack bump` applies the same rule after
  upgrading, and `battlestack remove` applies it to the feature it removes.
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

### Commits

- fix(install): retire a dep whose range `pnpm update` raised (0882442)
- fix(install): retire deps on bump, match the spec on remove, keep the Mastra lookup in the project (c74e78c)
- chore(preset-nuxt4): bump shared:install to 1.2.3 and nuxt4:mastra to 2.2.3 (af04670)
- fix(mastra): retire the zod alias when no schema-compat sits beside the installed core (749ebdc)
- fix(cli): read an npm alias by its alias name on add and remove (e96a357)
- fix(mastra): stop shipping two aliases Mastra no longer imports (30b1a3c)
- feat(install): let a feature retire a dependency it once declared (1ff595a)
- docs: add REVIEW.md for /code-review (1625b4b)
- chore(deps): bump vite to 8.4.0, vitest to 5.1.2, @types/node to 26.6.11 and the theme's @nuxt/kit to 4.7.0 (2879cd9)
- fix(pull): reconcile #107's start-of-pull ownership with #101's --overwrite early return (2acd12b)
- fix(cli): say no feature manages a disowned path that none tracks (6233032)
- test(prompts): put the edited prompt's content back instead of resetting it (a4d6254)
- test(mastra): restore the chat config after the model update e2e case (b8e2134)
- docs(nuxt4): have the battlestack-ui skill check for the #header-actions target (bd07f7d)
- fix(cli): judge overwrite repairs by ownership at the start of the pull (9c47089)
- fix(cli): keep ownership held by an orphan record or a removed feature (40974b5)
- fix(nuxt4): leave owned main.css and owned files alone on theme splice and eslint pass (d652b08)
- fix(cli): refuse to disown a structural file and point at pull --overwrite (b11e9fb)
- docs(upgrade-skill): pass on Optional report items instead of applying them (05d1e73)
- fix(landing-shell): list the header actions slot as optional, not as work left (eb95d9e)
- fix(own): honor ownership in the direct patches and the overwrite repair (1edf8b9)
- feat(landing-shell): list the header actions slot as a step for existing projects (775152c)
- fix(pull): never change a file the project owns, edited or not; changelog for own (16992d5)
- fix(own): honor ownership during add, and keep --overwrite over owned files (d61e777)
- fix(own): own and disown a path for every feature that tracks it (133512b)
- chore(preset-nuxt4): bump nuxt4:landing-shell for the header actions slot (33e633d)
- fix(preset-nuxt4): header actions slot, longer prompts, e2e chat model, Mastra listAgents (4eb87b7)
- chore(vitest): bump nuxt4:vitest to 1.0.13 above main's 1.0.12 (e421e68)
- fix(pull): keep a moved file tracked when its new owner can only stage it (95da5a8)
- fix(pull): keep the record at the original hash and remember the staged one separately (2fa2f56)
- fix(pull): run the touched-files lint through the shared runner, and keep bump:check's entrypoint unconditional (6f6e286)
- test(pull): give the git-backed pull tests room on a loaded machine (f2481c1)
- fix(pull): count lint errors only in files the pull changed or added (b12dac2)
- chore(health): bump nuxt4:health and nuxt4:docs for the NUXT_APP_SECRET docs wording (f93f93e)
- fix(auth): match the old guard's manifest key with backslashes on Windows (a3ff9a6)
- fix(pull): list runtimeConfig defaults it could not add in REPORT.md (8231c13)
- fix(pull): keep the old version of a feature whose update failed (d36557d)
- fix(pull): record the staged version so a taken .new is not staged again (99b65d9)
- fix(pull): keep an edited file tracked when it moves to a feature that updates later (4c18dbc)
- fix(pull): write a deferred file when the later owner drops it, whatever the order (e15c48c)
- fix(scripts): fail bump:check when a feature version goes below the base (b76777f)
- chore(tooling): keep tsc, vitest, Nuxt and Nitro out of .claude/worktrees (af17c9f)
- docs(health): name NUXT_APP_SECRET as the secret the readiness probe checks (86440cf)
- chore(gitignore): ignore .claude/worktrees in this repo and in generated projects (27965a4)
- fix(pull): let --overwrite replace local edits without a .bak (c6b7472)
- fix(auth): let login sign with the legacy secret in a project not yet pulled (7f254d0)
- fix(gitignore): keep nuxt4:gitignore at 1.5.3 from main (c7dc8e7)
- fix(essentials): import VueDatePicker by name and render it in CI (#125) (08ca8d3)
- docs(changelog): drop the nuxt-auth-utils 0.5 pin entry this branch supersedes (2997579)
- fix(auth): describe the shared app secret without naming a platform (d368bfc)
- fix(install): require @nuxt/cli 4.0.3 and dedupe after installing (ceb1775)
- test(pull-safety): compare the restored binary-path file line-ending neutral (0d4e880)
- docs(remove): name the --force case that real plugin loading can reach (10ee117)
- test(migrations): repair and find new migrations in a custom drizzle out folder (ca1fceb)
- test(release-age): check that pnpm runs as resolveSpawn resolved it (306e202)
- fix(essentials): see an icon link written with a quoted rel key or an upper-case REL (a3046cd)
- fix(security): see through stacked casts when gating rateLimiter (f857fbb)
- fix(add): replace its own earlier block in REPORT.md instead of stacking another (c1d9eea)
- fix(remove): check what needs a feature whose plugin did not load, and take the project lock (be14491)
- fix(pull): keep listing a file no longer managed until it or its line is gone (1190f61)
- fix(pull): list a migration check that fails instead of stopping after the manifest is written (f7662b8)
- docs(auth): say only what nuxt-auth-utils does with a nuxt-session cookie name (b6740c1)
- test(essentials): name every auth template that would lose nuxt on remove (e541420)
- fix(bump-check): require a shared:install bump when collectDeps changes (e215f83)
- test(auth): drop the header replay of a logged-out session, update the changelog (a55a886)
- fix(auth): report a kept 0.5 session password guard in REPORT.md (a15cec1)
- fix(auth): move NUXT_SESSION_PASSWORD with export, CRLF, duplicates or a placeholder secret (e49c47c)
- fix(auth): list the NUXT_APP_SECRET step on every pull from before auth 1.11.0 (77a7a4d)
- fix(essentials): declare the Nuxt 4.6 floor so removing auth keeps nuxt (17184e6)
- fix(auth): check the real session cookie when session.name is nuxt-session (7db5702)
- fix(pull): block only on conflict markers battlestack's own merges wrote (2dd8292)
- docs(core): trim long JSDoc in the obsolete-file and shared-rel helpers (b9ae140)
- test(gitignore): keep .battlestack/base committed and pull artifacts ignored (082b4b8)
- fix(pull): block only on markers in files the last pull reported as conflicts (b225936)
- fix(pull): stage a binary file in the overwrite repair instead of merging it (ad5d0eb)
- fix(pull): roll back every tracker's record when the repair stages a file (67a4979)
- fix(pull): treat a CRLF checkout of an untouched file as pristine when retiring it (cf3ceed)
- fix(auth): fail closed when a revoked session survives clearUserSession (6195555)
- feat(auth): move to nuxt-auth-utils 0.6 and NUXT_APP_SECRET (ca00fb1)
- docs(upgrade-skill): delete finished steps from REPORT.md before expecting exit 0 (08fcf5b)
- fix(pull): merge a CRLF checkout line by line in the overwrite repair too (f74e92e)
- fix(pull): keep committed merge bases LF and check their bytes (58cb642)
- revert: commit .battlestack/base again so merges work on every clone (5368ea2)
- test(pull-safety): cover the merge outcome of the overwrite repair, drop a test that could not fail (1b1e332)
- fix(release-age): run pnpm through resolveSpawn and warn when the check is inconclusive (a522945)
- fix(security): gate a rateLimiter written with as or satisfies, and note one it cannot (8fe9005)
- fix(essentials): see an icon link with a bound or unquoted rel (83ba8e0)
- fix(add): say "with steps left" when no file needs a merge (558d391)
- fix(nuxt-config): warn instead of aborting on a non-literal runtimeConfig.public (44b4431)
- fix(auth): warn about a sessionHeader left on when auth is added too (1f76844)
- test(auth): drop the header replay of a revoked session (8d9445f)
- fix(pull): keep listing what an earlier pull left unfinished (ccb8ca8)
- fix(pull): never edit a migration that dropped avatar_key, and pass npm the flags (65d6bc9)
- fix(pull): treat an untouched CRLF checkout of an LF file as pristine (89cb5d0)
- fix(pull): keep a file that moves to an earlier-stage feature (4212864)
- fix(bump-check): see template changes of features that pass this.id (0a7901a)
- fix(pull): repair a migration that dropped users.avatar_key on a storage project (9d990c9)
- fix(pull): spot a lockfile that breaks the release-age policy pull just added (2dea264)
- feat(pull): keep .battlestack/base out of git (7d2a756)
- docs(ai-tool-config): teach the upgrade skill about migrations and the new pull behaviour (1d50180)
- test(pull): compare restored files in their line-ending-neutral form (673633e)
- fix(pull): match committed bytes as well as checked-out ones when reading git (cf5f991)
- fix(pull): keep a .bak of local edits a feature wrote over under --force (f0883b6)
- test(pull): pin filtered reads to the file's repository path in a subdirectory project (ea6bb83)
- fix(pull): make the overwrite repair and git base lookup safe in monorepos (e7b6381)
- feat(pull): warn when a migration drops users.avatar_key on a storage project (d6bdfc0)
- docs(changelog): owned files, retired github workflows and add's report (58c76ae)
- fix(core): keep writeGuarded's ownedSet parameter for existing callers (779eadc)
- fix(add): keep an earlier pull's report items when add leaves work (706d4aa)
- fix(github): leave a project's own workflow on a retired path alone (1f69dbc)
- fix(pull): leave owned files alone when a feature writes them through writeRecorded (fd5b8ed)
- fix(essentials): remove the template favicon links an earlier pull added once the project has its own (be512aa)
- fix(install): treat each 0.x minor as its own compatibility line when keeping a project's range (962333d)
- fix(database): give an edited users.ts a merge base on storage projects (2217f7c)
- fix(pull): keep a rename pending while a feature's plugin is not loaded (451f750)
- test(pull): keep pnpm's command echo from matching the stand-in's output (b684352)
- fix(pull): spot drizzle-kit's 'no schema changes' in either output stream (187ebe2)
- fix(pull): let a feature taking over a file see its old owner's queued hash (3fa0df2)
- fix(pull): keep a rename pending until every feature has re-rendered (e3c7a93)
- docs: edited files get the new project name merged in on pull (40ef3ca)
- fix(pull): treat drizzle-kit's 'no schema changes' and non-schema files as nothing to do (d125bdb)
- fix(security): gate a hardcoded rateLimiter through the config AST (040bd14)
- chore(preset-nuxt4): bump nuxt4:storage for the exported schema patch (d0197f4)
- fix(security): gate a hardcoded rateLimiter on pull (a39f6ba)
- fix(database): ship users.ts with avatarKey when storage is on (a282bcc)
- ci: keep rustfs on its tag, since no bot updates a service image digest (5ad8624)
- fix(pull): match pending schema files whatever the path separator; document the migration step (b5c28a4)
- docs(changelog): runtimeConfig errors and the kept sessionHeader warning (10063e5)
- fix(preset-nuxt4): route setRuntimePublicDefault through the runtimeConfig merge (e546152)
- fix(auth): warn about a kept sessionHeader instead of a dim pull note (36d5b4a)
- fix(auth): explain runtimeConfig merges that cannot apply, and a kept sessionHeader (67abd49)
- test(pull): reset the exit code around pulls that can end in 2 (f7bad4f)
- docs(changelog): describe the wider icon detection (0d40747)
- fix(preset-nuxt4): detect more of a project's own icon links before adding ours (373b36d)
- fix(pull): remove obsolete files only after every feature has updated (78e6f53)
- ci: harden the scaffold e2e step and require up-to-date branches (e3094b3)
- fix(pull): count a migration as generated only when its SQL file appears (97c4c69)
- chore(preset-nuxt4): bump nuxt4:essentials past main (73628f2)
- chore: ignore Claude Code worktrees (05a8566)
- test(pull): a moved file the new owner also changed lands with its new content (f8c1e1b)
- feat(cli): generate a migration when pull changes the schema (bd2ddb1)
- fix(pull): close review gaps in the upgrade safety net (1087217)
- docs: drop em-dashes and filler from shipped and generated text (19957fa)
- feat(pull): merge into edited files and never overwrite local work (f48ad0a)
- feat(mastra): read reasoning levels from the AI gateway, fall back to a table (9a764a9)
- fix(mastra): serve reasoning levels with the model config row (715b6a1)
- feat(mastra): pick a reasoning effort per chat model config (119f05d)
- docs: complete PRD (#121) (2d823a1)
- chore(deps): bump ora from 9.4.1 to 10.0.0 (#119) (23ad65b)
- chore(deps): bump vitest from 5.0.5 to 5.1.1 in the dev-tooling group (#117) (679ac1f)
- chore(deps): bump vite from 8.3.5 to 8.3.8 (#120) (57cc1a0)
- chore(gitignore): bump nuxt4:gitignore to 1.5.3 (4a897bb)
- fix(gitignore): ignore .claude/settings.local.json in generated projects (50eeb69)
- fix(cli): list plugin commands whose bare name is taken by their fqid (#122) (2671ffe)
- ci: run CI daily so upstream scaffold breakage surfaces on main first (9072380)
- fix(deps): pin nuxt-auth-utils to 0.5 and move the theme to @nuxt/kit 4.6.4 (f8d2457)
- chore: bump the features this dependency update changes (e2500c9)
- chore(deps): bump @nuxt/kit from 4.6.2 to 4.6.3 (a2b3f9e)
- chore(deps): bump @types/node (7aaf9ee)
- fix(docker): bump node in /packages/preset-nuxt4/templates/docker (7db60b4)
- fix(auth): set session.password to its default so the generated config type-checks (71c83d5)
- ci(bump-check): load vite on first use, so the Dependabot bump job runs without packages (0230d7f)
- chore(docker): bump shared:docker for the new node:24-alpine digest (2113813)
- fix(docker): bump node in /packages/preset-nuxt4/templates/docker (1debb45)
- chore(deps): bump vite from 8.3.4 to 8.3.5 (fb9052e)
- chore(ai-tool-config): tighten Claude Code rules on checks, public config and v-html (63821fa)
- ci: bump the features a Dependabot update changes, with a changelog line (fcc372f)
- chore(docker): bump shared:docker for the new node:24-alpine digest (7ea7a56)
- chore(deps): bump @nuxt/kit from 4.6.1 to 4.6.2 (082c99d)
- chore(deps): bump vitest from 5.0.4 to 5.0.5 in the dev-tooling group (94c55b2)
- fix(docker): bump node in /packages/preset-nuxt4/templates/docker (cb9cc43)
- fix(cli): re-render the project name on the first pull after a rename (098d89e)
- fix(preset-nuxt4): keep a project's own icon links on pull (d1026bf)
- fix(preset-nuxt4): refuse the sealed session in an x-nuxt-session-session header (8cae11d)
- fix(core): keep project values and comments when merging runtimeConfig (0a8aa77)
- ci: run the scaffold's e2e tests against a production server (f822839)
- fix(core): keep the recorded project name when the directory name differs (eecd442)
- ci: require the theme scaffold job, and apply the ruleset (67ce4e6)
- fix(core): say which skills were not installed, and why (aa9dec4)

[Full changelog](https://github.com/SevenLabnl/battlestack/compare/v1.4.0...v1.5.0)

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
