import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { hasMergeMarkers, ownedAnywhere, reconcilePostFormat, snapshotTrackedHashes, toPosixRel, updateLedger, type BattlestackRegistries, type ProjectManifest, type RunContext } from '@battlestack/core'
import { formatProject } from '@battlestack/preset-nuxt4'

/**
 * Runs `eslint --fix` over the project and re-records tracked files that were pristine before it.
 * Returns the files it left out because they hold conflict markers.
 */
export async function formatAndReconcile(
    ctx: RunContext,
    manifest: ProjectManifest,
    registries: BattlestackRegistries,
): Promise<string[]> {
    // Keyed bare: `record.id` is the manifest fqid, but state maps (and `reconcilePostFormat`'s
    // writes, which `writeManifest` reads back) key on the bare feature id.
    const tracked = manifest.features
        .filter((record) => registries.features.has(record.id))
        .map((record) => {
            const bareId = registries.features.get(record.id).id
            return {
                featureId: bareId,
                recorded: (ctx.state[`files:${bareId}`] as Record<string, string>) ?? record.files,
                owned: new Set(record.ownedByUser ?? []),
            }
        })
    const preHashes = await snapshotTrackedHashes(ctx, tracked)
    const owned = await snapshotOwned(ctx, manifest)
    const conflicted = await snapshotConflicted(ctx, tracked.flatMap((f) => Object.keys(f.recorded)))
    await formatProject(ctx, { exclude: [...conflicted.keys()] })
    // eslint runs over the whole project, so an owned or conflicted file gets its own bytes back.
    for (const [rel, bytes] of [...owned, ...conflicted]) {
        const abs = path.join(ctx.projectDir, rel)
        const now = await readFile(abs).catch(() => null)
        if (now && !now.equals(bytes)) await writeFile(abs, bytes)
    }
    await reconcilePostFormat(ctx, tracked, preHashes)
    return [...conflicted.keys()]
}

/** This run's conflicts, plus any tracked file still holding markers from an earlier run. */
async function snapshotConflicted(ctx: RunContext, trackedRels: string[]): Promise<Map<string, Buffer>> {
    const out = new Map<string, Buffer>()
    const known = new Set(updateLedger(ctx).conflicts.map(toPosixRel))
    for (const rel of new Set([...known, ...trackedRels.map(toPosixRel)])) {
        const bytes = await readFile(path.join(ctx.projectDir, rel)).catch(() => null)
        if (bytes && (known.has(rel) || hasMergeMarkers(bytes.toString('utf8')))) out.set(rel, bytes)
    }
    return out
}

async function snapshotOwned(ctx: RunContext, manifest: ProjectManifest): Promise<Map<string, Buffer>> {
    const out = new Map<string, Buffer>()
    if (ctx.state.overwrite === true) return out
    const rels = new Set([...ownedAnywhere(ctx), ...manifest.features.flatMap((f) => (f.ownedByUser ?? []).map(toPosixRel))])
    for (const rel of rels) {
        const bytes = await readFile(path.join(ctx.projectDir, rel)).catch(() => null)
        if (bytes) out.set(rel, bytes)
    }
    return out
}
