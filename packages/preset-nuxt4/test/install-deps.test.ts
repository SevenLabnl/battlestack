import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BattlestackRegistries, STAGE, updateLedger } from '@battlestack/core'
import { describeDependencyChanges, dropRetiredDeps, installFeature, keepsHigherFloor, matchesRetired, reconcileDependencyBuckets } from '../src/features/install.js'
import { mockRunContext } from './test-utils.js'

it('keeps an existing pin when a bare dependency moves buckets', () => {
    const pkg: Record<string, unknown> = { dependencies: { typescript: '^5.9.0' }, devDependencies: {} }
    reconcileDependencyBuckets(pkg, {}, { typescript: 'latest' })
    expect(pkg).toEqual({ dependencies: {}, devDependencies: { typescript: '^5.9.0' } })
})

it('lets a feature range replace a peer pin written into the other bucket', () => {
    // `nuxi module add` writes required peers such as typescript into `dependencies`.
    const pkg: Record<string, unknown> = { dependencies: { typescript: '^7.0.2' }, devDependencies: {} }
    reconcileDependencyBuckets(pkg, {}, { typescript: '^6' })
    expect(pkg).toEqual({ dependencies: {}, devDependencies: { typescript: '^6' } })
})

describe('keepsHigherFloor', () => {
    it('keeps a project range with a higher floor in the same major', () => {
        expect(keepsHigherFloor('^4.4.3', '^4')).toBe(true)
        expect(keepsHigherFloor('^11.0.0', '^11')).toBe(true)
        expect(keepsHigherFloor('npm:@ai-sdk/provider-utils@^3.0.32', 'npm:@ai-sdk/provider-utils@^3')).toBe(true)
    })

    it('lets the feature raise the floor or change the major', () => {
        expect(keepsHigherFloor('^4.4.3', '^4.5.0')).toBe(false)
        expect(keepsHigherFloor('^4.9.0', '^5')).toBe(false)
        expect(keepsHigherFloor('~4.4.3', '^4')).toBe(false)
        expect(keepsHigherFloor('npm:other@^3.1.0', 'npm:@ai-sdk/provider-utils@^3')).toBe(false)
    })

    it('treats each 0.x minor as its own line, as a caret does', () => {
        expect(keepsHigherFloor('^0.5.0', '^0.4.2')).toBe(false)
        expect(keepsHigherFloor('^0.0.4', '^0.0.3')).toBe(false)
        expect(keepsHigherFloor('^0.4.5', '^0.4.2')).toBe(true)
        expect(keepsHigherFloor('^0.5.0', '^0')).toBe(true)
    })
})

const V5 = '@ai-sdk/provider-utils-v5'
const V5_VERSION = 'npm:@ai-sdk/provider-utils@^3'

it('drops a retired dependency that still carries the spec the feature wrote', () => {
    const pkg: Record<string, unknown> = {
        dependencies: { [V5]: V5_VERSION, nuxt: '^4' },
        devDependencies: { [V5]: V5_VERSION },
    }
    const dropped = dropRetiredDeps(pkg, new Map([[V5, new Set([V5_VERSION])]]), new Set())
    expect(dropped).toEqual([V5])
    expect(pkg).toEqual({ dependencies: { nuxt: '^4' }, devDependencies: {} })
})

it('drops a retired dependency whose range `pnpm update` raised', () => {
    const pkg: Record<string, unknown> = { dependencies: { [V5]: 'npm:@ai-sdk/provider-utils@^3.0.44' } }
    expect(dropRetiredDeps(pkg, new Map([[V5, new Set([V5_VERSION])]]), new Set())).toEqual([V5])
})

it('keeps a retired dependency whose spec was edited by hand', () => {
    const pkg: Record<string, unknown> = { dependencies: { [V5]: 'npm:@ai-sdk/provider-utils@3.0.48' } }
    expect(dropRetiredDeps(pkg, new Map([[V5, new Set([V5_VERSION])]]), new Set())).toEqual([])
    expect(pkg.dependencies).toEqual({ [V5]: 'npm:@ai-sdk/provider-utils@3.0.48' })
})

it('keeps a retired dependency another enabled feature still declares', () => {
    const pkg: Record<string, unknown> = { dependencies: { [V5]: V5_VERSION } }
    expect(dropRetiredDeps(pkg, new Map([[V5, new Set([V5_VERSION])]]), new Set([V5]))).toEqual([])
    expect(pkg.dependencies).toEqual({ [V5]: V5_VERSION })
})

it('leaves a package.json without dependency buckets alone', () => {
    const pkg: Record<string, unknown> = { name: 'x' }
    expect(dropRetiredDeps(pkg, new Map([[V5, new Set([V5_VERSION])]]), new Set())).toEqual([])
    expect(pkg).toEqual({ name: 'x' })
})

it('drops a dependency carrying any of the specs retired under its name', () => {
    const pkg: Record<string, unknown> = { dependencies: { x: '^1' }, devDependencies: { x: '^2' } }
    expect(dropRetiredDeps(pkg, new Map([['x', new Set(['^1', '^2'])]]), new Set())).toEqual(['x'])
    expect(pkg).toEqual({ dependencies: {}, devDependencies: {} })
})

describe('matchesRetired', () => {
    const retired = new Set(['npm:@ai-sdk/provider-utils@^3', 'npm:zod-from-json-schema@^0.0.5', '^1.2'])
    it.each([
        ['npm:@ai-sdk/provider-utils@^3', true],
        ['npm:@ai-sdk/provider-utils@^3.0.44', true],
        ['npm:@ai-sdk/provider-utils@~3.1.0', true],
        ['npm:@ai-sdk/provider-utils@3.0.48', false],
        ['npm:@ai-sdk/provider-utils@^4.0.1', false],
        ['npm:@ai-sdk/other@^3.0.44', false],
        ['npm:zod-from-json-schema@^0.0.5', true],
        ['npm:zod-from-json-schema@^0.0.6', false],
        ['^1.5.0', true],
        ['^1.1.9', false],
        ['^2.0.0', false],
        ['npm:@ai-sdk/provider-utils@^3.0.0-beta.1', false],
        [undefined, false],
    ])('%s -> %s', (entry, expected) => {
        expect(matchesRetired(entry, retired)).toBe(expected)
    })
})

describe('describeDependencyChanges', () => {
    it('lists removed, re-ranged and moved dependencies, not added or unchanged ones', () => {
        const before = {
            dependencies: { 'ai-v5': 'npm:ai@5.0.1', zod: 'npm:zod@4.0.69', vue: '^3.5.0', typescript: '^5.9.0' },
            devDependencies: { eslint: '^9' },
        }
        const after = {
            dependencies: { zod: 'npm:zod@^4', vue: '^3.5.0', nuxt: '^4' },
            devDependencies: { eslint: '^9', typescript: '^5.9.0' },
        }
        expect(describeDependencyChanges(before, after)).toEqual([
            '`package.json`: removed `ai-v5` (`npm:ai@5.0.1`) from dependencies',
            '`package.json`: `zod` changed from `npm:zod@4.0.69` to `npm:zod@^4`',
            '`package.json`: moved `typescript` from dependencies to devDependencies',
        ])
    })
})

it('records the dependencies a pull removed or re-ranged in the update ledger', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-install-changes-'))
    try {
        await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
            dependencies: { [V5]: 'npm:@ai-sdk/provider-utils@^3.0.5', zod: '4.0.69', vue: '^3.5.0' },
        }))
        const registries = new BattlestackRegistries()
        registries.features.register({
            id: 'nuxt4:deps',
            version: '1.0.0',
            label: 'deps',
            stage: STAGE.STYLING,
            async execute() {},
            collectDeps: () => ({ prod: ['zod@^4'], retired: [`${V5}@${V5_VERSION}`] }),
        }, { plugin: 'preset-nuxt', namespace: 'nuxt' })
        const ctx = mockRunContext({ projectDir, registries, enabledFeatures: new Set(['nuxt4:deps']), state: { skipInstall: true } })

        await installFeature.update!(ctx, null)

        expect(JSON.parse(await readFile(path.join(projectDir, 'package.json'), 'utf8')).dependencies).toEqual({ zod: '^4', vue: '^3.5.0' })
        expect(updateLedger(ctx).changes).toEqual([
            `\`package.json\`: removed \`${V5}\` (\`npm:@ai-sdk/provider-utils@^3.0.5\`) from dependencies`,
            '`package.json`: `zod` changed from `4.0.69` to `^4`',
        ])
    } finally {
        await rm(projectDir, { recursive: true, force: true })
    }
})
