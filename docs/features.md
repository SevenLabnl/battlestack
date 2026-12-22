# Features

A feature is the unit battlestack actually builds with. It is versioned, and it
contributes some combination of files, dependencies, environment variables,
documentation sections and its own CLI subcommands. Templates are curated lists
of features, and `battlestack add` picks from the same catalog.

Feature ids are namespaced. `nuxt4:*` features are specific to the Nuxt
framework; `shared:*` features are not tied to it.

To see the catalog as your installed version has it:

```bash
battlestack features
```

## Adding and removing

Run these inside a project:

```bash
battlestack add nuxt4:oauth
battlestack remove nuxt4:redis
```

`add` runs the feature the same way the scaffold would: it writes its files,
adds its dependencies, extends `.env`, and its commands appear in
`battlestack --help` from then on. 
Some features need others. Single sign-on (`nuxt4:oidc`) signs people in to an
account that `nuxt4:auth` manages, and `nuxt4:auth` stores users and sessions in
`nuxt4:database`. That makes none of them usable alone, even in a project that
only needs single sign-on. `add` refuses a feature when something it needs is
missing, says why it needs it, and prints the commands to run instead. When the
project's template does not offer the missing feature, it names the templates that
do. `battlestack features` lists what each feature needs, and `remove` warns when
an installed feature needs the one you remove.

`remove` deletes the files the feature wrote that you have not edited and
leaves the edited ones. A file another feature also ships, such as the profile
page that `nuxt4:storage` writes over `nuxt4:dashboard-shell`'s, goes back to
that feature's version. If you edited it, your edits are merged into that
version, or it is staged in `.battlestack/pull/` when no merge base is known.

A feature is only addable if the project's framework supports it. Adding
something meaningless for your template is refused rather than half-applied.

## Auth

Session auth, and the pieces that build on it.

| Feature | What it gives you |
| --- | --- |
| `nuxt4:auth` | Session-based authentication with argon2id password hashing. The foundation the rest of this table requires. |
| `nuxt4:auth-verification` | Email verification on signup. |
| `nuxt4:auth-recovery` | Forgot-password and reset flows, with one-time hashed tokens. |
| `nuxt4:auth-2fa` | Authenticator-app two-factor over TOTP. Secrets are encrypted at rest. |
| `nuxt4:auth-passkeys` | Passwordless login and registration via platform passkeys (WebAuthn). |
| `nuxt4:oauth` | Social sign-in through GitHub and Google. Off by default, because it needs OAuth apps registered first. |
| `nuxt4:oidc` | Single sign-on through an OpenID Connect provider such as Authentik, with roles from provider groups and logout in both directions. Off by default, because it needs a provider set up first. |
| `nuxt4:user-admin` | Admin-only `/dashboard/users` for listing, creating, editing and deleting users. |

`nuxt4:auth` also contributes `battlestack login` (alias `uli`), which opens a
browser signed in as the seeded admin. It is dev-only and refuses to run against
a production host.

### User creation and validation

With `nuxt4:user-admin`, create and edit forms explain the email format and
password rules, show inline errors while typing, and prevent invalid submissions.
Help and validation messages are available in Dutch and English. Validation uses
the selected locale whenever a field is checked or the form is submitted.
Email syntax validation does not check whether a mailbox exists.

Signup and user-admin share the auth-owned
`shared/utils/password-policy.ts`: at least 12 characters, an ASCII lowercase
letter, an ASCII uppercase letter, a digit, a symbol, and no normalized
common-password substring. The validator reports the first unmet rule. These
are the existing API rules, not a new password policy. Passwords are not trimmed.
An empty edit-form password leaves the stored password unchanged; a nonempty
replacement is validated. An explicitly empty password sent directly to the API
is still invalid.

Browser validation is feedback, not authorization: the API continues validating
direct requests, permissions, and duplicate addresses. The name field mirrors the
API's 80-character limit. A password the API rejects is shown in the selected
language, using the rule code the API returns as `data.passwordPolicy`. Other
admin API failures display the response explanation instead of the generic
ofetch error. Public signup
retains its neutral response and does not disclose whether an account exists.
Login, bootstrap seeding, and password reset keep their existing contracts.

Generated projects include database-independent regression tests:

```bash
pnpm test --project unit test/unit/password-policy.test.ts
pnpm test --project nuxt
```

The Nuxt tests mount the actual forms, including validation and API error feedback;
they do not require a running dev server. See
[Keeping a project current](keeping-projects-current.md#moving-template-files)
for upgrading projects with customized or explicitly owned files.

## Data

| Feature | What it gives you |
| --- | --- |
| `nuxt4:database` | PostgreSQL with Drizzle ORM, running in Docker, plus the `db:*` command family. |
| `nuxt4:storage` | File uploads and presigned downloads. RustFS locally, an S3-compatible provider in production. |
| `nuxt4:redis` | Runs the rate limiter on Redis: compose service, client, policies, and a circuit breaker that fails over to Postgres automatically. |
| `nuxt4:audit-log` | Append-only trail of login, signup, role change and passkey events. |

`nuxt4:redis` is offered but off by default, and the reason is worth stating
plainly: Postgres alone is already correct across replicas for rate limiting.
Redis buys headroom under concentrated floods. It is not a correctness fix, so
you do not need it to be safe.

## AI

| Feature | What it gives you |
| --- | --- |
| `nuxt4:mastra` | The Mastra AI runtime: agents, tools, and the server wiring around them. |
| `nuxt4:chat` | Streaming chat UI at `/chat`, backed by Mastra's `default` agent, exposed through a `useChatAgent()` composable. |
| `nuxt4:rag` | Retrieval over pgvector: ingest, chunk, embed and query documents through Mastra. |
| `nuxt4:prompts` | Admin-editable agent prompts. Defaults are `server/prompts/<key>.md` files, and `pnpm prompts:export` writes prompts tuned in the admin back to them. |

Everything here talks to one OpenAI-compatible AI gateway rather than to model
providers directly. See [Configuration](configuration.md#ai-gateway).

**A note on the chat transport.** Chat ships two transports and the default is
`ws-nitro`, a Nitro WebSocket handler at `/_ws`. The alternative, `http`
(chunked streaming), is shipped but **not production-ready today**, because edge
platforms buffer it. It is manual opt-in only and never selected for you. The
transport is fixed at scaffold time and recorded in the manifest; changing it
means re-running `battlestack pull` with a new value.

To change the agent itself, edit `server/mastra/agents/default.ts`. That is where
the system prompt, model and tools live.

## App surface

| Feature | What it gives you |
| --- | --- |
| `nuxt4:nuxt-ui` | Nuxt UI v4 on Tailwind v4. |
| `nuxt4:landing-shell` | Public landing page, layouts, and the frontend app shell. |
| `nuxt4:dashboard-shell` | The authenticated application shell at `/dashboard/*`. |
| `nuxt4:i18n` | Internationalisation, with English and Dutch. |
| `nuxt4:pinia` | Pinia with persisted state. |
| `nuxt4:pwa` | Installable, offline-capable app via `@vite-pwa/nuxt`. |

## Ops and quality

| Feature | What it gives you |
| --- | --- |
| `nuxt4:health` | A real `/api/health`: database ping plus required-config checks, bounded by a timeout. |
| `nuxt4:build-info` | Version and commit sha in the footer and on `/api/health`, from the image's build args. |
| `nuxt4:vitest` | Vitest configuration and scripts. |
| `shared:playwright` | Playwright MCP for AI browser testing, plus test utilities. |
| `shared:ci` | Pre-push lint, typecheck and unit tests, via lefthook. |
| `shared:github` | GitHub Actions workflows. |
| `shared:docker` | Production Dockerfile plus the `prod:*` command family. |
| `shared:security` | Security headers, via nuxt-security. |
| `shared:package-policy` | Supply-chain release-age policy for dependencies: new releases are held back 3 days. |
| `shared:ai-tool-config` | Generated AI coding-tool config: `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `.claude/rules/`. |

`shared:package-policy` deserves a word. A dependency published minutes ago is
the one most likely to be compromised, so the policy holds new releases back
for 3 days. It is written into `pnpm-workspace.yaml`, `.npmrc` or `bunfig.toml`
for whichever package manager the project uses, since npm does not hold releases
back by default.

## Plumbing

These are always present and you rarely think about them. They are listed so the
catalog is complete and so `battlestack doctor` output makes sense.

| Feature | What it does |
| --- | --- |
| `nuxt4:scaffold` | Creates the Nuxt project itself. |
| `nuxt4:naming` | Sets `package.json#name`. |
| `nuxt4:gitignore` | Enforces ignore patterns for git, Nuxt and ESLint. |
| `nuxt4:essentials` | Nuxt essentials: ESLint, fonts, image, iconify, datepicker, nodemailer. |
| `nuxt4:docs` | Generates `README.md`, `AGENTS.md`, `CLAUDE.md` and `docs/battlestack/` from the enabled features. |
| `nuxt4:finalize` | Writes the project manifest. |
| `shared:formatting` | Formatting config and `.dockerignore`. |
| `shared:env` | Writes `.env` and `.env.example` from the enabled features. |
| `shared:install` | Assembles `package.json` and runs the dependency install. |

## Feature versions, and why they matter to you

Every feature carries a semver version, and it is unrelated to the CLI's release
number. Your project's manifest records which feature versions produced which
files.

That record is what makes `battlestack pull` possible. When a feature's version
has moved on since your project was created, `pull` knows there is an update to
apply; when it has not, the feature is reported up to date and skipped. It is
the difference between a starter kit and a maintained one.

See [Keeping a project current](keeping-projects-current.md).
