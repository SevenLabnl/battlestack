import path from 'node:path'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { exists } from '@battlestack/core/utils/fs.js'
import { hashFile } from '@battlestack/core/manifest.js'
import { isFeatureEnabled } from '@battlestack/core/run-context.js'
import { resolveProjectPM } from '@battlestack/core/utils/package-manager.js'
import { run } from '@battlestack/core/utils/run.js'
import { updateLedger } from '@battlestack/core/utils/templates.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import * as ui from '@battlestack/tui/ui.js'
import { LOCKFILE_BLOCKED_STATE_KEY } from './release-age.js'

/** Drizzle migrations for scaffold and `pull`: production applies only the committed SQL. */

// drizzle.config.ts reads `./server/database/schema/*.ts`; other files there never reach a migration.
const SCHEMA_FILE = /^server\/database\/schema\/[^/]+\.ts$/
const DEFAULT_MIGRATIONS_DIR = 'server/database/migrations'

/** The posix rel of drizzle's `out` folder, as the project's drizzle.config.ts sets it. */
async function migrationsRel(projectDir: string): Promise<string> {
    const config = path.join(projectDir, 'drizzle.config.ts')
    if (!(await exists(config))) return DEFAULT_MIGRATIONS_DIR
    const out = /\bout\s*:\s*['"`]([^'"`]+)['"`]/.exec(await readFile(config, 'utf8'))?.[1]
    return out ? path.posix.normalize(out).replace(/\/$/, '') : DEFAULT_MIGRATIONS_DIR
}

/** `npm run` takes flags after the script name for itself unless `--` comes first; pnpm passes a `--` on to the script. */
function runScriptArgs(pm: string, script: string, args: string[]): string[] {
    return pm === 'npm' && args.length > 0 ? ['run', script, '--', ...args] : ['run', script, ...args]
}

function packageManagerOf(ctx: RunContext): string {
    return String(ctx.state.packageManager ?? 'pnpm')
}

function generateByHand(ctx: RunContext, migrations: string): string {
    return `run \`${packageManagerOf(ctx)} run db:generate\` and commit the SQL in ${migrations}/ before you deploy`
}

export interface GenerateResult {
    /** The new `.sql` files, relative to the migrations folder. Empty when nothing was written. */
    created: string[]
    /** The last line drizzle-kit printed, to explain an empty `created`. */
    lastLine?: string
    /** drizzle-kit said the schema needs no migration. */
    upToDate: boolean
}

async function migrationFiles(projectDir: string): Promise<Set<string>> {
    const dir = path.join(projectDir, await migrationsRel(projectDir))
    if (!(await exists(dir))) return new Set()
    const entries = await readdir(dir, { recursive: true, withFileTypes: true })
    return new Set(entries
        .filter((e) => e.isFile() && e.name.endsWith('.sql'))
        .map((e) => path.relative(dir, path.join(e.parentPath, e.name))))
}

/** The last error line, else the last line that is not a stack frame. */
function lastLineOf(text: string): string | undefined {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('at '))
    return lines.findLast((l) => /error/i.test(l)) ?? lines.at(-1)
}

/**
 * Runs `db:generate`. `drizzle-kit generate` is offline (no database needed), but it does
 * need node_modules. Never throws. drizzle-kit exits 0 on a rename prompt without a TTY and on
 * a schema it cannot load, so only a new SQL file counts as success.
 */
export async function generateMigration(ctx: RunContext, args: string[] = []): Promise<GenerateResult> {
    const before = await migrationFiles(ctx.projectDir)
    let lastLine: string | undefined
    let upToDate = false
    try {
        const pm = await resolveProjectPM({
            projectDir: ctx.projectDir,
            fallback: packageManagerOf(ctx),
        })
        const result = await run(pm, runScriptArgs(pm, 'db:generate', args), { cwd: ctx.projectDir, inherit: ctx.debug })
        lastLine = lastLineOf(result.stderr) ?? lastLineOf(result.stdout)
        upToDate = /no schema changes/i.test(`${result.stdout}\n${result.stderr}`)
    } catch (err) {
        if (ctx.debug) console.error(err)
        lastLine = (err as Error).message
    }
    const created = [...await migrationFiles(ctx.projectDir)].filter((f) => !before.has(f)).sort()
    return { created, lastLine, upToDate }
}

/** Content hash of each schema file drizzle-kit reads, keyed by absolute path. */
export async function hashSchemaFiles(projectDir: string): Promise<Map<string, string>> {
    const dir = path.join(projectDir, 'server', 'database', 'schema')
    const hashes = new Map<string, string>()
    if (!(await exists(dir))) return hashes
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.ts')) continue
        const file = path.join(entry.parentPath, entry.name)
        hashes.set(file, await hashFile(file))
    }
    return hashes
}

/**
 * Generates a migration when a pull changed a schema file, which otherwise never reaches the
 * production database. `schemaBefore` is `hashSchemaFiles` from before the pull. Disk is
 * compared rather than update reports, which also list files whose bytes did not change.
 * Anything left to do goes to the update ledger, so it lands in REPORT.md and the exit code.
 */
export async function generatePulledMigration(ctx: RunContext, schemaBefore: Map<string, string>): Promise<void> {
    if (!isFeatureEnabled(ctx, 'nuxt4:database')) return
    await repairDroppedAvatarColumn(ctx)
    const ledger = updateLedger(ctx)
    const migrations = await migrationsRel(ctx.projectDir)

    // A staged or conflicted schema file is not on disk in its new form yet, so generating now
    // would miss its change, and a file with conflict markers does not load at all.
    const pending = [...new Set([...ledger.staged, ...ledger.conflicts])].map((rel) => rel.replaceAll('\\', '/')).filter((rel) => SCHEMA_FILE.test(rel)).sort()
    if (pending.length > 0) {
        ledger.actions.push(`Schema files still need your merge (${pending.join(', ')}). Finish them, then ${generateByHand(ctx, migrations)}`)
        ui.warn('Schema update not applied yet, so no migration was generated. See .battlestack/pull/REPORT.md')
        return
    }

    const schemaAfter = await hashSchemaFiles(ctx.projectDir)
    const changed = schemaAfter.size !== schemaBefore.size
        || [...schemaAfter].some(([file, hash]) => schemaBefore.get(file) !== hash)
    if (!changed) return

    if (ctx.state[LOCKFILE_BLOCKED_STATE_KEY]) {
        ledger.actions.push(`The schema changed. After rebuilding the lockfile: ${generateByHand(ctx, migrations)}`)
        return
    }
    if (ctx.state.skipInstall) {
        ledger.actions.push(`The schema changed and --skip-install skipped db:generate: ${generateByHand(ctx, migrations)}`)
        ui.warn('Schema changed; --skip-install skipped db:generate. See .battlestack/pull/REPORT.md')
        return
    }
    const { created, lastLine, upToDate } = await generateMigration(ctx)
    if (created.length > 0) {
        ui.ok(`Schema changed: generated ${created.join(', ')}. Commit it with this pull`)
        return
    }
    if (upToDate) {
        ui.dim('  Schema files changed, but drizzle-kit found nothing to migrate')
        return
    }
    const why = lastLine ? ` drizzle-kit said: ${lastLine}.` : ''
    const rename = /tty|interactive/i.test(lastLine ?? '') ? ' A renamed column or table needs the prompt, so run it in a terminal.' : ''
    ledger.actions.push(`The schema changed but db:generate wrote no migration.${why}${rename} To finish, ${generateByHand(ctx, migrations)}`)
    ui.warn('Schema changed but no migration was generated. See .battlestack/pull/REPORT.md')
}

// Only `users.avatar_key`: a project may drop a column of that name from its own tables.
const AVATAR_COLUMN = /\bALTER TABLE\s+(?:"public"\.)?"users"\s+(DROP|ADD) COLUMN\s+(?:IF (?:NOT )?EXISTS\s+)?"avatar_key"/gi
const DECLARES_AVATAR = /\(\s*['"`]avatar_key['"`]/
const RESTORE_NAME = 'restore_avatar_key'
const RESTORE_SQL = 'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_key" text;\n'

/**
 * Earlier pulls staged a users.ts without `avatarKey` on storage projects, and generating from it
 * wrote a migration that deletes every avatar on deploy. While the schema still declares the
 * column, adds a migration that puts it back and restores it in drizzle's snapshots from there on.
 * The dropping migration stays as it is: it may have run already, and the project's migrator
 * would run an edited one again.
 */
async function repairDroppedAvatarColumn(ctx: RunContext): Promise<void> {
    if (!isFeatureEnabled(ctx, 'nuxt4:storage')) return
    const migrations = await migrationsRel(ctx.projectDir)
    const dir = path.join(ctx.projectDir, migrations)
    let droppedIn: string | undefined
    for (const file of [...await migrationFiles(ctx.projectDir)].sort()) {
        const sql = await readFile(path.join(dir, file), 'utf8')
        for (const [, op] of sql.matchAll(AVATAR_COLUMN)) droppedIn = op!.toUpperCase() === 'DROP' ? file : undefined
    }
    if (!droppedIn) return
    const where = `${migrations}/${droppedIn}`
    const users = path.join(ctx.projectDir, 'server', 'database', 'schema', 'users.ts')
    if (!(await exists(users)) || !DECLARES_AVATAR.test(await readFile(users, 'utf8'))) {
        ui.warn(`${where} drops users.avatar_key, which deletes every avatar on deploy. Remove that migration unless you meant it`)
        return
    }

    const pm = packageManagerOf(ctx)
    const unreadable = await unreadableMeta(dir)
    if (unreadable) {
        updateLedger(ctx).actions.push(`${where} drops users.avatar_key, which deletes every avatar on deploy. Pull did not add the migration that puts the column back, because \`${migrations}/meta/${unreadable}\` is not valid JSON (an unresolved merge?). Fix it, then run \`battlestack pull\` again before you deploy.`)
        ui.warn(`${where} drops users.avatar_key. See .battlestack/pull/REPORT.md`)
        return
    }
    const created = ctx.state[LOCKFILE_BLOCKED_STATE_KEY] || ctx.state.skipInstall
        ? []
        : (await generateMigration(ctx, ['--custom', `--name=${RESTORE_NAME}`])).created
    // Only the empty file `--custom` writes: anything else is a real migration this must not overwrite.
    let restored: string | undefined
    for (const file of created.filter((f) => path.basename(f, '.sql').endsWith(`_${RESTORE_NAME}`))) {
        if ((await readFile(path.join(dir, file), 'utf8')).trim() === '') restored = file
    }
    const restoredIdx = restored ? await journalIdx(dir, restored) : undefined
    if (restored && restoredIdx !== undefined) {
        await writeFile(path.join(dir, restored), RESTORE_SQL)
        await restoreSnapshotColumn(dir, restoredIdx)
    }

    const restore = restored && restoredIdx !== undefined
        ? `Pull added ${migrations}/${restored}, which puts the column back (empty) after it`
        : `Pull could not add the migration that puts the column back. Run \`${pm} run db:generate ${pm === 'npm' ? '-- ' : ''}--custom --name=${RESTORE_NAME}\`, write \`${RESTORE_SQL.trim()}\` into the new file, and add \`avatar_key\` back to users in its snapshot`
    updateLedger(ctx).actions.push(`${where} drops users.avatar_key, which deletes every avatar on deploy. ${restore}. Where that migration has not run in any database yet, delete its \`DROP COLUMN "avatar_key"\` statement before you deploy to keep the avatars; where it has run, only a database backup brings them back. Do not edit it where it has run, as the migrator would run it again. Review and commit before you deploy.`)
    ui.warn(`${where} drops users.avatar_key. See .battlestack/pull/REPORT.md`)
}

/** The first of drizzle's journal and snapshots that does not parse, checked before the repair edits any of them. */
async function unreadableMeta(dir: string): Promise<string | undefined> {
    const meta = path.join(dir, 'meta')
    if (!(await exists(meta))) return undefined
    for (const file of (await readdir(meta)).filter((f) => f === '_journal.json' || /^\d+_snapshot\.json$/.test(f)).sort()) {
        try {
            JSON.parse(await readFile(path.join(meta, file), 'utf8'))
        } catch {
            return file
        }
    }
    return undefined
}

/** drizzle's index of a migration file, from the journal, so a `timestamp` prefix works too. */
async function journalIdx(dir: string, file: string): Promise<number | undefined> {
    const journal = path.join(dir, 'meta', '_journal.json')
    const tag = path.basename(file, '.sql')
    if (await exists(journal)) {
        const entries = (JSON.parse(await readFile(journal, 'utf8')) as { entries?: { idx: number, tag: string }[] }).entries ?? []
        const entry = entries.find((e) => e.tag === tag)
        if (entry) return entry.idx
    }
    return /^\d{4}_/.test(tag) ? Number.parseInt(tag, 10) : undefined
}

/** Puts `users.avatar_key` back into the snapshot of migration `fromIdx` and every later one. */
async function restoreSnapshotColumn(dir: string, fromIdx: number): Promise<void> {
    const meta = path.join(dir, 'meta')
    if (!(await exists(meta))) return
    const snapshots = (await readdir(meta)).filter((f) => /^\d+_snapshot\.json$/.test(f)).sort()
    let column: unknown = { name: 'avatar_key', type: 'text', primaryKey: false, notNull: false }
    for (const file of snapshots) {
        const snap = JSON.parse(await readFile(path.join(meta, file), 'utf8'))
        const columns = snap.tables?.['public.users']?.columns
        if (!columns) continue
        if (Number.parseInt(file, 10) < fromIdx) {
            column = columns.avatar_key ?? column
            continue
        }
        if (columns.avatar_key) continue
        columns.avatar_key = column
        await writeFile(path.join(meta, file), `${JSON.stringify(snap, null, 2)}\n`)
    }
}
