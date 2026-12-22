import { BattlestackRegistries, type Feature, type RunContext, type UpdateReport } from '@battlestack/core'
import { versionBelow } from '../src/features/auth.js'

/**
 * Test-only `RunContext` factory. Not exported from `@battlestack/core`'s package
 * surface, so each package keeps its own copy.
 */
export function mockRunContext(overrides: Partial<RunContext> = {}): RunContext {
    return {
        projectName: 'test-project',
        projectDir: '/tmp/test',
        framework: { id: 'nuxt', label: 'Nuxt', supportedFeatures: [] },
        template: {
            id: 'nuxt4-minimal',
            label: 'Nuxt (minimal)',
            framework: 'nuxt',
            requiredFeatures: [],
            optionalFeatures: [],
        },
        enabledFeatures: new Set(),
        state: {},
        debug: false,
        dryRun: false,
        // Empty by default; tests needing real lookups pass their own via `overrides`.
        registries: new BattlestackRegistries(),
        ...overrides,
    }
}

/** The breaking changes a pull from `from` shows: the declared ones since then, and what the update detected. */
export function breakingFrom(feature: Feature, from: string, report?: UpdateReport): string[] {
    const declared = (feature.breakingChanges ?? []).filter((c) => versionBelow(from, c.since)).map((c) => c.text)
    return [...declared, ...(report?.breaking ?? [])]
}
