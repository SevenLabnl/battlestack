import path from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { type Feature } from '@battlestack/core/types/feature.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { type PackageManager } from '@battlestack/core/types/package-manager.js'
import { readJson, writeJson } from '@battlestack/core/utils/fs.js'
import { run } from '@battlestack/core/utils/run.js'
import { ensureWorkspaceMarker, installArgs, lockfileSyncArgs } from '@battlestack/core/utils/package-manager.js'
import { collectSkillSources, installSkills } from '@battlestack/core/utils/skills.js'
import { STAGE } from '@battlestack/core/constants/stages.js'
import * as ui from '@battlestack/tui/ui.js'
import { collectDeclaredDeps, dropRetiredDeps } from '../utils/declared-deps.js'
import { reconcileDependencyBuckets } from '../utils/dependency-buckets.js'

/** Aggregates `collectDeps()` into `package.json`, then installs. Runs on `pull` too. */
export const installFeature: Feature = {
    id: 'shared:install',
    version: '1.2.4',
    label: 'package.json + install',
    stage: STAGE.FINALIZE,

    async execute(ctx) {
        await applyInstall(ctx, { skipInstallIfUnchanged: false })
    },

    async update(ctx, _prev) {
        const notes: string[] = []
        const changed = await applyInstall(ctx, { skipInstallIfUnchanged: true }, notes)
        if (changed) return { written: ['package.json'], skipped: [], notes }
        return { written: [], skipped: [], notes: ['package.json unchanged, install skipped', ...notes] }
    },
}

/**
 * A dependency floor only reaches a transitive copy through dedupe: `nuxt dev` runs the
 * `@nuxt/cli` nested under `nuxt`, which an existing lockfile keeps on its old version.
 */
async function dedupe(pm: PackageManager, ctx: RunContext, notes: string[]): Promise<void> {
    if (pm === 'bun') {
        notes.push('bun has no dedupe: if `nuxt dev` fails, run `bun update @nuxt/cli`.')
        return
    }
    try {
        await run(pm, ['dedupe'], { cwd: ctx.projectDir, inherit: ctx.debug })
    } catch (err) {
        ui.warn(`${pm} dedupe failed (${(err as Error).message}); run \`${pm} dedupe\` yourself.`)
        notes.push(`${pm} dedupe failed; run \`${pm} dedupe\` yourself.`)
    }
}

async function applyInstall(
    ctx: RunContext,
    opts: { skipInstallIfUnchanged: boolean },
    notes: string[] = [],
): Promise<boolean> {
    const pm = String(ctx.state.packageManager ?? 'pnpm') as PackageManager
    const { prod, dev, retired } = collectDeclaredDeps(ctx)

    const pkgPath = path.join(ctx.projectDir, 'package.json')
    const pkg = await readJson<Record<string, unknown>>(pkgPath)
    const beforeSnapshot = JSON.stringify(pkg)

    reconcileDependencyBuckets(pkg, Object.fromEntries(prod), Object.fromEntries(dev))
    const dropped = dropRetiredDeps(pkg, retired, new Set([...prod.keys(), ...dev.keys()]))
    if (dropped.length > 0) ui.dim(`  Removed ${dropped.join(', ')}: no enabled feature needs ${dropped.length === 1 ? 'it' : 'them'} any more.`)
    // No `packageManager` pin: generated projects float their PM. Node 24 LTS is the floor.
    pkg.engines = { ...(pkg.engines as Record<string, string> | undefined), node: '>=24' }
    await migrateLegacyBuildAllowlist(ctx.projectDir, pkg)

    const changed = beforeSnapshot !== JSON.stringify(pkg)
    if (changed) await writeJson(pkgPath, pkg)

    if (ctx.state.skipInstall) return changed
    // A byte-identical package.json skips the install. Scaffold always installs.
    const needsDepInstall = changed || !opts.skipInstallIfUnchanged
    if (needsDepInstall) {
        await runInstallWithBuildApproval(pm, ctx)
        // `'latest'` entries are pinned to the version that landed.
        const pinnedAny = await pinResolvedVersions(ctx.projectDir)
        // Pinning leaves the lockfile on `latest`, so it is re-synced here.
        if (pinnedAny) await run(pm, lockfileSyncArgs(pm), { cwd: ctx.projectDir, inherit: ctx.debug })
        await dedupe(pm, ctx, notes)
    }
    // Feature-declared skills, refreshed on scaffold and every pull regardless of dep changes.
    await installSkills(ctx, collectSkillSources(ctx, ctx.registries))
    // Formatting runs in a post-orchestrator step.
    return changed
}

/** Moves a legacy package.json `pnpm` field's entries to `pnpm-workspace.yaml`'s `allowBuilds:`. */
async function migrateLegacyBuildAllowlist(
    projectDir: string,
    pkg: Record<string, unknown>,
): Promise<void> {
    const pnpmField = pkg.pnpm as Record<string, unknown> | undefined
    const legacy = pnpmField?.onlyBuiltDependencies
    if (!pnpmField || !Array.isArray(legacy)) return

    if (legacy.length > 0) {
        await ensureWorkspaceMarker(projectDir)
        const yamlPath = path.join(projectDir, 'pnpm-workspace.yaml')
        let yaml = await readFile(yamlPath, 'utf8')
        if (!/^allowBuilds:/m.test(yaml)) {
            yaml += (yaml.endsWith('\n') || yaml === '' ? '' : '\n') + 'allowBuilds:\n'
        }
        for (const name of legacy as string[]) {
            const key = name.startsWith('@') ? `'${name}'` : name
            if (yaml.includes(`${key}: true`)) continue
            yaml = yaml.replace(/^allowBuilds:\n/m, `allowBuilds:\n    ${key}: true\n`)
        }
        await writeFile(yamlPath, yaml, 'utf8')
    }

    delete pnpmField.onlyBuiltDependencies
    if (Object.keys(pnpmField).length === 0) delete pkg.pnpm
}

/** Replaces `'latest'` with the caret-pinned version in `node_modules`. Missing packages stay. */
async function pinResolvedVersions(projectDir: string): Promise<boolean> {
    const pkgPath = path.join(projectDir, 'package.json')
    const pkg = await readJson<Record<string, unknown>>(pkgPath)
    const before = JSON.stringify(pkg)

    const resolveOne = async (name: string): Promise<string | null> => {
        try {
            const installed = await readJson<{ version?: string }>(
                path.join(projectDir, 'node_modules', name, 'package.json'),
            )
            const v = installed.version
            if (typeof v !== 'string' || v.length === 0) return null
            return `^${v}`
        } catch {
            return null
        }
    }

    const pinBucket = async (bucket: 'dependencies' | 'devDependencies'): Promise<void> => {
        const entries = pkg[bucket] as Record<string, string> | undefined
        if (!entries) return
        for (const [name, spec] of Object.entries(entries)) {
            if (spec !== 'latest') continue
            const pinned = await resolveOne(name)
            if (pinned) entries[name] = pinned
        }
    }

    await pinBucket('dependencies')
    await pinBucket('devDependencies')

    const changed = JSON.stringify(pkg) !== before
    if (changed) await writeJson(pkgPath, pkg)
    return changed
}

/** Recovers from `[ERR_PNPM_IGNORED_BUILDS]`: stash the output, approve builds, retry once. */
async function runInstallWithBuildApproval(pm: PackageManager, ctx: RunContext): Promise<void> {
    const installOpts = { cwd: ctx.projectDir, inherit: ctx.debug }
    let installError: unknown = null
    try {
        await run(pm, installArgs(pm), installOpts)
    } catch (err) {
        installError = err
    }
    if (pm !== 'pnpm') {
        if (installError) throw installError
        return
    }
    await ensureWorkspaceMarker(ctx.projectDir)
    try {
        await run('pnpm', ['approve-builds', '--all'], installOpts)
    } catch (error_) {
        // approve-builds itself failed.
        throw installError ?? error_
    }
    if (!installError) return
    // Retried once, now that pending builds are approved.
    await run(pm, installArgs(pm), installOpts)
}
