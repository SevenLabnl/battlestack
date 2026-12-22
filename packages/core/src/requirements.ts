import type { BattlestackRegistries } from './registry.js'
import type { Feature } from './types/feature.js'
import type { Template } from './types/template.js'

/** A feature that `neededBy` requires and that is not enabled. */
export interface UnmetRequirement {
    /** The fqid, or the authored id when no loaded plugin registers it. */
    id: string
    label: string
    /** Label of the feature that requires it. */
    neededBy: string
    reason?: string
}

/** Everything `feature` needs, directly or through another requirement, that is not in `enabled` or provided by it. In the order to add them. */
export function unmetRequirements(
    feature: Feature,
    enabled: ReadonlySet<string>,
    registries: BattlestackRegistries,
): UnmetRequirement[] {
    const found = new Map<string, UnmetRequirement>()
    const visiting = new Set<string>()
    const fqidOf = (id: string) => (registries.features.has(id) ? registries.features.get(id).fqid : id)
    const provided = new Set<string>()
    for (const id of enabled) {
        if (!registries.features.has(id)) continue
        for (const p of registries.features.get(id).provides ?? []) provided.add(fqidOf(p))
    }
    const visit = (needing: Feature): void => {
        for (const authored of needing.requires ?? []) {
            const required = registries.features.has(authored) ? registries.features.get(authored) : null
            const id = required?.fqid ?? authored
            if (enabled.has(id) || enabled.has(authored) || provided.has(id) || visiting.has(id)) continue
            visiting.add(id)
            if (required) visit(required)
            found.set(id, { id, label: required?.label ?? authored, neededBy: needing.label, reason: needing.requiresReason?.[authored] })
        }
    }
    visit(feature)
    return [...found.values()]
}

/** One line per requirement: what needs what, and why. */
export function describeRequirements(unmet: readonly UnmetRequirement[]): string[] {
    // Reversed, so the chain reads from the requested feature down to what it rests on.
    return unmet.toReversed().map((u) => `${u.neededBy} needs ${u.label} (${u.id})${u.reason ? `: ${u.reason}` : ''}`)
}

/** Templates of `framework` that offer every one of `ids`, the one with the fewest required features first. */
export function templatesOffering(ids: readonly string[], framework: string, registries: BattlestackRegistries): Template[] {
    return registries.templates.all().filter((t) =>
        t.framework === framework && ids.every((id) => t.requiredFeatures.includes(id) || t.optionalFeatures.includes(id)),
    ).toSorted((a, b) => a.requiredFeatures.length - b.requiredFeatures.length)
}
