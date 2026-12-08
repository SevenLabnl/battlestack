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
