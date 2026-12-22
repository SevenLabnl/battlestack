/** What differs between the Nuxt majors this preset scaffolds. File differences live in `templates-<framework>/`. */
export const NUXT_MAJORS = {
    nuxt4: {
        label: 'Nuxt 4',
        prod: ['h3@^1', 'nuxt@^4.6.0'],
        config: {},
    },
    nuxt5: {
        label: 'Nuxt 5 (preview)',
        // Exact pins: a caret range does not cover the next prerelease of either package.
        // `lru-cache` backs the Nitro storage driver nuxt-security configures.
        prod: ['h3@^2', 'nuxt@5.0.0-alpha.0', 'nitro@3.0.261211-rc', 'lru-cache@^11.2.6'],
        // Runs the shared server templates, written for Nitro 2 and h3 v1, on Nitro 3.
        config: { nitroLegacy: true },
    },
} as const satisfies Record<string, { label: string, prod: readonly string[], config: Record<string, unknown> }>

export type NuxtFramework = keyof typeof NUXT_MAJORS
