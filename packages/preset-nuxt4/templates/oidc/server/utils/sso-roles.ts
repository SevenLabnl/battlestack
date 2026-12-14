/** One `group=role` rule of `NUXT_SSO_ROLE_MAP`. */
export interface SsoRoleRule {
    group: string
    role: string
}

/**
 * Parse `group=role,group2=role2`. Entries split at commas and at each entry's last `=`, so a group name may
 * contain `=`. Rule order is precedence: the first rule whose group the user has wins.
 */
export function parseSsoRoleMap(raw: string, allowedRoles: readonly string[]): SsoRoleRule[] {
    const rules: SsoRoleRule[] = []
    for (const entry of raw.split(',')) {
        const trimmed = entry.trim()
        if (!trimmed) continue
        const at = trimmed.lastIndexOf('=')
        const group = at > 0 ? trimmed.slice(0, at).trim() : ''
        const role = at > 0 ? trimmed.slice(at + 1).trim() : ''
        if (!group || !role) throw new Error(`Invalid SSO role map entry "${trimmed}"`)
        if (!allowedRoles.includes(role)) throw new Error(`Unknown role "${role}" in SSO role map`)
        rules.push({ group, role })
    }
    return rules
}

/** The role of the first matching rule, or null when no rule matches (no access). */
export function resolveSsoRole(rules: readonly SsoRoleRule[], groups: readonly string[]): string | null {
    const have = new Set(groups)
    return rules.find((r) => have.has(r.group))?.role ?? null
}

/** The `groups` claim as a list of strings; anything else counts as no groups. */
export function ssoGroupsClaim(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.filter((g): g is string => typeof g === 'string')
}
