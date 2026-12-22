import path from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { updateLedger, type Feature, type RunContext, type PackageManager } from '@battlestack/core'
import { readJson, writeJson } from '@battlestack/core/utils/fs.js'
import { run } from '@battlestack/core/utils/run.js'
import { ensureWorkspaceMarker, installArgs, lockfileSyncArgs } from '@battlestack/core/utils/package-manager.js'
import { collectSkillSources, installSkills } from '@battlestack/core/utils/skills.js'
import { STAGE } from '@battlestack/core/constants/stages.js'
import { ui } from '@battlestack/tui'

/** Aggregates `collectDeps()` into `package.json`, then installs. Runs on `pull` too. */
export const installFeature: Feature = {
    id: 'shared:install',
    version: '1.2.5',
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
    const depsBefore = dependencyBuckets(pkg)

    reconcileDependencyBuckets(pkg, Object.fromEntries(prod), Object.fromEntries(dev))
    const dropped = dropRetiredDeps(pkg, retired, new Set([...prod.keys(), ...dev.keys()]))
    if (dropped.length > 0) ui.dim(`  Removed ${dropped.join(', ')}: no enabled feature needs ${dropped.length === 1 ? 'it' : 'them'} any more.`)
    updateLedger(ctx).changes.push(...describeDependencyChanges(depsBefore, dependencyBuckets(pkg)))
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

type Buckets = Record<'dependencies' | 'devDependencies', Record<string, string>>

function dependencyBuckets(pkg: Record<string, unknown>): Buckets {
    return {
        dependencies: { ...(pkg.dependencies as Record<string, string> | undefined) },
        devDependencies: { ...(pkg.devDependencies as Record<string, string> | undefined) },
    }
}

/** Report lines for dependencies the project had that were removed, re-ranged or moved to the other bucket. */
export function describeDependencyChanges(before: Buckets, after: Buckets): string[] {
    const lines: string[] = []
    for (const bucket of ['dependencies', 'devDependencies'] as const) {
        const other = bucket === 'dependencies' ? 'devDependencies' : 'dependencies'
        for (const [name, was] of Object.entries(before[bucket])) {
            if (name in before[other]) continue
            const now = after[bucket][name] ?? after[other][name]
            if (now === undefined) lines.push(`\`package.json\`: removed \`${name}\` (\`${was}\`) from ${bucket}`)
            else if (now !== was) lines.push(`\`package.json\`: \`${name}\` changed from \`${was}\` to \`${now}\``)
            if (now !== undefined && !(name in after[bucket])) lines.push(`\`package.json\`: moved \`${name}\` from ${bucket} to ${other}`)
        }
    }
    return lines
}

/** `collectDeps()` across enabled features. Conflicting pins throw. */
function collectDeclaredDeps(ctx: RunContext): {
    prod: Map<string, string>
    dev: Map<string, string>
    retired: Map<string, Set<string>>
} {
    const prod = new Map<string, string>()
    const dev = new Map<string, string>()
    const retired = new Map<string, Set<string>>()
    const seenBy = new Map<string, { feature: string, version: string }>()

    const record = (
        target: Map<string, string>,
        name: string,
        version: string,
        featureId: string,
    ): void => {
        const prior = seenBy.get(name)
        if (prior && prior.version !== version) {
            throw new Error(
                `npm dependency conflict: "${name}" pinned by `
                + `${prior.feature} (${prior.version}) and ${featureId} (${version}). `
                + `Reconcile in one of the features' collectDeps().`,
            )
        }
        if (!prior) seenBy.set(name, { feature: featureId, version })
        target.set(name, version)
    }

    for (const id of ctx.enabledFeatures) {
        if (!ctx.registries.features.has(id)) continue
        const deps = ctx.registries.features.get(id).collectDeps?.(ctx)
        for (const d of deps?.prod ?? []) {
            const [name, version] = splitSpec(d)
            record(prod, name, version, id)
        }
        for (const d of deps?.dev ?? []) {
            const [name, version] = splitSpec(d)
            record(dev, name, version, id)
        }
        for (const d of deps?.retired ?? []) {
            const [name, version] = splitSpec(d)
            const specs = retired.get(name) ?? new Set<string>()
            retired.set(name, specs.add(version))
        }
    }
    return { prod, dev, retired }
}

const RANGE_RE = /^([\^~]?)(\d+)(?:\.(\d+))?(?:\.(\d+))?$/

/** Splits `npm:<target>@<range>` into target and range; a plain range has no target. */
function splitTarget(spec: string): [string, string] {
    if (!spec.startsWith('npm:')) return ['', spec]
    const at = spec.lastIndexOf('@')
    return at > 'npm:'.length ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, '']
}

/**
 * True when `entry` is a retired spec, or a `^`/`~` range on the same target that stays
 * inside one, as `pnpm update` leaves it (`^3` becomes `^3.0.44`). An exact pin is a hand edit.
 */
export function matchesRetired(entry: string | undefined, retired: Set<string>): boolean {
    if (entry === undefined) return false
    if (retired.has(entry)) return true
    const [entryTarget, entryRange] = splitTarget(entry)
    const found = RANGE_RE.exec(entryRange)
    if (!found?.[1]) return false
    const version = [found[2], found[3], found[4]].map((n) => Number(n ?? 0))
    for (const spec of retired) {
        const [target, range] = splitTarget(spec)
        const floor = RANGE_RE.exec(range)
        if (target !== entryTarget || floor?.[1] !== '^') continue
        const given = [floor[2], floor[3], floor[4]].filter((n) => n !== undefined).map(Number)
        // A caret range fixes every component up to the first non-zero one.
        const firstNonZero = given.findIndex((n) => n !== 0)
        const locked = firstNonZero === -1 ? given.length : firstNonZero + 1
        const sameLock = given.slice(0, locked).every((n, i) => version[i] === n)
        const floorVersion = [0, 1, 2].map((i) => given[i] ?? 0)
        const differsAt = version.findIndex((n, i) => n !== floorVersion[i])
        const atOrAboveFloor = differsAt === -1 || version[differsAt]! > floorVersion[differsAt]!
        if (sameLock && atOrAboveFloor) return true
    }
    return false
}

/**
 * Removes dependencies a feature retired, in place, and returns their names.
 * Only an entry that `matchesRetired` goes, and only while no enabled feature declares the name.
 */
export function dropRetiredDeps(
    pkg: Record<string, unknown>,
    retired: Map<string, Set<string>>,
    declared: Set<string>,
): string[] {
    const dropped = new Set<string>()
    for (const bucket of ['dependencies', 'devDependencies'] as const) {
        const entries = pkg[bucket] as Record<string, string> | undefined
        if (!entries) continue
        for (const [name, specs] of retired) {
            if (declared.has(name) || !matchesRetired(entries[name], specs)) continue
            delete entries[name]
            dropped.add(name)
        }
    }
    return [...dropped]
}

/**
 * Drops retired dependencies from the project's package.json without installing.
 * `battlestack bump` calls it after upgrading, because a retirement can depend on the
 * installed version and `pull` skips `shared:install` until its version moves again.
 */
export async function dropRetiredFromProject(ctx: RunContext): Promise<string[]> {
    const { prod, dev, retired } = collectDeclaredDeps(ctx)
    if (retired.size === 0) return []
    const pkgPath = path.join(ctx.projectDir, 'package.json')
    const pkg = await readJson<Record<string, unknown>>(pkgPath)
    const dropped = dropRetiredDeps(pkg, retired, new Set([...prod.keys(), ...dev.keys()]))
    if (dropped.length > 0) await writeJson(pkgPath, pkg)
    return dropped
}

/** Merges declared deps into package.json buckets in place. A user pin moves with it and survives a bare spec, as in `mergeDeps`. */
export function reconcileDependencyBuckets(
    pkg: Record<string, unknown>,
    incomingProd: Record<string, string>,
    incomingDev: Record<string, string>,
): void {
    const existingProd = (pkg.dependencies as Record<string, string>) ?? {}
    const existingDev = (pkg.devDependencies as Record<string, string>) ?? {}

    const migrated: Record<string, string> = {}
    const splitBucket = (
        existing: Record<string, string>,
        movesTo: Record<string, string>,
    ): Record<string, string> => {
        const cleaned: Record<string, string> = {}
        for (const [name, ver] of Object.entries(existing)) {
            if (movesTo[name]) migrated[name] = ver
            else cleaned[name] = ver
        }
        return cleaned
    }
    const cleanedProd = splitBucket(existingProd, incomingDev)
    const cleanedDev = splitBucket(existingDev, incomingProd)

    const carryProdIntoDev: Record<string, string> = { ...incomingDev }
    const carryDevIntoProd: Record<string, string> = { ...incomingProd }
    for (const [name, pin] of Object.entries(migrated)) {
        if (incomingDev[name] === 'latest' && pin !== 'latest') carryProdIntoDev[name] = pin
        if (incomingProd[name] === 'latest' && pin !== 'latest') carryDevIntoProd[name] = pin
    }
    pkg.dependencies = mergeDeps(cleanedProd, carryDevIntoProd)
    pkg.devDependencies = mergeDeps(cleanedDev, carryProdIntoDev)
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

/**
 * Runs `eslint . --fix` from the orchestrator's `PostRunFormatter` and from `pull`.
 * `exclude` lists project-relative files eslint must not touch, such as files with conflict markers.
 */
export async function formatProject(ctx: RunContext, opts: { exclude?: readonly string[] } = {}): Promise<void> {
    if (ctx.state.skipInstall) return
    if (ctx.dryRun) return
    const pm = String(ctx.state.packageManager ?? 'pnpm') as PackageManager
    const ignore = (opts.exclude ?? []).flatMap((rel) => ['--ignore-pattern', escapeGlob(rel)])
    try {
        await run(pm, [...eslintFixArgs(pm), ...ignore], { cwd: ctx.projectDir, inherit: ctx.debug })
    } catch (err) {
        const msg = describeEslintFailure(err instanceof Error ? err.message : String(err))
        ui.warn(`eslint --fix failed (non-fatal): ${msg}`)
        ctx.state['format:error'] = msg
    }
}

/** Nuxt routes like `[id].vue` would otherwise read as glob character classes. */
export function escapeGlob(rel: string): string {
    return rel.replaceAll('\\', '/').replaceAll(/[*?[\]{}()!+@]/g, String.raw`\$&`)
}

/** The last line eslint prints counts only fixable problems, so `0 errors` there reads as a clean run. */
export function describeEslintFailure(msg: string): string {
    const m = /exited with code (\d+):\s+\d+ errors? and \d+ warnings? potentially fixable/.exec(msg)
    return m ? `eslint exited with code ${m[1]} with problems it could not fix. Run eslint in the project to see them` : msg.replace(/\.+$/, '')
}

function splitSpec(spec: string): [string, string] {
    const aliasAt = spec.indexOf('@npm:')
    if (aliasAt > 0) return [spec.slice(0, aliasAt), spec.slice(aliasAt + 1)]
    const lastAt = spec.lastIndexOf('@')
    if (lastAt > 0) return [spec.slice(0, lastAt), spec.slice(lastAt + 1)]
    return [spec, 'latest']
}

function eslintFixArgs(pm: PackageManager): string[] {
    switch (pm) {
        case 'pnpm':
            return ['exec', 'eslint', '.', '--fix', '--no-warn-ignored']
        case 'bun':
            return ['x', 'eslint', '.', '--fix', '--no-warn-ignored']
        case 'npm':
            return ['exec', '--', 'eslint', '.', '--fix', '--no-warn-ignored']
    }
}

/** Features only overwrite a dep when the existing value is `latest`, absent, or already equal. */
function mergeDeps(
    existing: Record<string, string>,
    incoming: Record<string, string>,
): Record<string, string> {
    const out: Record<string, string> = { ...existing }
    for (const [name, version] of Object.entries(incoming)) {
        const prior = out[name]
        if (prior && keepsHigherFloor(prior, version)) continue
        if (!prior || prior === 'latest' || version !== 'latest') {
            out[name] = version
        }
    }
    return out
}

const CARET = /^\^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/

/** `npm:<pkg>@<range>` → [`npm:<pkg>@`, range]; a plain range → ['', range]. */
function splitAlias(spec: string): [string, string] {
    if (!spec.startsWith('npm:')) return ['', spec]
    const at = spec.lastIndexOf('@')
    return at > 4 ? [spec.slice(0, at + 1), spec.slice(at + 1)] : ['', spec]
}

/** A project's `^4.4.3` already satisfies a feature's `^4`; lowering the floor would allow older releases back in. */
export function keepsHigherFloor(prior: string, incoming: string): boolean {
    const [priorTarget, priorRange] = splitAlias(prior)
    const [incomingTarget, incomingRange] = splitAlias(incoming)
    if (priorTarget !== incomingTarget) return false
    const p = CARET.exec(priorRange)
    const i = CARET.exec(incomingRange)
    if (!p || !i || p[1] !== i[1]) return false
    const floor = (m: RegExpExecArray): [number, number] => [Number(m[2] ?? 0), Number(m[3] ?? 0)]
    const [pMinor, pPatch] = floor(p)
    const [iMinor, iPatch] = floor(i)
    // Below 1.0 a caret pins the minor (`^0.0.x` the patch), so a higher one is another compatibility line.
    if (i[1] === '0' && i[2] !== undefined) {
        if (pMinor !== iMinor) return false
        if (iMinor === 0 && i[3] !== undefined) return pPatch === iPatch
    }
    return pMinor > iMinor || (pMinor === iMinor && pPatch >= iPatch)
}
