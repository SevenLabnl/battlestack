import path from 'node:path'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { deleteObsoleteFiles } from '@battlestack/core/utils/templates.js'
import { isFeatureEnabled } from '@battlestack/core/run-context.js'
import { writeFileEnsured } from '@battlestack/core/utils/fs.js'
import { recordFile, hashFile } from '@battlestack/core/manifest.js'
import { STAGE, STAGE_ORDER } from '@battlestack/core/constants/stages.js'
import { type DocSection } from '@battlestack/core/types/doc-section.js'
import { type Feature, type InstalledFeatureRecord } from '@battlestack/core/types/feature.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { type UpdateReport } from '@battlestack/core/types/update-report.js'

/**
 * Generates AGENTS.md, CLAUDE.md, README.md and `docs/battlestack/*.md` from `collectDocs()`.
 * Always rewritten.
 */
export const docsFeature: Feature = {
    id: 'nuxt4:docs',
    version: '1.1.6',
    label: 'Generate AGENTS.md + CLAUDE.md + README.md',
    frameworks: ['nuxt4'],
    stage: STAGE.DOCS,

    // Regenerated in full; an edited copy is backed up under `.battlestack/pull/`.
    selfMergedFiles: () => ['README.md', 'AGENTS.md', 'CLAUDE.md', `${DOCS_DIR}/`],

    collectDocs(ctx: RunContext): DocSection[] {
        return [
            {
                heading: 'Conventions',
                body: [
                    '- TypeScript everywhere; `noUncheckedIndexedAccess` on.',
                    '- Server routes in `server/api/`. Use `defineEventHandler`.',
                    '- Shared utilities in `server/utils/`. Vue composables in `app/composables/`.',
                    '- Run `battlestack` (no args) inside the project to see all task commands.',
                    `- Server code runs as several replicas: no authoritative module-level state. Read \`${DOCS_DIR}/${SERVER_STATE_FILE}.md\` before adding a module-level variable.`,
                ].join('\n'),
                targets: ['agents'],
                inline: true,
            },
            buildOwnershipSection(),
            buildBareCommandsSection(ctx),
            buildServerStateSection(ctx),
            buildRuntimeConfigSection(ctx),
        ]
    },

    async execute(ctx) {
        await generate(ctx, null)
    },

    async update(ctx, prev) {
        const report = await generate(ctx, prev)
        if (prev) report.notes.push('regenerated from current feature set')
        return report
    },
}

/** Per-feature reference docs, read on demand instead of loaded into every agent session. */
const DOCS_DIR = 'docs/battlestack'
const SERVER_STATE_FILE = 'server-state'

async function generate(ctx: RunContext, prev: InstalledFeatureRecord | null): Promise<UpdateReport> {
    const report: UpdateReport = { written: [], skipped: [], notes: [] }
    const sections = collect(ctx)
    const modulesSection = collectModulesSection(ctx)
    if (modulesSection) sections.unshift(modulesSection)

    const referenceDocs = new Map<string, DocSection[]>()
    for (const s of sections) {
        if (s.inline) continue
        const rel = `${DOCS_DIR}/${s.file}.md`
        referenceDocs.set(rel, [...(referenceDocs.get(rel) ?? []), s])
    }

    const outputs = new Map<string, string>([
        ['README.md', renderReadme(ctx)],
        ['AGENTS.md', renderAgentsMd(ctx, sections.filter((s) => s.inline), referenceDocs)],
        ['CLAUDE.md', renderClaudePointer()],
    ])
    for (const [rel, group] of referenceDocs) outputs.set(rel, renderReferenceDoc(group))

    const owned = new Set(prev?.ownedByUser ?? [])
    for (const [rel, content] of outputs) {
        if (owned.has(rel)) {
            report.skipped.push(rel)
            continue
        }
        await backUpLocalEdits(ctx, prev, rel, content, report)
        await writeRecorded(ctx, rel, content)
        report.written.push(rel)
    }
    await writeProjectClaudeStub(ctx)
    // A disabled feature's reference doc goes, unless the user edited or owns it.
    await deleteObsoleteFiles(ctx, docsFeature.id, prev, new Set(outputs.keys()), owned, new Set(), report)
    return report
}

/** Generated files are overwritten even when edited, so the edit is kept where `pull --force` keeps its backups. */
async function backUpLocalEdits(
    ctx: RunContext,
    prev: InstalledFeatureRecord | null,
    rel: string,
    content: string,
    report: UpdateReport,
): Promise<void> {
    const recorded = prev?.files[rel]
    const dest = path.join(ctx.projectDir, rel)
    if (!recorded || !existsSync(dest) || (await hashFile(dest)) === recorded) return
    if ((await readFile(dest, 'utf8')) === content) return
    const bak = path.join(ctx.projectDir, '.battlestack', 'pull', `${rel}.bak`)
    await mkdir(path.dirname(bak), { recursive: true })
    await copyFile(dest, bak)
    ;(report.backups ??= []).push(path.relative(ctx.projectDir, bak))
    report.notes.push(
        `${rel}: had local edits and was regenerated; your version is in ${path.relative(ctx.projectDir, bak)}. `
        + `Project-specific notes belong in ${PROJECT_CLAUDE}, or \`battlestack own ${rel}\` to keep editing it.`,
    )
}

/** Imported by CLAUDE.md, deliberately absent from `files`: agents write here without drift. */
const PROJECT_CLAUDE = 'CLAUDE.project.md'

async function writeProjectClaudeStub(ctx: RunContext): Promise<void> {
    const dest = path.join(ctx.projectDir, PROJECT_CLAUDE)
    if (existsSync(dest)) return
    await writeFileEnsured(dest, [
        `# ${ctx.projectName} project instructions`,
        '',
        'Project-specific instructions for AI agents. `battlestack` never rewrites this file, so',
        'anything here survives `battlestack pull`. `CLAUDE.md` and `AGENTS.md` are generated and',
        'will not.',
        '',
    ].join('\n'))
}

async function writeRecorded(ctx: RunContext, relPath: string, content: string): Promise<void> {
    const dest = path.join(ctx.projectDir, relPath)
    await writeFileEnsured(dest, content)
    recordFile(ctx, 'nuxt4:docs', relPath, await hashFile(dest))
}

/** What `pull` does to an edited file, and the ways around it. Ordered first: it gates every later edit. */
function buildOwnershipSection(): DocSection {
    return {
        heading: 'battlestack owns most files: check before editing',
        order: -2,
        body: [
            'Every path under `files` in `.battlestack/manifest.json` is hash-tracked. A scaffold',
            'tracks a few hundred paths, including `AGENTS.md`, `CLAUDE.md`, `README.md`, `Dockerfile`',
            'and everything under `.claude/`.',
            '',
            `\`README.md\`, \`AGENTS.md\`, \`CLAUDE.md\` and \`${DOCS_DIR}/\` are regenerated on every \`battlestack pull\`,`,
            'so an edit to them is lost. Editing any other tracked file is fine: `pull` merges upstream',
            'changes into your version, and where you and upstream changed the same lines it leaves',
            'conflict markers for you to resolve. What it cannot settle is listed in',
            '`.battlestack/pull/REPORT.md`, and the `battlestack-upgrade` skill is the procedure for',
            'finishing it. `battlestack pull --force` takes upstream instead and saves yours as a `.bak`.',
            '',
            '`nuxt.config.ts` and `package.json` are **not** tracked; edit them freely. Paths under',
            '`ownedByUser` in the manifest are written once at scaffold and never again (the icons and',
            'the app-shell files you are expected to replace).',
            '',
            '`battlestack doctor` lists drift without changing anything. Before editing a tracked file,',
            'pick one:',
            '',
            '1. Add a sibling file that layers on top of the tracked one and leave the original',
            '   alone, so `pull` keeps updating the original and your file survives.',
            '2. Edit it and let `pull` merge, when the change is small and upstream rarely moves.',
            '3. `battlestack own <path...>` to claim it. `pull` then skips it entirely, and it stops',
            '   receiving upstream fixes. `battlestack disown <path...>` hands it back.',
            '',
            'Project-specific agent instructions belong in `CLAUDE.project.md`, which is untracked and',
            'imported by `CLAUDE.md`. Put them there rather than editing `CLAUDE.md` or `AGENTS.md`.',
        ].join('\n'),
        targets: ['agents'],
        inline: true,
    }
}

/**
 * Every `battlestack` task wraps a `package.json` script. CI and agents that do not have the
 * binary on PATH need the scripts by name.
 */
function buildBareCommandsSection(ctx: RunContext): DocSection {
    const lines = [
        'docker compose up -d                    # postgres and friends (the prod profile stays off)',
        'pnpm dev                                # nuxt dev on NUXT_PORT from .env',
        'pnpm run lint                           # eslint, check only (`pnpm format` fixes)',
        'pnpm run typecheck                      # nuxi typecheck; NOT part of lint, and CI runs it',
    ]
    if (isFeatureEnabled(ctx, 'nuxt4:vitest')) {
        lines.push(
            'pnpm test                               # every vitest project: unit, nuxt, e2e',
            'pnpm test test/unit/health.test.ts      # a single file',
            'pnpm test --project unit                # a single project (unit | nuxt | e2e)',
        )
    }
    if (isFeatureEnabled(ctx, 'nuxt4:mastra')) {
        lines.push(
            'pnpm run mastra:studio                  # Mastra Studio on the port in that script',
        )
    }

    const body = [
        'Every `battlestack` task wraps a `package.json` script or `docker-compose.yml`, so the',
        'project is fully drivable without the binary:',
        '',
        '```bash',
        ...lines,
        '```',
        '',
        `The \`db:*\` tasks are listed in the database notes under \`${DOCS_DIR}/\`.`,
    ]
    if (isFeatureEnabled(ctx, 'nuxt4:vitest')) {
        body.push(
            '',
            'The e2e project needs a running dev server. `test/helpers/setup.ts` reads `.env` for',
            '`NUXT_PORT` and `SEED_ADMIN_*`, and `TEST_BASE_URL` overrides the target. With the server',
            'down every e2e block skips itself, so **a green run alone does not prove they ran**.',
        )
    }

    return {
        heading: 'Without `battlestack` on PATH',
        order: -1,
        body: body.join('\n'),
        targets: ['agents'],
        inline: true,
    }
}

/** The "no authoritative module-level state" house rule. File citations are `ctx`-gated. */
function buildServerStateSection(ctx: RunContext): DocSection {
    const hasDb = isFeatureEnabled(ctx, 'nuxt4:database')
    const hasAuth = isFeatureEnabled(ctx, 'nuxt4:auth')
    const hasStorage = isFeatureEnabled(ctx, 'nuxt4:storage')
    const hasRedis = isFeatureEnabled(ctx, 'nuxt4:redis')
    const store = hasDb ? 'Postgres' : 'a durable store'

    const body: string[] = [
        `This app runs as multiple replicas behind a non-sticky load balancer. Server code holds no **authoritative** mutable state outside (1) ${store}, (2) signed/HMAC tokens, or (3) request/connection scope. State that lives only in one replica's memory and matters for correctness is invisible to every other replica. Module-level state is a bug when it *is* the source of truth for a decision. It is fine as a **read-through cache of a decision already durably recorded elsewhere**, as long as losing it costs only a slower request, never a wrong one. Immutable lookup tables (a fixed \`Set\`/\`Map\` built once at module load and never mutated afterward) are always fine.${hasDb ? ' Anything that runs at boot or on a timer takes a Postgres advisory lock (`pg_advisory_xact_lock`) so concurrent replicas don\'t race each other.' : ''}`,
        '',
        `The test to apply: if this process restarts right now and the in-memory state is gone, is anything wrong beyond one extra query or one slower request? If a request would now wrongly succeed or wrongly fail, it's authoritative state and belongs in ${store}. If the only cost is "a little slower until it's warm again," a module-level cache is fine.`,
        '',
        'Examples:',
        '',
        '- **Bug**: an in-memory request counter that *is* the rate limit. Across N replicas behind a non-sticky load balancer, each one enforces the limit independently against only its own share of traffic. The effective limit becomes roughly N× the intended one, and a flood (or a client that just gets rebalanced mid-burst) sails through.',
        `- **Fine**: an in-memory cache of a denial decision ${store} already recorded (e.g. "blocked until \`resetAt\`"), expiring at that same fixed time. A replica with a cold cache (just restarted, or never saw this key) asks the store, gets the same answer every other replica already has, and caches it too. Losing the cache costs one extra query per replica per denial; it never lets through a request the store would deny, and never denies one it would allow.`,
        `- **Fine**: \`const ALLOWED_MIME_TYPES = new Set([...])\`${hasStorage ? ' (`server/api/files/upload-url.post.ts`)' : ''}: a fixed lookup table built once, nothing to lose on restart.`,
        ...(hasRedis
            ? [`- **Fine, a different shape**: \`server/utils/redis-rate-limit.ts\`'s circuit-breaker flag (\"is Redis reachable from THIS replica right now\"). Unlike the denial-decision cache above, this isn't a cache of anything ${store} recorded; it's a local liveness signal each replica learns and forgets independently. Losing it on restart just means starting optimistic (closed) and re-learning from the next call; it never changes what a rate-limit check answers, only which backend answers it.`]
            : []),
    ]

    body.push(
        '',
        '### Request affinity is not guaranteed',
        '',
        'A second failure mode, distinct from the one above: nothing routes a client back to the replica that served its previous request. Work started in one request and observed by a later one must record its state where every replica can read it. This does not fail loudly. The follow-up request lands on a replica that never saw the first one, so a status poll answers "unknown" or 404 for no reason the client can predict, at a rate that rises with replica count.',
        '',
        '- **Bug**: a module-level `Map` recording an upload as `pending`, written by `POST /api/uploads` and read by `GET /api/uploads/:id`. The upload succeeds, the poll hits another replica, and the client is told its own upload does not exist.',
        `- **Fine**: the write records status in ${store} and the poll reads it back. Every replica answers identically, and a restart loses nothing.`,
    )
    if (hasStorage) {
        body.push(
            '',
            'This is why the shipped upload path has no status to poll. `POST /api/files/upload-url` streams the bytes to S3 and returns the object key in the same response; `POST /api/files` then confirms the object with `headObject` and records a `files` row. Both requests are self-contained, so neither depends on which replica served the other. Keep that shape when adding uploads of your own: if a flow ever does need to run longer than one request, give it a status column and poll that, never a value held in the process that started the work.',
        )
    }

    const mechanics: string[] = []
    // Ships with the base `nuxt4:auth` tree, so gated on `hasAuth`, not on a specific extra.
    if (hasAuth) {
        mechanics.push('- `server/utils/mfa-challenge.ts`: no server state at all. The MFA challenge is a signed HMAC token (user id + expiry + nonce, signed with the session secret); any replica can issue or verify it without sharing memory with any other.')
    }
    const bootSyncPlugins: string[] = []
    if (isFeatureEnabled(ctx, 'nuxt4:mastra')) bootSyncPlugins.push('`server/plugins/10-sync-ai-on-boot.ts`')
    if (isFeatureEnabled(ctx, 'nuxt4:prompts')) bootSyncPlugins.push('`server/plugins/11-sync-prompts-on-boot.ts`')
    if (hasDb && bootSyncPlugins.length > 0) {
        mechanics.push(`- ${bootSyncPlugins.join(' / ')}: boot-time work that must run exactly once per rollout takes \`pg_advisory_xact_lock\` before touching the database; every other replica booting concurrently blocks on the lock, then no-ops instead of racing.`)
    }
    if (hasDb) {
        mechanics.push('- `server/utils/advisory-locks.ts`: the registry of every advisory lock key in the project. Advisory keys share one namespace per database, so two unrelated call sites that pick the same number block each other. Add new keys there, never as a literal at the call site.')
        mechanics.push('- `server/utils/cache-bus.ts` + `server/plugins/02-cache-invalidation.ts`: cross-replica cache invalidation. `createTtlCache(namespace, ttlMs)` builds a read-through cache; `invalidate(namespace, key)` drops the entry locally and `pg_notify`s the rest, which the plugin applies on every replica through a dedicated `LISTEN` connection. The TTL is a floor, not the mechanism: it bounds staleness to `ttlMs` even if a notification is never delivered. The listener also drops every cache each time it connects, since anything published while it was down was missed. Budget for it when sizing the database: each replica holds its query pool plus one dedicated listener connection.')
    }
    if (mechanics.length > 0) {
        body.push('', 'Patterns already in this codebase for the mechanics above:', '', ...mechanics)
    }

    const accepted = buildAcceptedStalenessBullets(ctx)
    if (accepted.length > 0) {
        body.push(
            '',
            '### Deliberately not stateless',
            '',
            'These hold per-replica state on purpose. Each one is a cache or a connection, never the source of truth for a decision, so N replicas disagreeing costs latency or a repeated lookup, never a wrong answer.',
            '',
            ...accepted,
        )
    }

    body.push('', 'Before adding a module-level variable, apply the restart test above.')

    return {
        heading: 'Server state',
        body: body.join('\n'),
        targets: ['agents'],
        file: SERVER_STATE_FILE,
    }
}

/** Per-replica state that is accepted rather than fixed, with the reason. `ctx`-gated. */
function buildAcceptedStalenessBullets(ctx: RunContext): string[] {
    const bullets: string[] = []
    const configCaches: string[] = []
    if (isFeatureEnabled(ctx, 'nuxt4:mastra')) {
        configCaches.push('`server/mastra/utils/ai-model.ts`', '`server/mastra/utils/agent-runtime.ts`')
    }
    if (isFeatureEnabled(ctx, 'nuxt4:prompts')) configCaches.push('`server/utils/prompts.ts`')
    if (configCaches.length > 0) {
        bullets.push(`- ${configCaches.join(', ')}: admin-editable config, cached for 30s per replica. An edit propagates immediately over the invalidation bus; if that notification is ever lost, the TTL still clears it within 30s. Reading these on every agent call instead would put a query in front of every LLM request to remove a staleness window nobody can act inside.`)
    }
    if (isFeatureEnabled(ctx, 'nuxt4:auth')) {
        bullets.push('- `server/utils/rate-limit.ts`, the `deniedUntil` map: caches an already-recorded denial until its fixed `resetAt`. The counts themselves live in Postgres, so this can only avoid a repeat query, never widen a limit.')
    }
    if (isFeatureEnabled(ctx, 'nuxt4:redis')) {
        bullets.push('- `server/utils/redis-rate-limit.ts`, the circuit-breaker flag: each replica learns for itself whether Redis is reachable from where it runs. Sharing it would be wrong, not just unnecessary.')
    }
    bullets.push('- Lazily constructed clients (S3, SMTP, Postgres pools, embedding models): connections belong to the process holding them. Each replica builds its own on first use.')
    return bullets
}

/** The `runtimeConfig`-not-`process.env` house rule, `ctx`-gated. */
function buildRuntimeConfigSection(ctx: RunContext): DocSection {
    const exceptions: string[] = []
    if (isFeatureEnabled(ctx, 'nuxt4:mastra')) {
        exceptions.push('- `server/mastra/**`: Mastra Studio boots these files outside Nitro, where `useRuntimeConfig()` has no context.')
    }
    if (isFeatureEnabled(ctx, 'nuxt4:database')) {
        exceptions.push('- Standalone scripts Nuxt never builds (`tools/migrate.mjs`, `tools/seed.mjs`, `drizzle.config.ts`, the seed runner under `server/database/seeds/`): nothing tree-shakes them and there\'s no `runtimeConfig` to read outside Nitro.')
    }

    const body: string[] = [
        'Never read `process.env.NUXT_*` in `app/` code: Nuxt statically replaces `process.env`/`import.meta.env` there at build, so the browser never sees your real value; a client read is either baked in forever or silently `undefined`. In `server/` (Nitro) code, `process.env` happens to reflect real container env at actual startup, but reading it directly still skips the same registered-key contract `runtimeConfig` gives you (nothing catches a wrong or mis-cased env var name). Declare a `runtimeConfig` key and read it via `useRuntimeConfig()` instead.',
    ]
    if (exceptions.length > 0) {
        body.push('', 'Exceptions in this project, both deliberate:', '', ...exceptions)
    }
    body.push(
        '',
        '**`process.env.NODE_ENV` specifically: never, anywhere. This is a different mechanism from the rule above, not a variant of it.** Bundlers statically inline `process.env.NODE_ENV` at build time (that\'s what enables dead-code elimination of dev-only branches), so a check keyed on it is frozen forever to whatever the *build machine\'s* env happened to be; a deploy-time env var can never change it. Use `import.meta.dev` for any dev-vs-production branch instead: it fails closed by construction, since a production build compiles the dead branch out entirely rather than just resolving a boolean.',
    )

    return {
        heading: 'Runtime config, not process.env',
        body: body.join('\n'),
        targets: ['agents'],
        inline: true,
    }
}

function collect(ctx: RunContext): DocSection[] {
    const sections: DocSection[] = []
    const sortedFeatures = [...ctx.enabledFeatures]
        .map((id) => ctx.registries.features.get(id))
        .sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage))

    for (const feature of sortedFeatures) {
        const items = feature.collectDocs?.(ctx) ?? []
        for (const item of items ?? []) {
            if (item.targets && !item.targets.includes('agents')) continue
            sections.push({
                ...item,
                order: item.order ?? STAGE_ORDER.indexOf(feature.stage),
                file: item.file ?? feature.id.slice(feature.id.lastIndexOf(':') + 1),
            })
        }
    }
    sections.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    return sections
}

/** "Nuxt modules" section from every enabled feature's `collectModules()`. Null when none declare any. */
function collectModulesSection(ctx: RunContext): DocSection | null {
    const seen = new Set<string>()
    const lines: string[] = []
    for (const id of ctx.enabledFeatures) {
        if (!ctx.registries.features.has(id)) continue
        const feature = ctx.registries.features.get(id)
        const mods = feature.collectModules?.(ctx) ?? []
        for (const m of mods ?? []) {
            if (seen.has(m)) continue
            seen.add(m)
            lines.push(`- \`${m}\`: registered by \`${feature.id}\``)
        }
    }
    if (lines.length === 0) return null
    return {
        heading: 'Nuxt modules',
        body: [
            'Modules already registered in `nuxt.config.ts#modules` by the boilerplate. **Do not** re-add them via `npx nuxi module add`; the scaffold already wired them up at install time, and `battlestack pull` keeps the list in sync as features are added or removed.',
            '',
            ...lines,
        ].join('\n'),
        targets: ['readme', 'agents'],
        // Ordered near the top, before the per-feature sections.
        order: -1,
        file: 'nuxt-modules',
    }
}

function renderReadme(ctx: RunContext): string {
    const enabledList = [...ctx.enabledFeatures]
        .map((id) => `- \`${ctx.registries.features.get(id).id}\``)
        .join('\n')

    const out: string[] = [
        `# ${ctx.projectName}`,
        '',
        `Generated by \`battlestack\` from template \`${ctx.template.id}\`.`,
        '',
        '## Quick start',
        '',
        '```bash',
        'battlestack            # list every command available in this project',
        'battlestack db:push    # apply drizzle schema (auto-starts postgres)',
        'battlestack db:seed    # seed admin user',
        'battlestack dev        # nuxt dev server (auto-starts postgres if needed)',
        '',
        '# Maintenance',
        'battlestack doctor     # read-only health check (drift, stale features)',
        'battlestack pull       # apply boilerplate template + config changes',
        'battlestack upgrade    # alias for `pull` (picks up feature version bumps)',
        'battlestack bump       # bump npm deps to latest',
        'battlestack sync       # pull + bump + doctor in one shot',
        '```',
        '',
        '## Enabled features',
        '',
        enabledList,
        '',
    ]

    out.push(
        '## Conventions and command reference',
        '',
        'In [AGENTS.md](./AGENTS.md): file ownership, the commands behind every `battlestack` task',
        `and the house rules. Per-feature notes are in \`${DOCS_DIR}/\`. Both are generated from the`,
        'same feature set as this file, so they never disagree with it.',
        '',
        '## Updating',
        '',
        'Commit your work, then run `battlestack pull` (or `battlestack sync`) to bring every',
        'feature up to date. Files you never edited are replaced. Files you edited are merged',
        'with the upstream changes, with conflict markers where both changed the same lines.',
        'Anything left to do is listed in `.battlestack/pull/REPORT.md`, and the command exits',
        'with code 2 until it is done.',
        '',
    )

    return out.join('\n')
}

/** Loaded into every agent session, so only the rules that apply everywhere plus one line per reference doc. */
function renderAgentsMd(
    ctx: RunContext,
    inline: DocSection[],
    referenceDocs: Map<string, DocSection[]>,
): string {
    const out: string[] = [
        `# ${ctx.projectName} conventions`,
        '',
        `Stack: ${ctx.framework.label} via \`battlestack\`.`,
        `Template: \`${ctx.template.id}\`.`,
        '',
    ]
    for (const s of inline) {
        out.push(`## ${s.heading}`, '', s.body, '')
    }
    if (referenceDocs.size > 0) {
        out.push(
            '## Feature reference',
            '',
            'Not loaded automatically. Read the matching file before working in that area.',
            '',
        )
        for (const [rel, group] of referenceDocs) {
            out.push(`- \`${rel}\`: ${group.map((s) => s.heading).join(', ')}`)
        }
        out.push('')
    }
    return out.join('\n')
}

function renderReferenceDoc(sections: DocSection[]): string {
    const out: string[] = [
        `# ${sections.map((s) => s.heading).join(', ')}`,
        '',
        `Generated by \`battlestack\` and rewritten on every \`battlestack pull\`. Project-specific notes belong in \`${PROJECT_CLAUDE}\`.`,
        '',
    ]
    for (const s of sections) {
        out.push(`## ${s.heading}`, '', s.body, '')
    }
    return out.join('\n')
}

// CLAUDE.md is a heading plus an `@AGENTS.md` import. AGENTS.md is the canonical source.
function renderClaudePointer(): string {
    return [
        '# Claude Code instructions',
        '',
        '@AGENTS.md',
        '',
        `@${PROJECT_CLAUDE}`,
        '',
    ].join('\n')
}
