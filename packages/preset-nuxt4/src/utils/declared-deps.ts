import path from 'node:path'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { readJson, writeJson } from '@battlestack/core/utils/fs.js'

/** `collectDeps()` across enabled features. Conflicting pins throw. */
export function collectDeclaredDeps(ctx: RunContext): {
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

function splitSpec(spec: string): [string, string] {
    const aliasAt = spec.indexOf('@npm:')
    if (aliasAt > 0) return [spec.slice(0, aliasAt), spec.slice(aliasAt + 1)]
    const lastAt = spec.lastIndexOf('@')
    if (lastAt > 0) return [spec.slice(0, lastAt), spec.slice(lastAt + 1)]
    return [spec, 'latest']
}
