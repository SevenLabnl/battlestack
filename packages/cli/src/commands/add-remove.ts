import path from 'node:path'
import { readFile, rm, writeFile } from 'node:fs/promises'
import type { Ora } from 'ora'
import {
    acquireProjectLock,
    classifyFileState,
    CLIError,
    describeRequirements,
    ErrorCode,
    exists,
    findProjectRoot,
    installArgs,
    readJson,
    readManifest,
    queueObsoleteDeletions,
    recordOwned,
    removeQueuedObsoleteFiles,
    run,
    ownedPaths,
    toPosixRel,
    MANIFEST_PATH,
    writeJson,
    writeManifest,
    type BattlestackRegistries,
    type EnvVar,
    type Feature,
    type PackageManager,
    type ParsedArgs,
    type ReservedCommand,
    type RunContext,
    resolveProjectName,
    templatesOffering,
    unmetRequirements,
    UPDATING_STATE_KEY,
    updateLedger,
    type InstalledFeatureRecord,
    type ProjectManifest,
    type Registered,
    type Template,
} from '@battlestack/core'
import { applyEnv, collectEnvForFeature, dropRetiredDeps } from '@battlestack/preset-nuxt4'
import { ui } from '@battlestack/tui'
import { formatAndReconcile } from './format-project.js'
import { semverLt } from './self-update.js'
import { agentNote, needsAttention, NEEDS_ATTENTION_EXIT_CODE, renderReport, REPORT_PATH, updateCommandFor, writeReport, type PullSummary } from './pull-safety.js'

/** Static metadata only. `run` is built per-dispatch in `project.ts`. */
export const addReservedMeta: Omit<ReservedCommand, 'run'> = {
    name: 'add',
    usage: 'battlestack add <feature>',
    label: 'enable an optional feature',
    group: 'Lifecycle',
}

export const removeReservedMeta: Omit<ReservedCommand, 'run'> = {
    name: 'remove',
    usage: 'battlestack remove <feature>',
    label: 'disable a feature',
    group: 'Lifecycle',
    helpExtra: [
        ['battlestack remove <feature> --force', 'remove a feature whose plugin is not loaded, even when another installed feature requires it'],
    ],
}

export async function addCommand(args: ParsedArgs, loader: Ora, registries: BattlestackRegistries): Promise<void> {
    const requested = args.projectName
    if (!requested) {
        if (args.help) {
            await printAddHelp(registries)
            return
        }
        throw new CLIError(ErrorCode.UNKNOWN_FEATURE, 'Usage: battlestack add <feature-id>')
    }
    if (args.help) {
        await printAddHelp(registries)
        return
    }

    const projectRoot = await requireProjectRoot()
    const manifest = await readManifest(projectRoot, registries)
    if (!manifest) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `No manifest at ${projectRoot}/.battlestack/manifest.json`,
        )
    }

    const template = registries.templates.get(manifest.template)
    // `requested` is resolved first: everything below compares fqids.
    if (!registries.features.has(requested)) {
        throw new CLIError(
            ErrorCode.UNKNOWN_FEATURE,
            `Unknown feature: ${requested}. `
            + `Optional features for "${template.id}": ${suggestable(manifest, template, registries)}`,
        )
    }
    const newFeature = registries.features.get(requested)
    const fqid = newFeature.fqid
    const bareStateId = newFeature.id

    if (manifest.features.some((f) => f.id === fqid)) {
        ui.skip(`${fqid} already installed`)
        return
    }

    const framework = registries.frameworks.get(manifest.framework)

    const unmet = frameworkBlocker(newFeature, framework) ? null : requirementBlocker(newFeature, manifest, template, registries)
    if (unmet) throw new CLIError(ErrorCode.MISSING_REQUIREMENT, unmet)
    const blocker = addBlocker(newFeature, template, framework)
    if (blocker) {
        throw new CLIError(
            ErrorCode.UNSUPPORTED_FEATURE,
            `${blocker} Addable now: ${suggestable(manifest, template, registries)}`,
        )
    }

    const untouched = keepRecordedVersions(manifest, registries)
    const pm = manifest.packageManager as PackageManager
    const fullEnabled = [...manifest.features.map((f) => f.id), fqid]
    const ctx = buildCtx(projectRoot, manifest, fullEnabled, pm, args, registries)
    // Pre-primed so writeManifest preserves existing entries, and the writers skip owned paths. Keyed bare.
    for (const f of manifest.features) {
        if (!registries.features.has(f.id)) continue
        const bare = registries.features.get(f.id).id
        ctx.state[`files:${bare}`] = { ...f.files }
        if (f.ownedByUser) ctx.state[`owned:${bare}`] = [...f.ownedByUser]
        if (f.declinedFiles) ctx.state[`declined:${bare}`] = [...f.declinedFiles]
    }

    ui.section(`Add ${fqid}`)
    ui.dim(projectRoot)

    if (args.dryRun) {
        ui.info(`dry-run: would run ${fqid}.execute() and update manifest`)
        return
    }

    // Rollback covers only files this run created, tracked in `created:<id>`.
    try {
        await newFeature.execute(ctx)
        if (newFeature.structuralFiles) {
            for (const rel of newFeature.structuralFiles(ctx)) {
                recordOwned(ctx, bareStateId, rel)
            }
        }
    } catch (err) {
        await rollbackNewFiles(ctx, bareStateId)
        loader.fail(`${fqid} failed`)
        throw err
    }

    await mergeAndInstallDeps(ctx, newFeature, pm)

    const envDiff = await applyEnv(ctx, { appendToExample: true })

    const filesFromState
        = (ctx.state[`files:${bareStateId}`] as Record<string, string> | undefined) ?? {}
    manifest.features.push({
        id: fqid,
        version: newFeature.version,
        files: filesFromState,
    })
    manifest.updatedAt = new Date().toISOString()
    ctx.enabledFeatures = new Set(manifest.features.map((f) => f.id))
    // Adding clears any prior opt-out.
    ctx.state.optedOut = (manifest.optedOut ?? []).filter((id) => id !== fqid)
    const docsBackups = await refreshDocs(ctx, manifest, registries)
    if (args.format) await formatAndReconcile(ctx, manifest, registries)
    await writeManifest(ctx, { failed: untouched })

    ui.blank()
    const ledger = updateLedger(ctx)
    const leftover: PullSummary = {
        merged: ledger.merged, conflicts: ledger.conflicts, staged: ledger.staged,
        backups: docsBackups, unmanaged: [], restored: [], added: [], orphans: [], actions: ledger.actions, repairs: [],
    }
    if (needsAttention(leftover)) {
        const reportPath = await writeAddReport(projectRoot, fqid, leftover)
        const files = ledger.conflicts.length + ledger.staged.length
        ui.warn(files > 0 ? `Added ${fqid}, merging into ${files} existing file(s) that need a look` : `Added ${fqid}, with steps left`)
        ui.dim(`  Next steps: ${reportPath}`)
        const note = agentNote(leftover)
        if (note) ui.plain(`  ${note}`)
        process.exitCode = NEEDS_ATTENTION_EXIT_CODE
    } else {
        ui.ok(`Added ${fqid}`)
    }

    if (envDiff.newKeys.length > 0) {
        ui.blank()
        ui.warn('Verify these new env keys in .env')
        for (const k of envDiff.newKeys) ui.bullet(k)
        ui.dim('  Factory values were generated. Replace placeholders before running.')
    }
    if (envDiff.valueChanged.length > 0) {
        ui.blank()
        ui.warn('Consider updating these existing env keys')
        for (const c of envDiff.valueChanged) {
            const current = ui.color.dim(`(currently: ${c.current})`)
            ui.bullet(`${c.key}=${c.recommended}  ${current}`)
        }
        ui.dim('  .env was not modified; update manually to adopt the new defaults.')
    }
    ui.blank()
}

/** Puts add's leftovers above an earlier report, so a pull's unfinished items stay listed, replacing this feature's own earlier block. */
async function writeAddReport(projectRoot: string, fqid: string, leftover: PullSummary, command: 'add' | 'remove' = 'add'): Promise<string> {
    const dest = path.join(projectRoot, REPORT_PATH)
    if (!(await exists(dest))) return writeReport(projectRoot, leftover)
    const rendered = renderReport(leftover)
    const sections = rendered.slice(rendered.indexOf('\n## ') + 1)
    const intro = `${command === 'add' ? 'Adding' : 'Removing'} ${fqid} left work to finish. The report of an earlier run follows it.`
    const header = `# battlestack ${command} ${fqid}`
    // Sections are `## `, so each `# ` line starts the block of one run.
    const blocks = (await readFile(dest, 'utf8')).split(/^(?=# )/m)
    const prior = blocks.filter((b) => b.split(/\r?\n/, 1)[0] !== header).join('')
    await writeFile(dest, [header, '', intro, '', sections, prior].join('\n'))
    return REPORT_PATH
}

export async function removeCommand(args: ParsedArgs, _loader: Ora, registries: BattlestackRegistries): Promise<void> {
    const requested = args.projectName
    if (!requested) {
        throw new CLIError(ErrorCode.UNKNOWN_FEATURE, 'Usage: battlestack remove <feature-id>')
    }

    const projectRoot = await requireProjectRoot()
    const releaseLock = await acquireProjectLock(projectRoot, 'battlestack remove', { dryRun: args.dryRun })
    try {
        await removeLocked(args, registries, requested, projectRoot)
    } finally {
        await releaseLock()
    }
}

/** The ids of installed, loaded features whose `requires` names `featureId` or an id it `provides`. */
function dependentsOf(manifest: ProjectManifest, featureId: string, registries: BattlestackRegistries): string[] {
    // `requires` and `provides` hold bare ids: an fqid without its namespace segment.
    const bare = featureId.split(':').slice(-2).join(':')
    const names = new Set([bare, featureId])
    if (registries.features.has(featureId)) {
        for (const p of registries.features.get(featureId).provides ?? []) names.add(p)
    }
    return manifest.features
        .filter((f) => f.id !== featureId && registries.features.has(f.id))
        .filter((f) => (registries.features.get(f.id).requires ?? []).some((r) => names.has(r)))
        .map((f) => f.id)
}

/** Gives the paths `record` owns but does not track to the features that track them, so the ownership outlives it. */
function handOverOwnership(manifest: ProjectManifest, record: InstalledFeatureRecord): InstalledFeatureRecord[] {
    const tracked = new Set(Object.keys(record.files).map(toPosixRel))
    const receivers = new Set<InstalledFeatureRecord>()
    for (const rel of record.ownedByUser ?? []) {
        const posix = toPosixRel(rel)
        if (tracked.has(posix)) continue
        for (const other of manifest.features) {
            if (other === record || !Object.keys(other.files).some((k) => toPosixRel(k) === posix)) continue
            const owned = other.ownedByUser ?? []
            if (owned.some((o) => toPosixRel(o) === posix)) continue
            other.ownedByUser = [...owned, rel]
            receivers.add(other)
        }
    }
    return [...receivers]
}

/** Per other installed feature, the rels of `record` it tracks too. */
function sharedFiles(manifest: ProjectManifest, record: InstalledFeatureRecord): Map<string, string[]> {
    const sharers = new Map<string, string[]>()
    for (const other of manifest.features) {
        if (other.id === record.id) continue
        const theirs = new Set(Object.keys(other.files).map(toPosixRel))
        const rels = Object.keys(record.files).filter((rel) => theirs.has(toPosixRel(rel)))
        if (rels.length > 0) sharers.set(other.id, rels)
    }
    return sharers
}

/**
 * Reruns `update()` of each feature that shares a file with the removed one, so it writes its
 * own version through the drift check: a pristine file is replaced, an edited one merged.
 */
async function handBackSharedFiles(
    ctx: RunContext,
    manifest: ProjectManifest,
    sharers: Map<string, string[]>,
    registries: BattlestackRegistries,
): Promise<{ ran: Set<string>, unrestored: string[], unmanaged: string[] }> {
    const ran = new Set<string>()
    const restorable = new Set<string>()
    if (sharers.size > 0) queueObsoleteDeletions(ctx)
    for (const record of manifest.features) {
        if (!sharers.has(record.id) || !registries.features.has(record.id)) continue
        const feature = registries.features.get(record.id)
        // An older version on this machine would downgrade the file; `keepRecordedVersions` says to update it.
        if (!feature.update || feature.upgradable === false || semverLt(feature.version, record.version)) continue
        if (record.stagedFiles) ctx.state[`staged:${feature.id}`] = { ...record.stagedFiles }
        await feature.update(ctx, record)
        if (feature.structuralFiles) {
            for (const rel of feature.structuralFiles(ctx)) recordOwned(ctx, feature.id, rel)
        }
        ran.add(record.id)
        for (const rel of sharers.get(record.id)!) restorable.add(toPosixRel(rel))
    }
    const obsolete = sharers.size > 0 ? await removeQueuedObsoleteFiles(ctx) : { removed: [], unmanaged: [] }
    const unrestored = [...new Set([...sharers.values()].flat().map(toPosixRel))].filter((rel) => !restorable.has(rel))
    return { ran, unrestored, unmanaged: obsolete.unmanaged }
}

async function removeLocked(args: ParsedArgs, registries: BattlestackRegistries, requested: string, projectRoot: string): Promise<void> {
    const manifest = await readManifest(projectRoot, registries)
    if (!manifest) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `No manifest at ${projectRoot}/.battlestack/manifest.json`,
        )
    }

    // Resolved up front, as `optedOut` is compared against fqid lists. Unknown ids stay as-is.
    const featureId = registries.features.has(requested)
        ? registries.features.get(requested).fqid
        : requested

    const record = manifest.features.find((f) => f.id === featureId)
    if (!record) {
        throw new CLIError(
            ErrorCode.UNSUPPORTED_FEATURE,
            `Feature is not installed: ${featureId}`,
        )
    }

    // No plugin to ask which files are safe to delete, so only the record goes.
    if (!registries.features.has(featureId)) {
        const required = registries.templates.has(manifest.template)
            && registries.templates.get(manifest.template).requiredFeatures.includes(featureId)
        const dependents = dependentsOf(manifest, featureId, registries)
        if ((required || dependents.length > 0) && !args.force) {
            const why = required
                ? `it is a required feature of template "${manifest.template}"`
                : `${dependents.join(', ')} require${dependents.length === 1 ? 's' : ''} it`
            throw new CLIError(
                ErrorCode.UNSUPPORTED_FEATURE,
                `Not removing ${featureId}: ${why}. Pass --force to drop its record anyway.`,
            )
        }
        if (args.dryRun) {
            ui.info(`dry-run: would drop the record of ${featureId} and leave its files on disk`)
            return
        }
        handOverOwnership(manifest, record)
        manifest.features = manifest.features.filter((f) => f.id !== featureId)
        manifest.optedOut = [...new Set([...(manifest.optedOut ?? []), featureId])]
        manifest.updatedAt = new Date().toISOString()
        await writeJson(path.join(projectRoot, MANIFEST_PATH), manifest)
        ui.ok(`Dropped the record of ${featureId}, whose plugin is not loaded.`)
        ui.dim(`  Its ${Object.keys(record.files).length} file(s) stay on disk and are no longer managed.`)
        return
    }

    const template = registries.templates.get(manifest.template)
    const isRequired = template.requiredFeatures.includes(featureId)

    // A file another feature also tracks stays: that feature writes its own version back below.
    const sharers = sharedFiles(manifest, record)
    const shared = new Set([...sharers.values()].flat().map(toPosixRel))

    // pristine → delete, drifted → leave. Owned files are skipped.
    const pristine: string[] = []
    const drifted: string[] = []
    const ownedSet = ownedPaths(manifest)
    for (const [rel, recordedHash] of Object.entries(record.files)) {
        if (shared.has(toPosixRel(rel))) continue
        const abs = path.join(projectRoot, rel)
        const state = await classifyFileState(abs, recordedHash, ownedSet.has(toPosixRel(rel)))
        if (state === 'pristine' || state === 'missing') pristine.push(rel)
        else if (state === 'drifted') drifted.push(rel)
    }

    if (isRequired) {
        ui.warn(
            `"${featureId}" is a required feature for template "${template.id}". `
            + `Removing it may break the build until you bring it back with \`battlestack add ${featureId}\` `
            + `or switch templates. \`battlestack pull\` will NOT restore it once removed.`,
        )
    }

    for (const id of dependentsOf(manifest, featureId, registries)) {
        const dependent = registries.features.get(id)
        const [why] = describeRequirements(unmetRequirements(dependent, new Set(manifest.features.map((f) => f.id).filter((f) => f !== featureId)), registries))
        ui.warn(`${why ?? `${dependent.label} needs ${featureId}`}. It stays installed, but parts of it may stop working. To remove it too: \`battlestack remove ${id}\``)
    }

    if (args.dryRun) {
        ui.info(`dry-run: would delete ${pristine.length} pristine file(s)`)
        for (const rel of pristine) ui.dim(`  ${rel}`)
        if (drifted.length > 0) {
            ui.info(`would leave ${drifted.length} drifted file(s) for manual cleanup`)
            for (const rel of drifted) ui.dim(`  ${rel}`)
        }
        for (const [other, rels] of sharers) {
            ui.info(`would hand ${rels.length} shared file(s) back to ${other}`)
            for (const rel of rels) ui.dim(`  ${rel}`)
        }
        ui.dim(`  would record "${featureId}" as opted-out so \`battlestack pull\` leaves it gone`)
        return
    }

    let deleted = 0
    for (const rel of pristine) {
        const dest = path.join(projectRoot, rel)
        try {
            await rm(dest, { force: true })
            deleted++
        } catch (err) {
            ui.warn(`could not remove ${rel}: ${(err as Error).message}`)
        }
        await rm(`${dest}.battlestack.new`, { force: true })
        await rm(`${dest}.battlestack.patch`, { force: true })
    }

    const pm = manifest.packageManager as PackageManager
    const ctxForDeps = buildCtx(
        projectRoot,
        manifest,
        manifest.features.map((f) => f.id),
        pm,
        args,
        registries,
    )
    const removedOnly = computeRemovedOnlyDeps(ctxForDeps, featureId, registries)
    await stripDepsAndInstall(ctxForDeps, removedOnly, pm)

    handOverOwnership(manifest, record)
    manifest.features = manifest.features.filter((f) => f.id !== featureId)
    manifest.updatedAt = new Date().toISOString()
    const ctx = buildCtx(
        projectRoot,
        manifest,
        manifest.features.map((f) => f.id),
        pm,
        args,
        registries,
    )
    // Keyed bare, as `writeManifest` reads the state bag back by bare id.
    // Every feature's ownership, not only the receivers': the hand-back below must not write an owned path.
    for (const f of manifest.features) {
        if (!registries.features.has(f.id)) continue
        const bare = registries.features.get(f.id).id
        ctx.state[`files:${bare}`] = { ...f.files }
        if (f.ownedByUser?.length) ctx.state[`owned:${bare}`] = [...f.ownedByUser]
        if (f.declinedFiles?.length) ctx.state[`declined:${bare}`] = [...f.declinedFiles]
    }
    ctx.state.optedOut = [...new Set([...(manifest.optedOut ?? []), featureId])]
    // Files are already gone, so a failing hook must not abort before the manifest is written.
    try {
        await registries.features.get(featureId).remove?.(ctx)
    } catch (err) {
        ui.warn(`${featureId}: could not undo its config changes: ${(err as Error).message}`)
    }
    const handBack = await handBackSharedFiles(ctx, manifest, sharers, registries)
    if (handBack.ran.size > 0 && args.format) await formatAndReconcile(ctx, manifest, registries)
    const docsBackups = await refreshDocs(ctx, manifest, registries)
    await writeManifest(ctx, { failed: keepRecordedVersions(manifest, registries) })

    ui.blank()
    ui.ok(
        `Removed ${featureId} (${deleted} file(s) deleted`
        + (drifted.length ? `, ${drifted.length} drifted left in place` : '')
        + ')',
    )
    ui.dim(`  opted out, so \`battlestack pull\` will not restore it. Re-enable with \`battlestack add ${featureId}\`.`)

    if (docsBackups.length > 0) {
        ui.blank()
        ui.warn('Regenerated docs had local edits, kept as backups')
        for (const rel of docsBackups) ui.bullet(rel)
    }

    if (drifted.length > 0) {
        ui.blank()
        ui.warn('Drifted files left for manual cleanup')
        for (const rel of drifted) ui.bullet(rel)
    }

    if (handBack.unrestored.length > 0) {
        ui.blank()
        ui.warn('Shared files left with the removed feature\'s content: no loaded feature can write its own version')
        for (const rel of handBack.unrestored) ui.bullet(rel)
    }
    const ledger = updateLedger(ctx)
    const leftover: PullSummary = {
        merged: ledger.merged, conflicts: ledger.conflicts, staged: ledger.staged,
        backups: [], unmanaged: handBack.unmanaged, restored: [], added: [], orphans: [], actions: ledger.actions, repairs: [],
    }
    if (needsAttention(leftover)) {
        const reportPath = await writeAddReport(projectRoot, featureId, leftover, 'remove')
        ui.blank()
        ui.warn(`Shared files need a look: ${ledger.conflicts.length} with conflicts, ${ledger.staged.length} staged`)
        ui.dim(`  Next steps: ${reportPath}`)
        process.exitCode = NEEDS_ATTENTION_EXIT_CODE
    }

    const staleKeys = computeStaleEnvKeys(ctx, featureId)
    if (staleKeys.length > 0) {
        ui.blank()
        ui.warn('Consider removing these stale env keys from .env')
        for (const k of staleKeys) ui.bullet(k)
        ui.dim('  .env was not modified; remove manually if you want them gone.')
    }
    ui.blank()
}

/**
 * `add` and `remove` update no installed feature, so each keeps its recorded version: a lower one would
 * let a later pull downgrade it, a higher one would hide its pending update. Warns about the older ones.
 */
function keepRecordedVersions(manifest: ProjectManifest, registries: BattlestackRegistries): Set<string> {
    for (const record of manifest.features) {
        if (!registries.features.has(record.id)) continue
        const feature = registries.features.get(record.id)
        if (!semverLt(feature.version, record.version)) continue
        ui.warn(
            `${feature.label}: the project has ${record.version}, but this machine has ${feature.version}. `
            + `Its record is kept. Run ${updateCommandFor(feature)} to update this machine`,
        )
    }
    return new Set(manifest.features.map((f) => f.id))
}

// The feature that writes what `collectDocs` contributes; `pull` reaches it only on its own version bump.
const DOCS_WRITER = 'nuxt4:docs'

/** Regenerates the `collectDocs` output for the current feature set, as `pull` does. Returns the backups of edited docs. */
async function refreshDocs(ctx: RunContext, manifest: ProjectManifest, registries: BattlestackRegistries): Promise<string[]> {
    if (!registries.features.has(DOCS_WRITER)) return []
    const writer = registries.features.get(DOCS_WRITER)
    const record = manifest.features.find((f) => f.id === writer.fqid)
    if (!record || !writer.update || writer.upgradable === false) return []
    // An older writer would downgrade the docs; `keepRecordedVersions` already said to update it.
    if (semverLt(writer.version, record.version)) return []
    // Orphan records are left out, as `pull` does; `state` stays shared so the writes reach the manifest.
    const docsCtx = { ...ctx, enabledFeatures: new Set([...ctx.enabledFeatures].filter((id) => registries.features.has(id))) }
    const owned = new Set([...(record.ownedByUser ?? []), ...(writer.structuralFiles?.(docsCtx) ?? [])])
    try {
        const report = await writer.update(docsCtx, { ...record, ownedByUser: [...owned] })
        for (const note of report.notes) ui.dim(`  ${writer.fqid}: ${note}`)
        return report.backups ?? []
    } catch (err) {
        ui.warn(`${writer.fqid}: could not regenerate the docs, run \`battlestack pull --force\`: ${(err as Error).message}`)
        return []
    }
}

/** Ids this project could actually `add`: registered, uninstalled, and unblocked. */
function suggestable(
    manifest: { features: Array<{ id: string }>, framework: string },
    template: { id: string, optionalFeatures: string[], requiredFeatures: string[] },
    registries: BattlestackRegistries,
): string {
    const framework = registries.frameworks.get(manifest.framework)
    const installed = new Set(manifest.features.map((f) => f.id))
    const ids = template.optionalFeatures.filter((id) =>
        !installed.has(id)
        && registries.features.has(id)
        && addBlocker(registries.features.get(id), template, framework) === null
        && unmetRequirements(registries.features.get(id), installed, registries).length === 0,
    )
    return ids.join(', ') || '(none)'
}

/** Why `feature` cannot be added before the features it needs, and how to get those here; `null` when it has them all. */
function requirementBlocker(
    feature: Registered<Feature>,
    manifest: ProjectManifest,
    template: Template,
    registries: BattlestackRegistries,
): string | null {
    const unmet = unmetRequirements(feature, new Set(manifest.features.map((f) => f.id)), registries)
    if (unmet.length === 0) return null
    const needed = [...unmet.map((u) => u.id), feature.fqid]
    const why = [
        `${feature.label} (${feature.fqid}) cannot be added yet, because this project does not have what it builds on:`,
        ...describeRequirements(unmet).map((line) => `  - ${line}`),
        '',
    ]
    const offered = new Set([...template.requiredFeatures, ...template.optionalFeatures])
    if (needed.every((id) => offered.has(id))) {
        return [...why, 'Add them in this order:', ...needed.map((id) => `  battlestack add ${id}`)].join('\n')
    }
    const others = templatesOffering(needed, template.framework, registries).filter((t) => t.id !== template.id)
    const missing = needed.filter((id) => !offered.has(id)).join(', ')
    const lead = `The "${template.id}" template this project uses does not offer ${missing}.`
    if (others.length === 0) return [...why, `${lead} No loaded template does.`].join('\n')
    return [
        ...why,
        `${lead} These templates do: ${others.map((t) => t.id).join(', ')}.`,
        'Features outside the project\'s own template cannot be added later, so start the project from one that has them:',
        `  battlestack <project-name> ${others[0]!.id} --features ${feature.fqid}`,
    ].join('\n')
}

/** The message explaining why `feature` does not work with `framework`, or `null` if it does. */
function frameworkBlocker(feature: Feature, framework: { id: string, supportedFeatures: string[] }): string | null {
    const fqid = 'fqid' in feature ? String(feature.fqid) : feature.id
    // `Feature.frameworks` holds bare framework ids.
    if (feature.frameworks && !feature.frameworks.includes(framework.id)) {
        return `Feature "${fqid}" is not supported by framework "${framework.id}".`
    }
    if (!framework.supportedFeatures.includes(fqid)) {
        return `Feature "${fqid}" is not advertised by framework "${framework.id}". `
            + `Available: ${framework.supportedFeatures.join(', ') || '(none)'}`
    }
    return null
}

/** The message explaining why `feature` cannot be added here, or `null` if it can. */
function addBlocker(
    feature: Feature,
    template: { id: string, optionalFeatures: string[], requiredFeatures: string[] },
    framework: { id: string, supportedFeatures: string[] },
): string | null {
    const blocker = frameworkBlocker(feature, framework)
    if (blocker) return blocker
    const fqid = 'fqid' in feature ? String(feature.fqid) : feature.id
    if (!template.optionalFeatures.includes(fqid) && !template.requiredFeatures.includes(fqid)) {
        return `Feature "${fqid}" is not optional for template "${template.id}". `
            + `Optional features: ${template.optionalFeatures.join(', ') || '(none)'}`
    }
    return null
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

function buildCtx(
    projectRoot: string,
    manifest: Pick<ProjectManifest, 'framework' | 'template' | 'projectName'>,
    enabled: string[],
    pm: PackageManager,
    args: ParsedArgs,
    registries: BattlestackRegistries,
): RunContext {
    return {
        projectName: resolveProjectName(projectRoot, manifest),
        projectDir: projectRoot,
        framework: registries.frameworks.get(manifest.framework),
        template: registries.templates.get(manifest.template),
        enabledFeatures: new Set(enabled),
        state: { packageManager: pm, skipInstall: args.skipInstall, [UPDATING_STATE_KEY]: !args.dryRun },
        debug: args.debug,
        dryRun: args.dryRun,
        registries,
    }
}

async function rollbackNewFiles(ctx: RunContext, featureId: string): Promise<void> {
    const created = (ctx.state[`created:${featureId}`] as Set<string> | undefined) ?? new Set()
    for (const rel of created) {
        const abs = path.join(ctx.projectDir, rel)
        try {
            await rm(abs, { force: true })
        } catch (err) {
            ui.warn(`rollback: could not remove ${rel}: ${(err as Error).message}`)
        }
    }
}

async function mergeAndInstallDeps(
    ctx: RunContext,
    newFeature: Feature,
    pm: PackageManager,
): Promise<void> {
    const deps = newFeature.collectDeps?.(ctx)
    const prod = new Map<string, string>()
    const dev = new Map<string, string>()
    for (const d of deps?.prod ?? []) {
        const [name, version] = splitSpec(d)
        prod.set(name, version)
    }
    for (const d of deps?.dev ?? []) {
        const [name, version] = splitSpec(d)
        dev.set(name, version)
    }
    if (prod.size === 0 && dev.size === 0) return

    const pkgPath = path.join(ctx.projectDir, 'package.json')
    const pkg = await readJson<Record<string, unknown>>(pkgPath)
    const existingProd = (pkg.dependencies as Record<string, string>) ?? {}
    const existingDev = (pkg.devDependencies as Record<string, string>) ?? {}

    pkg.dependencies = { ...existingProd, ...Object.fromEntries(prod) }
    pkg.devDependencies = { ...existingDev, ...Object.fromEntries(dev) }
    await writeJson(pkgPath, pkg)

    if (ctx.state.skipInstall) return
    await run(pm, installArgs(pm), { cwd: ctx.projectDir, inherit: ctx.debug })
}

interface RemovedDeps {
    prod: string[]
    dev: string[]
    /** Leave only while they still match a retired spec, like on `pull`. */
    retired: Map<string, Set<string>>
    kept: Set<string>
}

function computeRemovedOnlyDeps(
    ctx: RunContext,
    removedId: string,
    registries: BattlestackRegistries,
): RemovedDeps {
    const retired = new Map<string, Set<string>>()
    if (!registries.features.has(removedId)) return { prod: [], dev: [], retired, kept: new Set() }
    const removed = registries.features.get(removedId)
    const removedDeps = removed.collectDeps?.(ctx) ?? {}
    const removedProd = new Set<string>()
    const removedDev = new Set<string>()
    for (const d of removedDeps.prod ?? []) removedProd.add(splitSpec(d)[0])
    for (const d of removedDeps.dev ?? []) removedDev.add(splitSpec(d)[0])
    for (const d of removedDeps.retired ?? []) {
        const [name, version] = splitSpec(d)
        retired.set(name, (retired.get(name) ?? new Set<string>()).add(version))
    }

    const keptProd = new Set<string>()
    const keptDev = new Set<string>()
    for (const id of ctx.enabledFeatures) {
        if (id === removedId) continue
        if (!registries.features.has(id)) continue
        const f = registries.features.get(id)
        const d = f.collectDeps?.(ctx) ?? {}
        for (const x of d.prod ?? []) keptProd.add(splitSpec(x)[0])
        for (const x of d.dev ?? []) keptDev.add(splitSpec(x)[0])
    }
    return {
        prod: [...removedProd].filter((p) => !keptProd.has(p)),
        dev: [...removedDev].filter((p) => !keptDev.has(p)),
        retired,
        kept: new Set([...keptProd, ...keptDev]),
    }
}

async function stripDepsAndInstall(
    ctx: RunContext,
    deps: RemovedDeps,
    pm: PackageManager,
): Promise<void> {
    if (deps.prod.length === 0 && deps.dev.length === 0 && deps.retired.size === 0) return

    const pkgPath = path.join(ctx.projectDir, 'package.json')
    if (!(await exists(pkgPath))) return
    const pkg = await readJson<Record<string, unknown>>(pkgPath)
    const prod = (pkg.dependencies as Record<string, string>) ?? {}
    const dev = (pkg.devDependencies as Record<string, string>) ?? {}
    pkg.dependencies = Object.fromEntries(
        Object.entries(prod).filter(([name]) => !deps.prod.includes(name)),
    )
    pkg.devDependencies = Object.fromEntries(
        Object.entries(dev).filter(([name]) => !deps.dev.includes(name)),
    )
    const dropped = dropRetiredDeps(pkg, deps.retired, deps.kept)
    if (deps.prod.length === 0 && deps.dev.length === 0 && dropped.length === 0) return
    await writeJson(pkgPath, pkg)

    if (ctx.state.skipInstall) return
    await run(pm, installArgs(pm), { cwd: ctx.projectDir, inherit: ctx.debug })
}

function computeStaleEnvKeys(ctx: RunContext, removedId: string): string[] {
    const removedKeys = new Set<string>()
    for (const v of collectEnvForFeature(ctx, removedId)) removedKeys.add(v.key)

    const keptKeys = new Set<string>()
    for (const id of ctx.enabledFeatures) {
        if (id === removedId) continue
        const vars: EnvVar[] = collectEnvForFeature(ctx, id)
        for (const v of vars) keptKeys.add(v.key)
    }
    return [...removedKeys].filter((k) => !keptKeys.has(k))
}

function splitSpec(spec: string): [string, string] {
    // An npm alias (`name@npm:pkg@range`) has more than one `@` after the name.
    const aliasAt = spec.indexOf('@npm:')
    if (aliasAt > 0) return [spec.slice(0, aliasAt), spec.slice(aliasAt + 1)]
    const lastAt = spec.lastIndexOf('@')
    if (lastAt > 0) return [spec.slice(0, lastAt), spec.slice(lastAt + 1)]
    return [spec, 'latest']
}

async function printAddHelp(registries: BattlestackRegistries): Promise<void> {
    const projectRoot = await findProjectRoot(process.cwd())
    if (!projectRoot) {
        console.log('Usage: battlestack add <feature-id>\n')
        console.log('(must be run inside a battlestack project)')
        return
    }
    const manifest = await readManifest(projectRoot, registries)
    if (!manifest) {
        console.log('Usage: battlestack add <feature-id>\n(no manifest found)')
        return
    }
    const template = registries.templates.get(manifest.template)
    // Same suggestion source as the error messages.
    const available = suggestable(manifest, template, registries)
        .split(', ')
        .filter((id) => id !== '(none)')

    ui.plain(ui.color.title('battlestack add <feature-id>'))
    ui.dim('Install one optional feature into the current project.')
    const installed = new Set(manifest.features.map((f) => f.id))
    const waiting = template.optionalFeatures
        .filter((id) => !installed.has(id) && !available.includes(id) && registries.features.has(id))
        .map((id) => [id, unmetRequirements(registries.features.get(id), installed, registries)] as const)
        .filter(([, unmet]) => unmet.length > 0)
    if (available.length === 0 && waiting.length === 0) {
        ui.blank()
        ui.dim('No optional features available to add.')
        return
    }
    if (available.length > 0) {
        ui.blank()
        ui.plain(ui.color.title('Available optional features'))
        ui.kv(
            available.map((id) => {
                const feature = registries.features.has(id) ? registries.features.get(id) : null
                return [id, feature?.label ?? id] as [string, string]
            }),
        )
    }
    if (waiting.length > 0) {
        ui.blank()
        ui.plain(ui.color.title('Need another feature first'))
        ui.kv(waiting.map(([id, unmet]) => [id, `needs ${unmet.map((u) => u.id).join(', ')}`] as [string, string]))
    }
    ui.blank()
}
