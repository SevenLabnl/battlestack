import { spawnSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
    CLIError,
    ErrorCode,
    exists,
    findBase,
    hashContent,
    hasMergeMarkers,
    isBinaryPath,
    mergeLabels,
    pruneBases,
    recordedFiles,
    run,
    stageUpstream,
    storeBase,
    threeWayMerge,
    toPosixRel,
    trackersOf,
    updateLedger,
    type BattlestackRegistries,
    type Feature,
    type ProjectManifest,
    type Registered,
    type RunContext,
} from '@battlestack/core'
import { semverLt } from './self-update.js'

const PULL_DIR = path.join('.battlestack', 'pull')
export const REPORT_PATH = path.join(PULL_DIR, 'REPORT.md')

/** Exit code for a pull that finished but left work for a person or agent. */
export const NEEDS_ATTENTION_EXIT_CODE = 2

function git(cwd: string, args: string[]): { ok: boolean, out: Buffer } {
    const r = spawnSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 })
    return { ok: r.status === 0, out: r.stdout ?? Buffer.alloc(0) }
}

export function isGitRepo(projectDir: string): boolean {
    return git(projectDir, ['rev-parse', '--is-inside-work-tree']).out.toString().trim() === 'true'
        && git(projectDir, ['rev-parse', '--verify', '-q', 'HEAD']).ok
}

/** posix rel → manifest feature id → the hash it recorded, taken before any feature runs. */
export type StartRecords = Map<string, Map<string, string>>

export function recordedAtStart(manifest: ProjectManifest): StartRecords {
    const out: StartRecords = new Map()
    for (const f of manifest.features) {
        for (const [rel, hash] of Object.entries(f.files ?? {})) {
            const posix = toPosixRel(rel)
            if (!out.has(posix)) out.set(posix, new Map())
            out.get(posix)!.set(f.id, hash)
        }
    }
    return out
}

/** Recorded files missing from disk before the pull, so the ones it restores can be reported. */
export async function missingAtStart(projectDir: string, start: StartRecords): Promise<string[]> {
    const missing: string[] = []
    for (const rel of start.keys()) {
        if (!(await exists(path.join(projectDir, rel)))) missing.push(rel)
    }
    return missing
}

/**
 * A pull starts from a commit, so git is its undo. Markers an earlier pull's merge left in a
 * tracked file block it, unless `--force` or `--overwrite` replaces the file anyway.
 */
export async function preflight(
    projectDir: string,
    manifest: ProjectManifest,
    opts: { allowDirty: boolean, replacing?: boolean },
): Promise<{ git: boolean, clean: boolean }> {
    for (const [rel, byFeature] of opts.replacing ? [] : recordedAtStart(manifest)) {
        const abs = path.join(projectDir, rel)
        if (!(await exists(abs))) continue
        const content = await readFile(abs)
        if ([...byFeature.values()].includes(hashContent(content))) continue
        if (hasMergeMarkers(content.toString('utf8'))) {
            throw new CLIError(
                ErrorCode.SCAFFOLD_FAILED,
                `${rel} still has conflict markers from an earlier pull. Resolve them (git diff --check lists them), commit, then pull again.`,
            )
        }
    }

    if (!isGitRepo(projectDir)) return { git: false, clean: false }
    const status = git(projectDir, ['status', '--porcelain', '--untracked-files=normal', '--', '.']).out.toString().trim()
    if (status && opts.allowDirty) return { git: true, clean: false }
    if (status) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'The working tree has uncommitted changes. Commit or stash them first, so the pull can be reviewed and undone with git. '
            + 'Pass --allow-dirty to pull anyway.',
        )
    }
    return { git: true, clean: true }
}

export interface OverwriteRepair {
    rel: string
    featureId: string
    outcome: 'merged' | 'conflicts' | 'staged' | 'backed up' | 'kept yours, owned'
}

/** Bare feature id for a manifest id, which may be an fqid. */
function bareId(registries: BattlestackRegistries, id: string): string {
    return registries.features.has(id) ? registries.features.get(id).id : id
}

/**
 * Puts back local edits at HEAD that a feature wrote over without the drift check, then merges
 * or stages the feature's output; an owned path only gets the local version back.
 * `--force` keeps the output and saves a `.bak`.
 */
export async function repairOverwrites(
    ctx: RunContext,
    start: StartRecords,
    registries: BattlestackRegistries,
    /** Owned before any feature ran: a structural file claimed during this pull is new output, not the project's. */
    ownedAtStart: ReadonlySet<string>,
): Promise<OverwriteRepair[]> {
    // `--overwrite` also sets `force`, so it has to be checked first.
    if (ctx.state.overwrite === true) return []
    const ledger = updateLedger(ctx)
    const handled = new Set(ledger.handled)
    const exempt = selfMergedPaths(ctx, registries)
    const owned = ownedAtStart
    const changed = git(ctx.projectDir, ['diff', '--name-only', '-z', '--relative', 'HEAD']).out.toString().split('\0').filter(Boolean)
    const repairs: OverwriteRepair[] = []

    for (const rel of changed) {
        // A guarded writer marks an owned rel handled without writing it, so a direct patch after it still needs undoing.
        const isOwned = owned.has(rel)
        if (!isOwned && (handled.has(rel) || isExempt(rel, exempt))) continue
        const trackers = trackersOf(ctx, rel)
        if (trackers.length === 0) continue
        const abs = path.join(ctx.projectDir, rel)
        if (!(await exists(abs))) continue
        // `./` resolves against the project directory, and --filters gives the bytes checkout wrote.
        const head = git(ctx.projectDir, ['cat-file', '--filters', `HEAD:./${rel}`])
        if (!head.ok) continue
        const startByFeature = start.get(rel) ?? new Map<string, string>()
        // An owned file is the project's: pull never changes it, edited or not.
        if (isOwned) {
            const upstream = hashContent(await readFile(abs))
            const writer = trackers.find((t) => t.hash === upstream) ?? trackers[0]!
            await writeFile(abs, head.out)
            for (const tracker of trackers) {
                const previous = [...startByFeature].find(([id]) => bareId(registries, id) === tracker.featureId)?.[1]
                if (previous) tracker.files[tracker.rel] = previous
                else delete tracker.files[tracker.rel]
            }
            repairs.push({ rel, featureId: writer.featureId, outcome: 'kept yours, owned' })
            continue
        }
        const before = new Set(startByFeature.values())
        if (before.has(hashContent(head.out))) continue
        // A file battlestack wrote and never checked out matches the committed bytes, not the filtered ones.
        if (before.has(hashContent(git(ctx.projectDir, ['cat-file', '-p', `HEAD:./${rel}`]).out))) continue

        if (ctx.state.force === true) {
            const bak = path.join(ctx.projectDir, PULL_DIR, `${rel}.bak`)
            await mkdir(path.dirname(bak), { recursive: true })
            await writeFile(bak, head.out)
            repairs.push({ rel, featureId: trackers[0]!.featureId, outcome: 'backed up' })
            continue
        }
        const upstream = await readFile(abs)
        const tracker = trackers.find((t) => t.hash === hashContent(upstream)) ?? trackers[0]!
        const featureId = tracker.featureId
        const binary = isBinaryPath(rel)
        const base = !binary && before.size > 0 ? await findBase(ctx.projectDir, rel, before) : null
        const merged = base
            ? await threeWayMerge(head.out, base, upstream, mergeLabels(rel, featureId))
            : null
        if (merged) {
            await storeBase(ctx.projectDir, upstream)
            await writeFile(abs, merged.content)
            repairs.push({ rel, featureId, outcome: merged.conflicts ? 'conflicts' : 'merged' })
            if (merged.conflicts) ledger.conflicts.push(rel)
            else ledger.merged.push(rel)
            continue
        }
        await writeFile(abs, head.out)
        // The file is back to HEAD, so every tracker's record goes back to its pre-pull hash, or away if it had none.
        for (const t of trackers) {
            const previous = [...startByFeature].find(([id]) => bareId(registries, id) === t.featureId)?.[1]
            if (previous) t.files[t.rel] = previous
            else delete t.files[t.rel]
        }
        await stageUpstream(ctx.projectDir, rel, head.out, upstream, { binary })
        ledger.staged.push(rel)
        repairs.push({ rel, featureId, outcome: 'staged' })
    }
    return repairs
}

function selfMergedPaths(ctx: RunContext, registries: BattlestackRegistries): string[] {
    const out: string[] = []
    for (const id of ctx.enabledFeatures) {
        if (!registries.features.has(id)) continue
        out.push(...(registries.features.get(id).selfMergedFiles?.(ctx) ?? []))
    }
    return out
}

function isExempt(rel: string, exempt: string[]): boolean {
    return exempt.some((e) => (e.endsWith('/') ? rel.startsWith(e) : rel === e))
}

/**
 * Whether eslint passes on every file changed or added since HEAD, apart from `skip`, so the errors of a failed
 * `eslint . --fix` were there before this pull. False when eslint cannot be run.
 */
export async function lintCleanWhereTouched(projectDir: string, pm: string, skip: readonly string[] = []): Promise<boolean> {
    const list = (args: string[]): string[] => git(projectDir, args).out.toString().split('\0').filter(Boolean)
    const skipped = new Set(skip.map(toPosixRel))
    const touched = [
        ...list(['diff', '--name-only', '-z', '--relative', '--diff-filter=d', 'HEAD']),
        ...list(['ls-files', '--others', '--exclude-standard', '-z']),
    ].filter((rel) => !skipped.has(rel))
    if (touched.length === 0) return true
    const eslint = ['eslint', '--no-warn-ignored', '--', ...touched]
    const args = pm === 'npm' ? ['exec', '--', ...eslint] : pm === 'bun' ? ['x', ...eslint] : ['exec', ...eslint]
    // `run` reaches pnpm's `.cmd` shim on Windows, which a plain spawn cannot start.
    return run(pm, args, { cwd: projectDir }).then(() => true, () => false)
}

/** Recorded files this pull created that git does not know yet. */
export function newlyAddedFiles(ctx: RunContext): string[] {
    const r = git(ctx.projectDir, ['ls-files', '--others', '--exclude-standard', '-z'])
    if (!r.ok) return []
    const recorded = new Set([...recordedFiles(ctx)].map((f) => toPosixRel(f.rel)))
    return r.out.toString().split('\0').filter((f) => recorded.has(f))
}

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|vue)$/
const IMPORT_SPEC = /\b(?:from|import)\s*\(?\s*['"]([^'"\n]+)['"]/g
// Nuxt 4 resolves `~` and `@` to `app/`; auto-imports are not followed.
const ALIASES: [string, string][] = [['~~/', ''], ['@@/', ''], ['~/', 'app/'], ['@/', 'app/'], ['#shared/', 'shared/'], ['#server/', 'server/']]

function resolveSpecifier(fromRel: string, spec: string): string | null {
    if (spec.startsWith('.')) return path.posix.join(path.posix.dirname(fromRel), spec)
    const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix))
    return alias ? path.posix.normalize(alias[1] + spec.slice(alias[0].length)) : null
}

const stripExt = (rel: string): string => rel.replace(/\.(?:[cm]?[jt]sx?|vue)$/, '').replace(/\/index$/, '')

/** Source files changed or added since HEAD, other than the staged ones, that import a staged file. */
export async function importersOfStaged(projectDir: string, staged: string[]): Promise<string[]> {
    const targets = new Set(staged.filter((rel) => SOURCE_EXT.test(rel)).map(stripExt))
    if (targets.size === 0) return []
    const list = (args: string[]): string[] => git(projectDir, args).out.toString().split('\0').filter(Boolean)
    const touched = new Set([
        ...list(['diff', '--name-only', '-z', '--relative', '--diff-filter=d', 'HEAD']),
        ...list(['ls-files', '--others', '--exclude-standard', '-z']),
    ])
    const importers: string[] = []
    for (const rel of [...touched].sort()) {
        if (!SOURCE_EXT.test(rel) || staged.includes(rel)) continue
        const content = await readFile(path.join(projectDir, rel), 'utf8').catch(() => '')
        for (const [, spec] of content.matchAll(IMPORT_SPEC)) {
            const resolved = resolveSpecifier(rel, spec!)
            if (resolved !== null && targets.has(stripExt(resolved))) {
                importers.push(rel)
                break
            }
        }
    }
    return importers
}

/** Drops stored bases nothing will merge against any more. */
export async function pruneStoredBases(projectDir: string, manifest: ProjectManifest): Promise<void> {
    const keep = new Set<string>()
    for (const f of manifest.features) {
        for (const [rel, hash] of Object.entries(f.files ?? {})) {
            const abs = path.join(projectDir, rel)
            if (!(await exists(abs))) continue
            if (hashContent(await readFile(abs)) !== hash) keep.add(hash)
        }
    }
    await pruneBases(projectDir, keep)
}


/** The command that updates whatever ships `feature` on this machine. */
export function updateCommandFor(feature: Registered<Feature>): string {
    return feature.origin.plugin.startsWith('@battlestack/')
        ? '`battlestack self-update`'
        : `\`battlestack plugin update ${feature.origin.plugin}\``
}

/** A file a feature split out of `parent` would have restored, recorded as declined on it instead. */
export interface DeclinedOnSplit {
    rel: string
    featureId: string
    parent: string
}

export interface PullSummary {
    merged: string[]
    conflicts: string[]
    staged: string[]
    /** Files this pull wrote that import a staged file. */
    stagedImporters?: string[]
    backups: string[]
    unmanaged: string[]
    restored: string[]
    added: string[]
    orphans: string[]
    actions: string[]
    /** Breaking changes for the person to act on. Listed again by every pull until their line is deleted. */
    breaking?: string[]
    /** Shown once and not counted as work left. */
    suggestions?: string[]
    /** Informational: these files stay deleted, so nothing is left to do. */
    declined?: DeclinedOnSplit[]
    /** Edits to shared files such as `package.json`, listed for review and not counted as work left. */
    changes?: string[]
    formatError?: string
    repairs: OverwriteRepair[]
}

export function needsAttention(s: PullSummary): boolean {
    return s.conflicts.length + s.staged.length + s.backups.length + s.orphans.length + s.actions.length + s.unmanaged.length + (s.breaking?.length ?? 0) > 0
        || Boolean(s.formatError)
}

const BREAKING_TITLE = 'Breaking changes'
const STEPS_TITLE = 'Steps outside this repository'
const UNMANAGED_TITLE = 'No longer managed'

/** The items of every `## title` section in an earlier report that the user has not deleted yet. */
async function reportItems(projectDir: string, title: string): Promise<string[]> {
    const dest = path.join(projectDir, REPORT_PATH)
    if (!(await exists(dest))) return []
    const items: string[] = []
    let inSection = false
    for (const line of (await readFile(dest, 'utf8')).split(/\r?\n/)) {
        if (line.startsWith('## ')) inSection = line === `## ${title}`
        else if (inSection && line.startsWith('- ')) items.push(line.slice(2))
    }
    return items
}

/** The steps an earlier report lists that the user has not deleted from it yet. */
export async function unfinishedSteps(projectDir: string): Promise<string[]> {
    return reportItems(projectDir, STEPS_TITLE)
}

/** The breaking changes an earlier report lists that the user has not deleted from it yet. */
export async function unhandledBreaking(projectDir: string): Promise<string[]> {
    return reportItems(projectDir, BREAKING_TITLE)
}

/** The breaking changes `feature` had since `from`, each naming the feature and the versions. */
export function breakingSince(feature: Feature, from: string, detected: readonly string[] = []): string[] {
    const declared = (feature.breakingChanges ?? []).filter((c) => semverLt(from, c.since)).map((c) => c.text)
    const versions = from === feature.version ? from : `${from} → ${feature.version}`
    return [...new Set([...declared, ...detected])].map((text) => `**\`${feature.id}\` ${versions}:** ${text}`)
}

const AGENT_NOTE = 'If you are an AI agent running this for someone: tell them about every breaking change in full, '
    + 'with what to set or run and in which environments, because you cannot see or change those yourself. '
    + 'Do not deploy before they confirm, and do not invent values. '

/** What an agent has to do with the result of a pull or an `add`, or null when nothing is left. */
export function agentNote(s: PullSummary): string | null {
    if (!needsAttention(s)) return null
    const rest = `finish the other sections of \`${REPORT_PATH}\`. The \`battlestack-upgrade\` skill explains each one.`
    return (s.breaking?.length ?? 0) > 0
        ? `${AGENT_NOTE}Then ${rest}`
        : `If you are an AI agent running this for someone: ${rest} Pass on every step you cannot do yourself.`
}

/** Files an earlier report lists as no longer managed that are still on disk and still listed. */
export async function unmanagedLeft(projectDir: string): Promise<string[]> {
    const left: string[] = []
    for (const item of await reportItems(projectDir, UNMANAGED_TITLE)) {
        const rel = toPosixRel(item.replace(/^`|`$/g, ''))
        if (await exists(path.join(projectDir, rel))) left.push(rel)
    }
    return left
}

/** Staged `.new` files (as the rel they belong to) and `.bak` backups still in `.battlestack/pull/`. */
export async function leftoverArtifacts(projectDir: string): Promise<{ staged: string[], backups: string[] }> {
    const dir = path.join(projectDir, PULL_DIR)
    const staged: string[] = []
    const backups: string[] = []
    if (!(await exists(dir))) return { staged, backups }
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue
        const abs = path.join(entry.parentPath, entry.name)
        if (entry.name.endsWith('.new')) staged.push(toPosixRel(path.relative(dir, abs)).slice(0, -'.new'.length))
        else if (entry.name.endsWith('.bak')) backups.push(path.relative(projectDir, abs))
    }
    return { staged: staged.sort(), backups: backups.sort() }
}

function section(title: string, intro: string, items: string[]): string[] {
    if (items.length === 0) return []
    return [`## ${title}`, '', intro, '', ...items.map((i) => `- ${i}`), '']
}

export function renderReport(s: PullSummary): string {
    const note = agentNote(s)
    const repaired = s.repairs.map((r) => `\`${r.rel}\` (${r.featureId}, ${r.outcome})`)
    return [
        '# battlestack pull report',
        '',
        needsAttention(s)
            ? 'This pull left work to finish. Go through the sections in order, then run lint, typecheck and the tests, and commit.'
            : 'Nothing needs attention. Review the diff, run lint, typecheck and the tests, and commit.',
        '',
        ...(note ? [`> ${note}`, ''] : []),
        ...section(
            BREAKING_TITLE,
            'These change how a deployed app behaves or what it needs. Act on each one before you deploy. Delete a line once every environment is done: a later pull lists again every line still here.',
            s.breaking ?? [],
        ),
        ...section(
            'Conflicts',
            'Both your project and upstream changed the same lines. Each file has diff3 markers: `<<<<<<<` your version, `|||||||` upstream before, `=======` upstream now, `>>>>>>>`. Keep your intent and take the upstream change where it does not contradict it. `git diff --check` lists any marker left behind, and pull refuses to run until none are left, except with `--force` or `--overwrite`.',
            s.conflicts.map((r) => `\`${r}\``),
        ),
        ...section(
            'Staged for a manual merge',
            'No earlier upstream version of these files was found, so there was nothing to merge against. This is expected for a file last written before battlestack kept upstream versions, as in a project created by an older version. Your file is unchanged, but other files this pull updated may already rely on the new version, so the project may not build or type-check until these are merged. The new upstream version is in `.battlestack/pull/<path>.new`. Compare the two and carry over what you want, then delete the `.new` and the `.patch`. The `.patch` replaces your file wholesale, so do not apply it blindly. A later pull lists every `.new` still there.',
            s.staged.map((r) => `\`${r}\``),
        ),
        ...(s.staged.length > 0 && (s.stagedImporters?.length ?? 0) > 0
            ? ['These files this pull wrote import a staged file, so they are the first to break:', '', ...s.stagedImporters!.map((r) => `- \`${r}\``), '']
            : []),
        ...section(
            'Local edits a feature wrote over',
            'These features replaced a file that had local edits. Pull put your version back and merged or staged theirs, as listed in the sections above, or under `--force` kept theirs and saved yours as `.battlestack/pull/<path>.bak`. A file you own with `battlestack own` is simply put back. Check the result.',
            repaired,
        ),
        ...section(
            'Backups of regenerated files',
            'These files are regenerated on every pull. Your edited version was saved here. Move anything worth keeping to `CLAUDE.project.md` or a file of your own, then delete the backup. A later pull lists every backup still there.',
            s.backups.map((r) => `\`${r}\``),
        ),
        ...section(
            STEPS_TITLE,
            'Pull cannot do these for you. Delete a line here once its step is done: a later pull lists again every line still here.',
            s.actions,
        ),
        ...section(
            'Optional',
            'Nothing breaks without these. This report lists each one once.',
            s.suggestions ?? [],
        ),
        ...section(
            'Features from plugins that did not load',
            'Their records stay in the manifest and their files were not updated. `battlestack plugins` shows why a plugin failed to load.',
            s.orphans.map((r) => `\`${r}\``),
        ),
        ...(s.formatError
            ? ['## Lint', '', `The eslint pass after the update failed: ${s.formatError}. Conflict markers cause this until they are resolved. Run \`pnpm run lint\` once they are.`, '']
            : []),
        ...section(
            'New files',
            'Pull added these. Check `git log --diff-filter=D -- <path>` for each one: if the project deleted it on purpose, remove the feature with `battlestack remove <feature>` instead of deleting the file again.',
            [...new Set([...s.added, ...s.restored])].map((r) => `\`${r}\``),
        ),
        ...section(
            'Not restored',
            'A feature this pull added ships these files, but the project deleted them while they belonged to the feature it was split out of. Pull left them deleted and records them as declined, so later pulls leave them deleted too.',
            (s.declined ?? []).map((d) => `\`${d.rel}\` (${d.featureId}): not restored, deleted while it belonged to ${d.parent}; run \`battlestack restore ${d.rel}\` to get it back`),
        ),
        ...section(
            'Other changes to review',
            'Pull also made these changes to files the project shares with features. Check that each one is what you want, and put back anything the project needs.',
            s.changes ?? [],
        ),
        ...section(
            'Merged cleanly',
            'Your edits and the upstream changes are both in these files. A clean merge can still break code that relied on what it changed, so review the diff and run typecheck and the tests over these files too.',
            s.merged.map((r) => `\`${r}\``),
        ),
        ...section(
            UNMANAGED_TITLE,
            'Pull stopped tracking these and left them in place because they have local edits. Delete each one that is unused, or keep it as your own and delete its line here: a later pull lists again every file still here.',
            s.unmanaged.map((r) => `\`${r}\``),
        ),
    ].join('\n')
}

export async function writeReport(projectDir: string, s: PullSummary): Promise<string> {
    const dest = path.join(projectDir, REPORT_PATH)
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, renderReport(s))
    return REPORT_PATH
}
