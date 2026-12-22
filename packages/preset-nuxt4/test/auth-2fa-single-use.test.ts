import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyPlugin, BattlestackRegistries, finalizeRegistries } from '@battlestack/core'
import type { RunContext } from '@battlestack/core'
import preset from '../src/index.js'
import { auth2faFeature, LAST_USED_STEP_ACTION } from '../src/features/auth-2fa.js'
import { breakingFrom, mockRunContext } from './test-utils.js'

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'auth-2fa')
let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-auth-2fa-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n')
})
afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function context(): RunContext {
    const registries = new BattlestackRegistries()
    const { extensions } = applyPlugin(preset, 'bundled', registries)
    expect(finalizeRegistries(registries, extensions)).toEqual([])
    return mockRunContext({
        projectDir,
        registries,
        framework: registries.frameworks.get('nuxt4'),
        template: registries.templates.get('nuxt4-fullstack'),
        enabledFeatures: new Set([registries.features.get('nuxt4:auth-2fa').fqid]),
        state: { packageManager: 'pnpm' },
    })
}

const pull = (version: string) => auth2faFeature.update!(context(), { id: 'nuxt4:nuxt4:auth-2fa', version, files: {} })
const template = (rel: string) => readFile(path.join(TEMPLATES, rel), 'utf8')

describe('single-use TOTP codes', () => {
    it('keeps the last accepted time step on the secret row, not in the swappable rate-limit store', async () => {
        expect(await template('server/database/schema/auth-2fa.ts')).toMatch(/lastUsedStep: integer\('last_used_step'\)/)
        const totp = await template('server/utils/totp.ts')
        expect(totp).toMatch(/lt\(totpSecrets\.lastUsedStep, step\)/)
        expect(totp).not.toMatch(/checkRateLimit/)
    })

    it('routes every code check through acceptTotpCode', async () => {
        for (const rel of [
            'server/api/auth/2fa/challenge.post.ts',
            'server/api/auth/2fa/verify.post.ts',
            'server/utils/totp-step-up.ts',
        ]) {
            const src = await template(rel)
            expect(src, rel).toMatch(/acceptTotpCode\(/)
            expect(src, rel).not.toMatch(/verify(Encrypted)?Totp\(/)
        }
    })

    it('tells a project pulled from an older version to deploy the migration', async () => {
        expect(breakingFrom(auth2faFeature, '1.2.7', await pull('1.2.7'))).toContain(LAST_USED_STEP_ACTION)
        expect(breakingFrom(auth2faFeature, '1.3.0', await pull('1.3.0'))).not.toContain(LAST_USED_STEP_ACTION)
    })
})
