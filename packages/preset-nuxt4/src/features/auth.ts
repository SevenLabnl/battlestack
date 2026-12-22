import path from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { createHmac } from 'node:crypto'
import { migrateExample } from './env.js'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig } from '../utils/nuxt-config.js'
import {
    allocatePort,
    classifyFileState,
    resolveAppPort,
    writeFileEnsured,
    exists,
    hashFile,
    recordFile,
    openBrowser,
    CLIError,
    ErrorCode,
    isFeatureEnabled,
    PULLING_STATE_KEY,
    readManifest,
    STAGE,
} from '@battlestack/core'
import { readDotEnv } from '@battlestack/core/utils/dotenv.js'
import { ui } from '@battlestack/tui'
import type { EnvVar, Feature, InstalledFeatureRecord, ProjectCommand, RunContext } from '@battlestack/core'

function titleCase(slug: string): string {
    return slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((s) => s[0]!.toUpperCase() + s.slice(1))
        .join(' ')
}

/** Session auth on `nuxt-auth-utils`. The sealed cookie carries an opaque sessionId. */
export const authFeature: Feature = {
    id: 'nuxt4:auth',
    version: '1.14.0',
    label: 'Session-based auth (argon2id)',
    frameworks: ['nuxt4'],
    stage: STAGE.AUTH,
    requires: ['nuxt4:database'],

    collectModules() {
        return ['nuxt-auth-utils']
    },

    collectDeps() {
        return {
            prod: ['zod@^4', '@node-rs/argon2', 'nodemailer', 'nuxt-auth-utils@^0.6.0'],
            dev: ['@types/nodemailer'],
        }
    },

    collectDocs() {
        return [
            {
                heading: 'Auth',
                body: [
                    'Session-based auth via `nuxt-auth-utils`. Argon2id password hashing via `@node-rs/argon2` (no Bun runtime required).',
                    '',
                    '- Login page: `/login`',
                    '- API: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`',
                    '- Composable: `useAuth()` (`login`, `logout`, `loggedIn`, `user`)',
                    '- Global middleware redirects unauthenticated visitors to `/login`',
                    '',
                    '**Sessions are DB-backed.** The cookie is just a sealed pointer to a `sessions` row (id, userId, expiresAt, lastSeenAt, userAgent, ip). `server/middleware/02.session-revocation.ts` checks the row on every request that carries a session cookie and clears the session when the row is gone or expired; the Nitro plugin at `server/plugins/session.ts` refreshes the user and `lastSeenAt` on the client\'s session fetch. Revoke any session by `DELETE FROM sessions WHERE id = ...`; the cookie becomes immediately invalid.',
                    '',
                    'Other login flows (passkey, oauth, 2fa challenge) all call `createDbSession(userId, event)` from `server/utils/auth.ts` and pass the returned id as `secure.sessionId` to `setUserSession`. Skipping that step results in a cookie-only session that `02.session-revocation.ts` clears on the next request.',
                    '',
                    '### Dev login shortcut',
                    '',
                    '- `battlestack login` opens a magic link for the seed admin in the OS browser (uses `SEED_ADMIN_EMAIL` from `.env`) and prints it to the terminal. Works under WSL/WSL2 via `wslview` or PowerShell interop.',
                    '- `battlestack login --no-browser` prints the link only (for SSH sessions without a browser).',
                    '- `battlestack login other@example.com` does the same for any user that already exists in the DB.',
                    '- `battlestack uli` is a short alias (Drush muscle memory).',
                    '',
                    'Mechanism: CLI builds an HMAC-signed token with `NUXT_APP_SECRET`, the secret session cookies are sealed from, and opens `/auth/magic-login?token=…&sig=…` on the running dev server. The Nuxt page (`app/pages/auth/magic-login.vue`) POSTs the token to `/api/auth/magic-login`, which verifies the HMAC, calls `createDbSession`, and sets the session cookie; the page then client-side navigates to `/dashboard`. The endpoint stacks two guards (`NODE_ENV !== \'production\'` AND the request `host` header must resolve to a local hostname: `localhost`, `127.0.0.1`, `::1`, `0.0.0.0`, `*.local`, or `*.battlestack.test`), so even a dev-tagged server tunnelled through ngrok or exposed publicly returns 404. Tokens expire after 60 seconds.',
                    '',
                    '### Client address behind a proxy',
                    '',
                    '`getClientIP(event)` (`server/utils/request-ip.ts`) is the client address for rate limits, the `sessions.ip` column and the audit log. By default it is the socket peer and every forwarded header is ignored, so a client cannot pick its own address. Behind a reverse proxy, load balancer or ingress, list the proxy addresses in `NUXT_TRUSTED_PROXY_ADDRESSES` (IP addresses or CIDR ranges, comma-separated). The header in `NUXT_CLIENT_IP_HEADER` (default `x-forwarded-for`) is then read right to left and the first entry that is not a trusted proxy is the client.',
                    '',
                    '- Kubernetes ingress or a load balancer on a private network: set `NUXT_TRUSTED_PROXY_ADDRESSES` to the pod or subnet range, e.g. `10.0.0.0/8`.',
                    '- Cloudflare in front of that: either add the Cloudflare ranges to the list as well, or set `NUXT_CLIENT_IP_HEADER=cf-connecting-ip` when nothing can reach the app except through Cloudflare.',
                    '',
                    'Without this setting every client behind the proxy shares the proxy address, so they all share one login rate-limit bucket. A production server logs one warning when it sees a forwarded header while the list is empty. An invalid entry fails every request with an error naming the variable.',
                    '',
                    '### Self-service registration',
                    '',
                    'Registration is **off by default**. Both `/signup` and `POST /api/auth/signup` return 404 until you flip `NUXT_PUBLIC_ALLOW_REGISTRATION=true` (or set `runtimeConfig.public.allowRegistration: true` in `nuxt.config.ts`). The login page hides the "Create account" link automatically when signup is closed.',
                    '',
                    'The flag alone does not open signup. A new account must prove it owns its e-mail address before it can sign in, so signup also needs `nuxt4:auth-verification` installed with `NUXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION=true`. Without that, anyone could register an address they do not own and receive whatever the app attaches to it (invitations, role or group mappings, accounts linked by e-mail). To accept unverified addresses anyway, set `NUXT_PUBLIC_ALLOW_UNVERIFIED_REGISTRATION=true` as well. `isRegistrationOpen()` in `shared/utils/registration.ts` is the single check the API, the signup page and the login link use; the server logs a warning at boot when the flag is on but signup stays closed.',
                    '',
                    'Until you flip it, the only path to a working account is `battlestack db:seed` (admin from `SEED_ADMIN_*`) or an admin manually creating users via `/dashboard/users`.',
                    '',
                    '### Password creation policy',
                    '',
                    '`shared/utils/password-policy.ts` is the browser-safe source of truth for signup and user-admin password creation/change. It checks the minimum length, lowercase/uppercase letters, a digit, a symbol and normalized common-password substrings, in that order. Forms build their field rule with `passwordPolicySchema` (`app/utils/password-validation.ts`) and translate stable rule codes; API handlers keep authoritative validation and their existing status messages, and add the failed rule as `data.passwordPolicy` so forms can show it translated.',
                    '',
                    'Login and seeding do not apply creation rules to existing credentials. Password reset retains its separate length/confirmation contract. Do not tighten those paths by putting policy checks inside the password hashing helper.',
                    '',
                    'The emitted `test/unit/password-policy.test.ts` runs without a database. Signup form tests live in `test/nuxt/` and exercise validation before any request.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    collectEnv(ctx): EnvVar[] {
        return [
            {
                key: APP_SECRET_KEY,
                generate: { bytes: 32, encoding: 'hex' },
                group: 'Session',
                description: APP_SECRET_DESCRIPTION,
                secret: true,
            },
            {
                key: 'NUXT_ALLOWED_ORIGINS',
                example: 'https://app.example.com,https://admin.example.com',
                group: 'Security',
                description:
                    'Comma-separated origin allowlist for mutating requests (server/middleware/01.origin-check.ts). Empty in dev = allow all.',
            },
            {
                key: 'NUXT_TRUSTED_PROXY_ADDRESSES',
                value: '',
                example: '10.0.0.0/8,fd00::/8',
                group: 'Security',
                description:
                    'Comma-separated IP addresses and CIDR ranges of the reverse proxies or load balancers in front of the app. Only a request whose socket peer is listed here may set the client address through `NUXT_CLIENT_IP_HEADER`. Empty (default) = the socket address is the client address.',
            },
            {
                key: 'NUXT_CLIENT_IP_HEADER',
                value: 'x-forwarded-for',
                example: 'x-forwarded-for',
                group: 'Security',
                description:
                    'Header that carries the client address from a trusted proxy. The right-most entry that is not a trusted proxy is used. Set `cf-connecting-ip` when Cloudflare is the only way in.',
            },
            {
                key: 'NUXT_RATE_LIMIT_DISABLED',
                value: 'true',
                example: 'false',
                group: 'Security',
                description:
                    'Dev-only opt-out for the (Postgres-backed, cross-replica) rate limiter so `battlestack test` / e2e runs don\'t exhaust the 10-attempt LOGIN bucket on the first run. **Never set on a production deployment**: it removes brute-force protection.',
            },
            {
                key: 'NUXT_PUBLIC_ALLOW_UNVERIFIED_REGISTRATION',
                value: 'false',
                group: 'Auth',
                description:
                    'Opens self-service signup (`NUXT_PUBLIC_ALLOW_REGISTRATION=true`) without enforced e-mail verification. false (default) keeps signup closed until `nuxt4:auth-verification` is installed with `NUXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION=true`.',
            },
            {
                key: 'NUXT_SMTP_HOST',
                value: 'localhost',
                example: 'smtp.mandrillapp.com',
                group: 'Email',
                description:
                    'SMTP host. Defaults to the per-project Mailpit container (started by `battlestack up`). Switch to Mandrill or another SMTP provider in production.',
            },
            {
                key: 'NUXT_SMTP_PORT',
                value: String(allocatePort(ctx.projectName, 'smtp')),
                example: '587',
                group: 'Email',
                description: 'Per-project host port for the project\'s Mailpit container.',
            },
            {
                key: 'SMTP_PORT',
                value: String(allocatePort(ctx.projectName, 'smtp')),
                example: '1025',
                group: 'Email',
                description: 'Dev-only: compose-side mirror of NUXT_SMTP_PORT, keeping docker-compose.yml and the Nuxt runtime in sync. Irrelevant in prod (real SMTP provider).',
            },
            {
                key: 'MAIL_UI_PORT',
                value: String(allocatePort(ctx.projectName, 'mail-ui')),
                example: '8025',
                group: 'Email',
                description: 'Dev-only: host port for the project\'s Mailpit web UI. Visit http://localhost:$MAIL_UI_PORT. Irrelevant in prod.',
            },
            {
                key: 'NUXT_SMTP_USERNAME',
                value: '',
                example: 'replace-me',
                group: 'Email',
                description: 'Empty for mailpit. Set when targeting a real SMTP provider.',
            },
            {
                key: 'NUXT_SMTP_PASSWORD',
                value: '',
                example: 'replace-me',
                group: 'Email',
                secret: true,
            },
            {
                key: 'NUXT_SMTP_FROM',
                value: `${titleCase(ctx.projectName)} <no-reply@${ctx.projectName}.com>`,
                example: 'Acme <no-reply@acme.com>',
                group: 'Email',
                description: 'RFC 5322 from-address. Display name + email. Override to a verified sender before production.',
            },
            {
                key: 'NUXT_PUBLIC_APP_URL',
                value: `http://localhost:${allocatePort(ctx.projectName, 'app')}`,
                example: 'http://localhost:3000',
                group: 'App',
                description: 'Base URL emitted in password-reset / verification email links. Override for prod / gateway hostname.',
            },
        ]
    },

    async execute(ctx) {
        await emitTemplate(ctx, 'nuxt4:auth', import.meta.url, 'auth')
        await postPatches(ctx.projectDir)
        await emitRecoveryHookStub(ctx)
        await emitAuditStub(ctx)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, 'nuxt4:auth', import.meta.url, 'auth', prev)
        result.notes.push(...(await retainedPasswordPolicyNotes(ctx.projectDir)))
        const guardActions = await retainedSessionPasswordGuardActions(ctx.projectDir, prev)
        if (guardActions.length > 0) result.actions = [...(result.actions ?? []), ...guardActions]
        await postPatches(ctx.projectDir)
        const migrated = await migrateExample(ctx, () => migrateToAppSecret(ctx.projectDir))
        // Deployed environments need the new secret even when the local files were moved already.
        if (migrated || (prev && versionBelow(prev.version, '1.11.0'))) {
            result.actions = [...(result.actions ?? []), APP_SECRET_ACTION]
        }
        if (prev && versionBelow(prev.version, '1.14.0')) {
            result.actions = [...(result.actions ?? []), TRUSTED_PROXY_ACTION, REGISTRATION_VERIFICATION_ACTION]
        }
        await emitRecoveryHookStub(ctx)
        await emitAuditStub(ctx)
        return result
    },

    projectCommands(): Record<string, ProjectCommand> {
        // Same command instance under both names.
        const login: ProjectCommand = {
            label: 'Open browser logged in as the seed admin (dev only)',
            description: 'Pass `<email>` as a positional to log in as a different user, e.g. `battlestack login other@example.com`.',
            run: runLogin,
        }
        return { login, uli: login }
    },
}

const OLD_PASSWORD_POLICY = 'server/utils/password-policy.ts'
const OLD_PASSWORD_POLICY_TEST = 'server/utils/password-policy.test.ts'

/** The policy moved to `shared/utils/`; an owned or modified old copy stays behind and breaks the project silently. */
async function retainedPasswordPolicyNotes(projectDir: string): Promise<string[]> {
    const notes: string[] = []
    if (await exists(path.join(projectDir, OLD_PASSWORD_POLICY))) {
        notes.push(
            `${OLD_PASSWORD_POLICY} still exists next to shared/utils/password-policy.ts: Nuxt auto-imports both, so checkPasswordPolicy/PASSWORD_MIN_LENGTH resolve to either copy. Port any customisation to shared/utils/password-policy.ts and delete the old file.`,
        )
    }
    if (await exists(path.join(projectDir, OLD_PASSWORD_POLICY_TEST))) {
        notes.push(
            `${OLD_PASSWORD_POLICY_TEST} still exists but the policy moved to shared/utils/; move its cases to test/unit/password-policy.test.ts and delete it.`,
        )
    }
    return notes
}

/** A manifest written on Windows records template paths with backslashes. */
function posixRel(rel: string): string {
    return rel.replaceAll('\\', '/')
}

const OLD_GUARD_PLUGIN = 'server/plugins/00-session-password-guard.ts'
const OLD_GUARD_UTIL = 'server/utils/session-password.ts'

/** The 0.5 boot guard reads `session.password`, which 0.6 drops, so a kept copy fails every production boot. */
async function retainedSessionPasswordGuardActions(
    projectDir: string,
    prev: InstalledFeatureRecord | null,
): Promise<string[]> {
    const kept: string[] = []
    for (const rel of [OLD_GUARD_PLUGIN, OLD_GUARD_UTIL]) {
        const abs = path.join(projectDir, rel)
        if (!(await exists(abs))) continue
        // A pristine tracked copy is queued for deletion at the end of the pull.
        const key = Object.keys(prev?.files ?? {}).find((k) => posixRel(k) === rel)
        const owned = (prev?.ownedByUser ?? []).some((k) => posixRel(k) === rel)
        const removedLater = key !== undefined && !owned
            && (await classifyFileState(abs, prev!.files[key]!, false)) === 'pristine'
        if (!removedLater) kept.push(rel)
    }
    if (kept.length === 0) return []
    const crash = kept.includes(OLD_GUARD_PLUGIN)
        ? ` The plugin checks \`session.password\`, which nuxt-auth-utils 0.6 no longer sets, so a production build fails to boot.`
        : ''
    return [
        `Delete ${kept.map((rel) => `\`${rel}\``).join(' and ')}, kept from the nuxt-auth-utils 0.5 setup.${crash} `
        + '`server/plugins/00-app-secret-guard.ts` checks `NUXT_APP_SECRET` instead.',
    ]
}

const APP_SECRET_KEY = 'NUXT_APP_SECRET'
const LEGACY_SECRET_KEY = 'NUXT_SESSION_PASSWORD'
const APP_SECRET_DESCRIPTION = 'Nuxt\'s app secret. nuxt-auth-utils seals session cookies with a key derived from it. Must be ≥ 32 chars.'
const LEGACY_SECRET_DESCRIPTION = '# Used by nuxt-auth-utils to seal session cookies. Must be ≥ 32 chars.'

export const APP_SECRET_ACTION = 'nuxt-auth-utils 0.6 seals sessions with a key derived from `NUXT_APP_SECRET` and ignores '
    + '`NUXT_SESSION_PASSWORD`. Before deploying, set `NUXT_APP_SECRET` (at least 32 characters; the old '
    + '`NUXT_SESSION_PASSWORD` value works) in every deployed environment and CI secret, and remove '
    + '`NUXT_SESSION_PASSWORD`. Production refuses to boot without it. Every user is logged out once.'

export const TRUSTED_PROXY_ACTION = 'The client address no longer comes from `cf-connecting-ip` or `x-forwarded-for` unless the '
    + 'request arrives from a trusted proxy. Before deploying behind a reverse proxy, load balancer, ingress or Cloudflare, set '
    + '`NUXT_TRUSTED_PROXY_ADDRESSES` (IP addresses or CIDR ranges of the proxies) in every deployed environment, and '
    + '`NUXT_CLIENT_IP_HEADER=cf-connecting-ip` if you relied on Cloudflare\'s header. Without it all clients share one '
    + 'login rate-limit bucket.'

export const REGISTRATION_VERIFICATION_ACTION = 'Self-service signup now stays closed unless e-mail verification is enforced. '
    + 'If a deployed environment sets `NUXT_PUBLIC_ALLOW_REGISTRATION=true`, either install `nuxt4:auth-verification` and set '
    + '`NUXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION=true`, or set `NUXT_PUBLIC_ALLOW_UNVERIFIED_REGISTRATION=true` to keep accepting '
    + 'unverified addresses. Otherwise `/signup` returns 404 after the deploy.'

export function versionBelow(version: string, floor: string): boolean {
    const parts = (v: string) => v.split('-')[0]!.split('.').map(Number)
    const [a, b] = [parts(version), parts(floor)]
    for (let i = 0; i < 3; i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0)
    }
    return false
}

/** First `nuxt4:auth` and `nuxt4:audit-log` versions that can write an audit row inside a transaction. */
export const AUDIT_IN_TX_SINCE = { 'nuxt4:auth': '1.14.0', 'nuxt4:audit-log': '1.0.4' } as const

/**
 * `battlestack add` does not update installed features, so a template that needs a newer one would import
 * something that is not there. Throws when an installed feature in `floors` is older than its floor.
 * `battlestack pull` updates them in the same run, so it is let through.
 */
export async function assertInstalledAtLeast(ctx: RunContext, dependent: string, floors: Record<string, string>): Promise<void> {
    if (ctx.state[PULLING_STATE_KEY] === true) return
    const manifest = await readManifest(ctx.projectDir, ctx.registries)
    if (!manifest) return
    for (const [id, floor] of Object.entries(floors)) {
        const fqid = ctx.registries.features.get(id).fqid
        const installed = manifest.features.find((f) => f.id === fqid)
        if (installed && versionBelow(installed.version, floor)) {
            throw new CLIError(
                ErrorCode.UNSUPPORTED_FEATURE,
                `${dependent} needs ${id} ${floor} or later (this project has ${installed.version}). Run \`battlestack pull\` first, then add it again.`,
            )
        }
    }
}

/** Moves a nuxt-auth-utils 0.5 project to `NUXT_APP_SECRET`; true when it found anything to move. */
export async function migrateToAppSecret(projectDir: string): Promise<boolean> {
    let migrated = false
    for (const file of ['.env', '.env.example']) {
        const p = path.join(projectDir, file)
        const raw = await readFile(p, 'utf8').catch(() => null)
        if (raw === null) continue
        const next = renameEnvKey(raw)
        if (next !== raw) {
            await writeFile(p, next, 'utf8')
            migrated = true
        }
    }
    await patchNuxtConfig(projectDir, (c) => c.mutate((config) => {
        const session = config.runtimeConfig?.session
        if (session?.$type !== 'object') return
        for (const key of ['password', 'sessionHeader']) {
            if (key in session) {
                delete session[key]
                migrated = true
            }
        }
        // 0.6 renames this name to nuxt-auth-session anyway and warns on every boot.
        if (session.name === 'nuxt-session') {
            delete session.name
            migrated = true
        }
        if (Object.keys(session).length === 0) delete config.runtimeConfig.session
    }))
    return migrated
}

/** Groups: prefix (`export `), key, `=`, value, line-ending `\r`. */
const ENV_LINE = /^(\s*(?:export\s+)?)([A-Za-z_]\w*)(\s*=\s*)(.*?)(\r?)$/
const PLACEHOLDER_VALUES = new Set(['', 'change-me', 'changeme', 'replace-me', 'replaceme'])

function isPlaceholder(value: string): boolean {
    return PLACEHOLDER_VALUES.has(value.trim().replace(/^(['"])(.*)\1$/, '$2').trim().toLowerCase())
}

/**
 * Renames the legacy key in place, or drops it when the new key is already set. A placeholder new key
 * takes the legacy value instead, so the secret that sealed existing sessions is never lost.
 */
export function renameEnvKey(raw: string): string {
    const lines = raw.split('\n')
    const parsed = lines.map((l) => ENV_LINE.exec(l))
    const legacy = parsed.flatMap((m, i) => m?.[2] === LEGACY_SECRET_KEY ? [i] : [])
    if (legacy.length === 0) return raw
    // dotenv lets the last occurrence win.
    const value = parsed[legacy.at(-1)!]![4]!
    const descOf = (i: number) => [i - 1, i - 2]
        .find((d) => d >= 0 && lines[d]!.replace(/\r$/, '') === LEGACY_SECRET_DESCRIPTION)

    const current = parsed.findLastIndex((m) => m?.[2] === APP_SECRET_KEY)
    const keep = current < 0 ? legacy[0] : undefined
    if (current >= 0 && isPlaceholder(parsed[current]![4]!)) {
        const m = parsed[current]!
        lines[current] = m[1]! + m[2]! + m[3]! + value + m[5]!
    }
    const keptDesc = keep === undefined ? undefined : descOf(keep)
    if (keep !== undefined) {
        const m = parsed[keep]!
        lines[keep] = m[1]! + APP_SECRET_KEY + m[3]! + value + m[5]!
        if (keptDesc !== undefined) lines[keptDesc] = `# ${APP_SECRET_DESCRIPTION}${lines[keptDesc]!.endsWith('\r') ? '\r' : ''}`
    }
    const drop = new Set<number>()
    for (const i of legacy) {
        if (i === keep) continue
        drop.add(i)
        const d = descOf(i)
        if (d !== undefined && d !== keptDesc) drop.add(d)
    }
    return lines.filter((_, i) => !drop.has(i)).join('\n')
}

/** No-op stub at `server/utils/auth-recovery-signup-hook.ts` when `nuxt4:auth-recovery` is off. */
async function emitRecoveryHookStub(ctx: RunContext): Promise<void> {
    if (isFeatureEnabled(ctx, 'nuxt4:auth-recovery')) return
    const rel = 'server/utils/auth-recovery-signup-hook.ts'
    const body = [
        '// No-op stub emitted by `nuxt4:auth` when `nuxt4:auth-recovery` is disabled.',
        '// `signup.post.ts` dynamic-imports this path under a runtimeConfig flag;',
        '// the file must exist for Rollup to resolve the import at build time.',
        'export async function issueVerificationEmail(',
        '    _userId: string,',
        '    _email: string,',
        '    _locale: string | null = null,',
        '): Promise<void> {',
        '    // intentionally empty',
        '}',
        '',
    ].join('\n')
    const dest = path.join(ctx.projectDir, rel)
    await writeFileEnsured(dest, body)
    recordFile(ctx, 'nuxt4:auth', rel, await hashFile(dest))
}

/** No-op stub at `server/utils/audit.ts` when `nuxt4:audit-log` is off. */
export async function emitAuditStub(ctx: RunContext): Promise<void> {
    if (isFeatureEnabled(ctx, 'nuxt4:audit-log')) return
    const rel = 'server/utils/audit.ts'
    const body = [
        'import type { H3Event } from \'h3\'',
        '',
        '// No-op stub emitted by `nuxt4:auth` when `nuxt4:audit-log` is disabled.',
        'export async function logAuditEvent(',
        '    _event: H3Event | null,',
        '    _action: string,',
        '    _userId: string | null,',
        '    _metadata?: Record<string, unknown>,',
        '): Promise<void> {',
        '    // intentionally empty',
        '}',
        '',
        'export async function logRequiredAudit(',
        '    _tx: unknown,',
        '    _event: H3Event | null,',
        '    _action: string,',
        '    _userId: string | null,',
        '    _metadata?: Record<string, unknown>,',
        '): Promise<void> {',
        '    // intentionally empty',
        '}',
        '',
    ].join('\n')
    const dest = path.join(ctx.projectDir, rel)
    await writeFileEnsured(dest, body)
    recordFile(ctx, 'nuxt4:auth', rel, await hashFile(dest))
}

async function runLogin(ctx: RunContext): Promise<void> {
    const env = await readDotEnv(ctx.projectDir)
    if (env.size === 0) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `No .env file in ${ctx.projectDir}. Run \`battlestack db:seed\` once to bootstrap.`,
        )
    }

    const positional = String(ctx.state.subcommandArg ?? '').trim().toLowerCase()
    const seedEmail = (env.get('SEED_ADMIN_EMAIL') ?? '').trim().toLowerCase()
    const targetEmail = positional || seedEmail
    if (!targetEmail) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'No login target. Pass an email as `battlestack login <email>` or set `SEED_ADMIN_EMAIL` in `.env`.',
        )
    }

    const secret = loginSecret(env)

    const port = await resolveAppPort(ctx.projectDir, ctx.projectName)
    // Localhost, not `NUXT_HOST`, which is only the bind address.
    const baseUrl = `http://localhost:${port}`

    if (!(await isDevServerUp(baseUrl))) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `Dev server not reachable at ${baseUrl} (this project's fixed port). `
            + `Start it with \`battlestack dev\` in another terminal, then re-run \`battlestack login\`. `
            + `If you launched it with a plain \`nuxt dev\` it may have bound a different `
            + `port (e.g. :3000); use \`battlestack dev\` so it binds :${port}.`,
        )
    }

    const exp = Math.floor(Date.now() / 1000) + 60
    const payload = Buffer.from(JSON.stringify({ email: targetEmail, exp })).toString('base64url')
    const sig = createHmac('sha256', secret).update(payload).digest('hex')

    const url = `${baseUrl}/auth/magic-login?token=${payload}&sig=${sig}`

    // Opens in the OS browser and prints the URL. `--no-browser` prints only.
    ui.step(`Magic link for ${targetEmail} (expires in 60 seconds)`)
    ui.kv([['open', ui.color.accent(url)]])
    if (ctx.state.browser === false) {
        ui.dim('  Print-only (--no-browser). Open the URL above manually.')
    } else {
        await openBrowser(url)
    }
}

/**
 * The secret the project's own server verifies a magic link with. A project not yet pulled
 * past nuxt-auth-utils 0.6 has only the legacy key, and its endpoint still checks that one.
 */
export function loginSecret(env: Map<string, string>): string {
    const secret = env.get(APP_SECRET_KEY) ?? env.get(LEGACY_SECRET_KEY) ?? ''
    if (secret.length < 32) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `Neither ${APP_SECRET_KEY} nor ${LEGACY_SECRET_KEY} in \`.env\` is at least 32 chars. `
            + `Run \`battlestack pull\` to move to ${APP_SECRET_KEY}, or bump it and re-run.`,
        )
    }
    return secret
}

/** Short-timeout HEAD probe of `/`. Any HTTP response means up; refused or timeout means down. */
async function isDevServerUp(baseUrl: string): Promise<boolean> {
    const controller = new AbortController()
    // A dev server's first render after idling can take over a second.
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
        const res = await fetch(`${baseUrl}/`, {
            method: 'HEAD',
            signal: controller.signal,
            redirect: 'manual',
        })
        return res.status > 0
    } catch {
        return false
    } finally {
        clearTimeout(timer)
    }
}

// Pre-bundles zod on the client, forces Vite SSR to bundle it, and registers the SMTP keys.
async function postPatches(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => {
        c.addViteOptimizeIncludes(['zod'])
        c.addViteSsrNoExternal(['zod'])
        c.mergeRuntimeConfig({
            smtpHost: '',
            smtpPort: '',
            smtpUsername: '',
            smtpPassword: '',
            smtpFrom: '',
            // Empty string, not `false`: `email.ts` distinguishes unset from an explicit false.
            smtpRequireTls: '',
            // Must be registered: `NUXT_ALLOWED_ORIGINS` only binds onto an existing key.
            allowedOrigins: '',
            // Must be registered: `NUXT_RATE_LIMIT_DISABLED` only binds onto an existing key.
            rateLimitDisabled: false,
            trustedProxyAddresses: '',
            clientIpHeader: 'x-forwarded-for',
        })
        c.mergeRuntimePublic({
            appUrl: '',
            // Closed by default: while `false`, `/signup` and `/api/auth/signup` return 404.
            allowRegistration: false,
            allowUnverifiedRegistration: false,
        })
    })
}
