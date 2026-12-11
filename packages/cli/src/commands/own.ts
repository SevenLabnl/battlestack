import path from 'node:path'
import pc from 'picocolors'
import type { Ora } from 'ora'
import { ui } from '@battlestack/tui'
import {
    acquireProjectLock,
    buildRunContext,
    CLIError,
    ErrorCode,
    exists,
    findProjectRoot,
    hashFile,
    MANIFEST_PATH,
    readManifest,
    RESTORE_ONLY_STATE_KEY,
    toPosixRel,
    UPDATING_STATE_KEY,
    writeJson,
    type BattlestackRegistries,
    type InstalledFeatureRecord,
    type ParsedArgs,
    type ProjectManifest,
    type ReservedCommand,
    type RunContext,
    updateLedger,
} from '@battlestack/core'

/** Ownership is per path, so `own` and `disown` act on every feature that tracks it. */
function featuresForPath(manifest: ProjectManifest, rel: string): InstalledFeatureRecord[] {
    return manifest.features.filter((f) => rel in f.files || (f.ownedByUser ?? []).includes(rel))
}

function normalize(projectRoot: string, raw: string): string {
    const abs = path.isAbsolute(raw) ? raw : path.resolve(projectRoot, raw)
    return path.relative(projectRoot, abs).split(path.sep).join('/')
}

/** Structural paths per loaded feature id: pull claims these as owned again on every run. */
function structuralOwners(projectRoot: string, manifest: ProjectManifest, registries: BattlestackRegistries | undefined): Map<string, string[]> {
    const out = new Map<string, string[]>()
    if (!registries?.frameworks.has(manifest.framework) || !registries.templates.has(manifest.template)) return out
    const ctx = buildRunContext({ projectDir: projectRoot, manifest }, registries)
    for (const f of manifest.features) {
        if (registries.features.has(f.id)) ctx.state[`files:${registries.features.get(f.id).id}`] = { ...f.files }
    }
    for (const f of manifest.features) {
        if (!registries.features.has(f.id)) continue
        const feature = registries.features.get(f.id)
        for (const rel of feature.structuralFiles?.(ctx) ?? []) {
            const posix = toPosixRel(rel)
            out.set(posix, [...(out.get(posix) ?? []), f.id])
        }
    }
    return out
}

async function persist(projectRoot: string, manifest: ProjectManifest): Promise<void> {
    manifest.updatedAt = new Date().toISOString()
    await writeJson(path.join(projectRoot, MANIFEST_PATH), manifest)
}

export const ownReservedMeta: Omit<ReservedCommand, 'run'> = {
    name: 'own',
    usage: 'battlestack own <path...>',
    label: 'claim a file as user-owned (pull skips it)',
    group: 'Lifecycle',
}

export const disownReservedMeta: Omit<ReservedCommand, 'run'> = {
    name: 'disown',
    usage: 'battlestack disown <path...>',
    label: 'return ownership to battlestack (pull manages it)',
    group: 'Lifecycle',
}

export async function ownCommand(args: ParsedArgs, _loader: Ora): Promise<void> {
    const paths = collectPaths(args)
    if (paths.length === 0) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'Usage: battlestack own <path> [path...]',
        )
    }

    const projectRoot = await requireProjectRoot()
    const manifest = await readManifest(projectRoot)
    if (!manifest) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `No manifest at ${projectRoot}/.battlestack/manifest.json`,
        )
    }

    let mutated = false
    const lines: string[] = []
    for (const raw of paths) {
        const rel = normalize(projectRoot, raw)
        const features = featuresForPath(manifest, rel)
        if (features.length === 0) {
            const suggestions = suggest(manifest, rel)
            const hint = suggestions.length
                ? ` Did you mean: ${suggestions.slice(0, 3).join(', ')}?`
                : ''
            throw new CLIError(
                ErrorCode.UNKNOWN_FEATURE,
                `${rel} is not tracked by any feature.${hint}`,
            )
        }
        const claimed: string[] = []
        for (const feature of features) {
            const list = feature.ownedByUser ?? []
            if (list.includes(rel)) continue
            list.push(rel)
            feature.ownedByUser = list
            claimed.push(feature.id)
        }
        if (claimed.length === 0) {
            const note = pc.dim(`${rel} already owned (${features.map((f) => f.id).join(', ')})`)
            lines.push(`${ui.sym.skip} ${note}`)
            continue
        }
        mutated = true
        const owned = pc.dim(`owned (${claimed.join(', ')})`)
        lines.push(`${ui.sym.ok} ${rel} ${owned}`)
    }

    if (mutated) await persist(projectRoot, manifest)
    ui.section('battlestack own')
    for (const line of lines) console.log('  ' + line)
    ui.blank()
}

export async function disownCommand(args: ParsedArgs, _loader: Ora, registries?: BattlestackRegistries): Promise<void> {
    const paths = collectPaths(args)
    if (paths.length === 0) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'Usage: battlestack disown <path> [path...]',
        )
    }

    const projectRoot = await requireProjectRoot()
    const manifest = await readManifest(projectRoot)
    if (!manifest) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `No manifest at ${projectRoot}/.battlestack/manifest.json`,
        )
    }

    const structural = structuralOwners(projectRoot, manifest, registries)
    let mutated = false
    const lines: string[] = []
    for (const raw of paths) {
        const rel = normalize(projectRoot, raw)
        const features = featuresForPath(manifest, rel)
        if (features.length === 0) {
            throw new CLIError(
                ErrorCode.UNKNOWN_FEATURE,
                `${rel} is not tracked by any feature.`,
            )
        }
        const shell = structural.get(rel)
        if (shell) {
            throw new CLIError(
                ErrorCode.UNSUPPORTED_FEATURE,
                `${rel} is part of the project shell (${shell.join(', ')}), so it stays yours and cannot be disowned. `
                + 'To reset it to the shipped version, run `battlestack pull --overwrite`, which asks before replacing files you own.',
            )
        }
        const owners = features.filter((f) => (f.ownedByUser ?? []).includes(rel))
        if (owners.length === 0) {
            const note = pc.dim(`was not owned (${features.map((f) => f.id).join(', ')}), no change`)
            lines.push(`${ui.sym.warn} ${rel} ${note}`)
            continue
        }
        const abs = path.join(projectRoot, rel)
        if (!(await exists(abs))) {
            throw new CLIError(
                ErrorCode.SCAFFOLD_FAILED,
                `${rel} does not exist on disk; cannot rebase its hash. Restore the file first or remove it from the manifest manually.`,
            )
        }
        const currentHash = await hashFile(abs)
        // Every tracker's baseline moves, or a non-owner's stale hash reads as drift right away.
        for (const feature of features) {
            // A feature that only owns the path no longer ships it; tracking it would let its next update delete the file as obsolete.
            if (rel in feature.files) feature.files[rel] = currentHash
            const list = (feature.ownedByUser ?? []).filter((p) => p !== rel)
            if (list.length > 0) feature.ownedByUser = list
            else delete feature.ownedByUser
        }
        mutated = true
        const tracked = features.some((f) => rel in f.files)
        const after = tracked ? 'baseline hash refreshed' : 'no feature manages it any more'
        const note = pc.dim(`disowned (${owners.map((f) => f.id).join(', ')}); ${after}`)
        lines.push(`${ui.sym.ok} ${rel} ${note}`)
    }

    if (mutated) await persist(projectRoot, manifest)
    ui.section('battlestack disown')
    for (const line of lines) console.log('  ' + line)
    ui.blank()
}

export const restoreReservedMeta: Omit<ReservedCommand, 'run'> = {
    name: 'restore',
    usage: 'battlestack restore <path...>',
    label: 'bring back a declined file (one pull left deleted)',
    group: 'Lifecycle',
}

/** Removes paths from `declinedFiles` and writes them now from each feature that ships them. */
export async function restoreCommand(args: ParsedArgs, _loader: Ora, registries: BattlestackRegistries): Promise<void> {
    const paths = collectPaths(args)
    if (paths.length === 0) {
        throw new CLIError(ErrorCode.SCAFFOLD_FAILED, 'Usage: battlestack restore <path> [path...]')
    }
    const projectRoot = await requireProjectRoot()
    const releaseLock = await acquireProjectLock(projectRoot, 'battlestack restore', { dryRun: args.dryRun })
    try {
        await restoreLocked(projectRoot, paths, args, registries)
    } finally {
        await releaseLock()
    }
}

async function restoreLocked(projectRoot: string, paths: string[], args: ParsedArgs, registries: BattlestackRegistries): Promise<void> {
    const manifest = await readManifest(projectRoot, registries)
    if (!manifest) {
        throw new CLIError(ErrorCode.SCAFFOLD_FAILED, `No manifest at ${projectRoot}/.battlestack/manifest.json`)
    }

    const targets = new Set<string>()
    const decliners = new Set<InstalledFeatureRecord>()
    for (const raw of paths) {
        const rel = normalize(projectRoot, raw)
        const records = manifest.features.filter((f) => (f.declinedFiles ?? []).some((d) => toPosixRel(d) === rel))
        if (records.length === 0) {
            throw new CLIError(ErrorCode.UNKNOWN_FEATURE, `${rel} is not declined by any feature.`)
        }
        targets.add(rel)
        for (const record of records) decliners.add(record)
    }
    if (args.dryRun) {
        ui.info(`dry-run: would restore ${[...targets].join(', ')}`)
        return
    }
    for (const record of decliners) {
        const left = (record.declinedFiles ?? []).filter((d) => !targets.has(toPosixRel(d)))
        if (left.length > 0) record.declinedFiles = left
        else delete record.declinedFiles
    }
    await persist(projectRoot, manifest)

    // Only a feature at its recorded version runs here; a stale one writes the file on its next pull.
    const runnable = [...decliners].filter((r) => {
        if (!registries.features.has(r.id)) return false
        const feature = registries.features.get(r.id)
        return feature.version === r.version && feature.upgradable !== false && Boolean(feature.update)
    })
    let ctx: RunContext | undefined
    if (runnable.length > 0) {
        ctx = buildRunContext({
            projectDir: projectRoot,
            manifest,
            debug: args.debug,
            state: { [UPDATING_STATE_KEY]: true, [RESTORE_ONLY_STATE_KEY]: targets },
        }, registries)
        for (const f of manifest.features) {
            if (!registries.features.has(f.id)) continue
            const bare = registries.features.get(f.id).id
            ctx.state[`files:${bare}`] = { ...f.files }
            if (f.ownedByUser) ctx.state[`owned:${bare}`] = [...f.ownedByUser]
            if (f.stagedFiles) ctx.state[`staged:${bare}`] = { ...f.stagedFiles }
            if (f.declinedFiles) ctx.state[`declined:${bare}`] = [...f.declinedFiles]
        }
        for (const record of runnable) {
            await registries.features.get(record.id).update!(ctx, record)
        }
        // Versions stay as recorded: only the restored files' hashes change.
        for (const f of manifest.features) {
            if (!registries.features.has(f.id)) continue
            const bare = registries.features.get(f.id).id
            const files = ctx.state[`files:${bare}`] as Record<string, string> | undefined
            if (files) f.files = files
            const staged = ctx.state[`staged:${bare}`] as Record<string, string> | undefined
            if (staged && Object.keys(staged).length > 0) f.stagedFiles = staged
        }
        await persist(projectRoot, manifest)
    }

    const staged = new Set(ctx ? updateLedger(ctx).staged : [])
    ui.section('battlestack restore')
    for (const rel of targets) {
        if (staged.has(rel)) {
            console.log(`  ${ui.sym.warn} ${rel} ${pc.dim(`already on disk and different; the shipped version is in .battlestack/pull/${rel}.new`)}`)
        } else if (await exists(path.join(projectRoot, rel))) {
            console.log(`  ${ui.sym.ok} ${rel} ${pc.dim('restored')}`)
        } else {
            console.log(`  ${ui.sym.warn} ${rel} ${pc.dim('no longer declined; the next `battlestack pull` that updates its feature writes it')}`)
        }
    }
    ui.blank()
}

function collectPaths(args: ParsedArgs): string[] {
    return args.positionals.slice(1)
}

function suggest(manifest: ProjectManifest, target: string): string[] {
    const all: string[] = []
    for (const f of manifest.features) all.push(...Object.keys(f.files), ...(f.ownedByUser ?? []))
    const lower = target.toLowerCase()
    return [...new Set(all)]
        .filter((p) => p.toLowerCase().includes(lower) || lower.includes(path.basename(p).toLowerCase()))
        .slice(0, 5)
}

async function requireProjectRoot(): Promise<string> {
    const root = await findProjectRoot(process.cwd())
    if (!root) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'Not inside a battlestack project (no .battlestack/manifest.json found).',
        )
    }
    return root
}
