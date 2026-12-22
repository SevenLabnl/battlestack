import { describe, expect, it } from 'vitest'
import { isFeatureEnabled, isProvided, type RunContext } from '@battlestack/core'
import { usersTemplate } from '../src/features/database.js'
import { mockRunContext, storageProviderRegistries } from './test-utils.js'

function ctxWith(...ids: string[]): RunContext {
    const r = storageProviderRegistries()
    return mockRunContext({ registries: r, enabledFeatures: new Set(ids.map((id) => r.features.get(id).fqid)) })
}

describe('a feature that provides nuxt4:storage', () => {
    it('is stored in production shape: fqids in the enabled set', () => {
        expect([...ctxWith('nuxt4:database', 'nuxt4:blob-storage').enabledFeatures]).toEqual(['nuxt4:nuxt4:database', 'acme:nuxt4:blob-storage'])
    })

    it('counts as nuxt4:storage for isProvided, not for isFeatureEnabled', () => {
        const ctx = ctxWith('nuxt4:database', 'nuxt4:blob-storage')
        expect(isProvided(ctx, 'nuxt4:storage')).toBe(true)
        expect(isProvided(ctx, 'nuxt4:nuxt4:storage')).toBe(true)
        expect(isFeatureEnabled(ctx, 'nuxt4:storage')).toBe(false)
    })

    it.each([
        ['nuxt4:storage', ['nuxt4:database', 'nuxt4:storage'], true],
        ['a provider', ['nuxt4:database', 'nuxt4:blob-storage'], true],
        ['neither', ['nuxt4:database'], false],
    ])('isProvided with %s', (_, ids, expected) => {
        expect(isProvided(ctxWith(...ids), 'nuxt4:storage')).toBe(expected)
    })

    it('makes nuxt4:database ship users.ts with avatarKey', () => {
        expect(usersTemplate(ctxWith('nuxt4:database', 'nuxt4:blob-storage'))).toBe('database-users/with-storage')
        expect(usersTemplate(ctxWith('nuxt4:database'))).toBe('database-users/base')
    })
})
