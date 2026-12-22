import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BattlestackRegistries, PULLING_STATE_KEY, STAGE, writeManifest, type RunContext } from '@battlestack/core'
import { assertInstalledAtLeast } from '../src/features/auth.js'
import { mockRunContext } from './test-utils.js'

let dir: string
let ctx: RunContext

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-floor-'))
    const registries = new BattlestackRegistries()
    registries.features.register(
        { id: 'nuxt4:auth', label: 'auth', version: '1.13.0', stage: STAGE.AUTH, async execute() {} },
        { plugin: '@test/floor', namespace: 'test' },
    )
    ctx = mockRunContext({ projectDir: dir, registries, enabledFeatures: new Set(['test:nuxt4:auth']) })
    await writeManifest(ctx)
})

afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
})

describe('assertInstalledAtLeast', () => {
    it('refuses `add` on a project whose auth is too old', async () => {
        await expect(assertInstalledAtLeast(ctx, 'nuxt4:user-admin', { 'nuxt4:auth': '1.14.0' })).rejects.toThrow(/battlestack pull/)
    })

    it('lets pull through, which updates auth in the same run', async () => {
        ctx.state[PULLING_STATE_KEY] = true
        await expect(assertInstalledAtLeast(ctx, 'nuxt4:user-admin', { 'nuxt4:auth': '1.14.0' })).resolves.toBeUndefined()
    })
})
