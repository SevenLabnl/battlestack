import { applyPlugin, BattlestackRegistries, defineBattlestackPlugin, finalizeRegistries, STAGE, type Feature, type RunContext, type UpdateReport } from '@battlestack/core'
import { versionBelow } from '../src/features/auth.js'
import presetNuxt4 from '../src/index.js'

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

/** The real preset plus a plugin whose `acme:nuxt4:blob-storage` provides `nuxt4:storage`, as the loader builds them. */
export function storageProviderRegistries(): BattlestackRegistries {
    const acme = defineBattlestackPlugin({
        name: '@acme/battlestack-plugin-blob',
        apiVersion: 1,
        namespace: 'acme',
        register(battlestack) {
            battlestack.addFeature({
                id: 'nuxt4:blob-storage',
                label: 'Blob storage',
                version: '1.0.0',
                stage: STAGE.STORAGE,
                provides: ['nuxt4:storage'],
                async execute() {},
            })
        },
    })
    const registries = new BattlestackRegistries()
    const extensions = [...applyPlugin(presetNuxt4, 'bundled', registries).extensions, ...applyPlugin(acme, 'plugin', registries).extensions]
    finalizeRegistries(registries, extensions)
    return registries
}
