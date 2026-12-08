import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BattlestackRegistries, STAGE, type RunContext } from '@battlestack/core'
import { applyEnv } from '../src/features/env.js'
import { mockRunContext } from './test-utils.js'

let dir: string

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-env-append-'))
})

afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
})

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

function ctxWith(recordedExample?: string): RunContext {
    const registries = new BattlestackRegistries()
    const origin = { plugin: '@test/env', namespace: 'test' }
    registries.features.register({
        id: 'test:base', label: 'base', version: '1.0.0', stage: STAGE.STYLING,
        collectEnv: () => [{ key: 'NUXT_BASE_URL', value: 'http://factory', group: 'Base' }],
        async execute() {},
    }, origin)
    registries.features.register({
        id: 'test:opt', label: 'opt', version: '1.0.0', stage: STAGE.STYLING,
        collectEnv: () => [{ key: 'NUXT_OPT_TOKEN', value: 'opt-default', group: 'Opt' }],
        async execute() {},
    }, origin)
    return mockRunContext({
        projectDir: dir,
        registries,
        enabledFeatures: new Set(['test:test:base', 'test:test:opt']),
        state: recordedExample === undefined ? {} : { 'files:shared:env': { '.env.example': sha(recordedExample) } },
    })
}

const recorded = (ctx: RunContext): string | undefined =>
    (ctx.state['files:shared:env'] as Record<string, string> | undefined)?.['.env.example']

describe('applyEnv with appendToExample', () => {
    const generated = '# Base\nNUXT_BASE_URL=http://factory\n'
    const edited = '# Base\nNUXT_BASE_URL=https://gateway.example.test\n'

    it('keeps the old hash of a hand-edited example, so the edit still shows as drift', async () => {
        await writeFile(path.join(dir, '.env.example'), edited)
        await writeFile(path.join(dir, '.env'), edited)
        const ctx = ctxWith(generated)

        await applyEnv(ctx, { appendToExample: true })

        expect(await readFile(path.join(dir, '.env.example'), 'utf8')).toBe(`${edited}\n# Opt\nNUXT_OPT_TOKEN=opt-default\n`)
        expect(recorded(ctx)).toBe(sha(generated))
    })

    it('keeps the old hash of a hand-edited example when .env is missing too', async () => {
        await writeFile(path.join(dir, '.env.example'), edited)
        const ctx = ctxWith(generated)

        await applyEnv(ctx, { appendToExample: true })

        expect(await readFile(path.join(dir, '.env.example'), 'utf8')).toBe(`${edited}\n# Opt\nNUXT_OPT_TOKEN=opt-default\n`)
        expect(recorded(ctx)).toBe(sha(generated))
    })

    it('records the new hash of an example that matched its record', async () => {
        await writeFile(path.join(dir, '.env.example'), generated)
        await writeFile(path.join(dir, '.env'), generated)
        const ctx = ctxWith(generated)

        await applyEnv(ctx, { appendToExample: true })

        const after = await readFile(path.join(dir, '.env.example'), 'utf8')
        expect(recorded(ctx)).toBe(sha(after))
    })

    it('leaves an example that has every key untouched', async () => {
        const full = `${edited}NUXT_OPT_TOKEN=mine\n`
        await writeFile(path.join(dir, '.env.example'), full)
        await writeFile(path.join(dir, '.env'), full)

        await applyEnv(ctxWith(generated), { appendToExample: true })

        expect(await readFile(path.join(dir, '.env.example'), 'utf8')).toBe(full)
    })

    it('writes the full example when there is none yet', async () => {
        await writeFile(path.join(dir, '.env'), edited)

        await applyEnv(ctxWith(), { appendToExample: true })

        const example = await readFile(path.join(dir, '.env.example'), 'utf8')
        expect(example).toContain('NUXT_BASE_URL=http://factory')
        expect(example).toContain('NUXT_OPT_TOKEN=opt-default')
    })
})
