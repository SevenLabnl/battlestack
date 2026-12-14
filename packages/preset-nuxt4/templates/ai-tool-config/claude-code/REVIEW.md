# Reviewing changes to this project

What a review of a pull request here should look for. Claude Code's `/code-review` follows this file from the default branch. The rules in `.claude/rules/` say how code here is written; this file says what to flag when it is not, and what lint, the type-check and the tests cannot catch.

Edit it for your project. `battlestack pull` merges upstream changes into your version instead of overwriting it.

## Report first

### Access and input

- A server route that reads or changes data without `requireUserSession` or `requireRole`, or that checks the role but not that the record belongs to the user.
- A request body, query or route parameter used without Zod validation. `readValidatedBody(event, schema.parse)` and `getValidatedQuery` answer 400; a bare `schema.parse(await readBody(event))` answers 500.
- User content rendered with `v-html`.
- A new way to sign in that creates a session without `createDbSession`. Its `auth:session-create` hook is where other features refuse a session, such as `nuxt4:oidc` keeping SSO-linked accounts SSO-only, so a session set any other way skips those checks.
- A secret under `runtimeConfig.public`, in `nuxt.config.ts`, in a committed file, or in a log line.

### Configuration that is silently dead

- `process.env` read in `app/` or `server/` instead of `useRuntimeConfig()` (allowed only in `server/mastra/**` and standalone scripts).
- `process.env.NODE_ENV` anywhere Nuxt builds. It is fixed at build time; use `import.meta.dev`.
- A new `NUXT_*` variable without a matching `runtimeConfig` key, or whose name does not map to the key path. Nuxt ignores it without a warning.

### Database

- A schema change without its generated migration in the same pull request.
- A migration that drops or rewrites existing data (`DROP COLUMN`, `DROP TABLE`, a type change, a `NOT NULL` without a default) without a plan for the rows already there.
- An edit to a migration that may already have run anywhere. Add a new one instead.
- A delete or update without a `where`, or a query built by string concatenation.

### Running on more than one server

The app may run as several replicas behind one load balancer. Flag:

- state kept in memory that other requests rely on (caches, counters, rate limits, job queues) instead of the database or the shared cache
- a server plugin or boot task that changes data without `runBootTask` and a key in `ADVISORY_LOCK` (`server/utils/advisory-locks.ts`), so two replicas starting together both run it
- a new advisory lock key that is not in `ADVISORY_LOCK`, or that reuses a value already there

### Changes made by `battlestack pull`, `add` and `remove`

A pull request that changes `.battlestack/manifest.json` was at least partly written by the battlestack CLI. The manifest records which feature versions wrote which files, `.battlestack/base/` keeps the version of each file battlestack last wrote, and `pull` merges new template versions into the project's edits. Review the merge, not the template: a file that only took the new upstream version is battlestack's code, and a problem in it belongs in an issue on battlestack. Flag:

- Conflict markers (`<<<<<<<`, `|||||||`, `>>>>>>>`) left in any file. `git diff --check` finds them.
- A merged file that lost a change: the project's own edit, or the upstream fix the pull brought. Compare it with its base in `.battlestack/base/` and with the template version.
- Code that imports from, or a commit that adds, files under `.battlestack/pull/`. That folder holds the report and staged copies, and it is gitignored because they may hold secrets.
- A staged `.battlestack/pull/<path>.new` copied over a file the project had edited, which drops the project's code. For a schema file that means dropped columns, so check the migration for unexpected drops.
- A file the project had deleted on purpose that `pull` restored. The fix is `battlestack remove <feature>`, not deleting it again.
- A feature that changed a schema without the migration from `battlestack db:generate`.
- New environment variables in `.env.example` that the pull request does not say how to set in each deployed environment. `pull` cannot reach deployed secrets, and its report lists such steps, but the report is not committed: the description should carry them.
- `.battlestack/manifest.json` or `.battlestack/base/` edited by hand: a feature version raised without its files, a hash changed so `doctor` stops reporting drift, or base files deleted. The next pull merges against them.
- `battlestack pull --force` or `--overwrite` without a word about it. Both write upstream's version over the project's edits, so look for customizations that disappeared.

## Also report

- **Tests that cannot fail.** A new assertion should go red when the behaviour it covers is removed. A bug fix needs a test that fails without the fix.
- **Tests that leave traces.** An end-to-end test that changes settings, prompts or users puts them back, so a run against a shared environment leaves no mess.
- **Translations.** With more than one locale, user-facing text uses translation keys and every locale has the new keys.
- **Suppressed checks.** `@ts-ignore`, `as any`, `eslint-disable` or a skipped test added to get green. The same goes for a new `minimumReleaseAgeExclude` entry in `pnpm-workspace.yaml`: it lets a release younger than the hold in, so the pull request should say why that release cannot wait.
- **Comments.** Few and short, and only where the code cannot show why. Flag comments that restate the code or will turn false on the next change.

## Do not report

- Formatting and lint style. ESLint enforces it.
- Type errors and failing tests that CI already reports, unless the cause is not obvious from its output.
- Changes to files `battlestack` generated, as such. They belong to the project once committed; `battlestack pull` merges around local edits.
- Code that `pull` took unchanged from the template. Report a problem there to battlestack instead.
- The new hash-named files under `.battlestack/base/`, the refreshed `.claude/skills/`, the regenerated parts of `CLAUDE.md`, `AGENTS.md` and `README.md`, and the lockfile after a dependency change. They are generated; read them only when something above points there.
