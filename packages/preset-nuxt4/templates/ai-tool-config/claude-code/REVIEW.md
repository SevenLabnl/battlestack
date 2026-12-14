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

### Upgrades with `battlestack pull`

- Conflict markers (`<<<<<<<`, `>>>>>>>`) left in any file.
- Code that imports from, or a commit that adds, files under `.battlestack/pull/`.
- A staged `.battlestack/pull/<path>.new` copied over a schema file, which drops the project's own columns. Check the migration for unexpected drops.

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
