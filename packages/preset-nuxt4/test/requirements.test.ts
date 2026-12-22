import { describe, expect, it } from 'vitest'
import { applyPlugin, BattlestackRegistries, describeRequirements, finalizeRegistries, unmetRequirements } from '@battlestack/core'
import preset from '../src/index.js'
import { REQUIREMENT_REASONS } from '../src/requirement-reasons.js'
import { versionBelow } from '../src/features/auth.js'

const registries = new BattlestackRegistries()
finalizeRegistries(registries, applyPlugin(preset, 'bundled', registries).extensions)
const features = registries.features.all()

describe('feature requirements', () => {
    it('gives a reason for every feature another feature requires, and for nothing else', () => {
        const declared = Object.fromEntries(features.filter((f) => f.requires?.length).map((f) => [f.id, [...f.requires!].sort()]))
        const explained = Object.fromEntries(Object.entries(REQUIREMENT_REASONS).map(([id, r]) => [id, Object.keys(r).sort()]))
        expect(explained).toEqual(declared)
    })

    it('explains the whole chain from single sign-on down to the database', () => {
        const unmet = unmetRequirements(registries.features.get('nuxt4:oidc'), new Set(), registries)
        expect(unmet.map((u) => u.id)).toEqual(['nuxt4:nuxt4:database', 'nuxt4:nuxt4:auth'])
        const [auth, database] = describeRequirements(unmet)
        expect(auth).toMatch(/^SSO \(OpenID Connect\) needs .*nuxt4:auth\): single sign-on ends in a normal session/)
        expect(database).toMatch(/nuxt4:database\): users and sessions are stored in Postgres/)
    })

    it('offers every registered optional feature through a template the framework supports it in', () => {
        const supported = new Set(registries.frameworks.get('nuxt4').supportedFeatures)
        for (const t of registries.templates.all()) {
            for (const id of [...t.requiredFeatures, ...t.optionalFeatures]) expect(supported, `${t.id}: ${id}`).toContain(id)
        }
        const offered = new Set(registries.templates.all().flatMap((t) => [...t.requiredFeatures, ...t.optionalFeatures]))
        expect(features.map((f) => f.fqid).filter((id) => !offered.has(id))).toEqual([])
    })
})

it('declares no breaking change newer than the feature itself', () => {
    const changes = features.flatMap((f) => (f.breakingChanges ?? []).map((c) => ({ id: f.id, version: f.version, ...c })))
    expect(changes.length).toBeGreaterThan(0)
    for (const c of changes) {
        expect(versionBelow(c.version, c.since), `${c.id} ${c.since}`).toBe(false)
        // The report lists one change per line.
        expect(c.text).not.toContain('\n')
    }
})
