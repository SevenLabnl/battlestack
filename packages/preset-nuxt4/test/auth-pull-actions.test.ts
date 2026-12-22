import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyPlugin, BattlestackRegistries, finalizeRegistries } from '@battlestack/core'
import type { RunContext } from '@battlestack/core'
import preset from '../src/index.js'
import { authFeature, REGISTRATION_VERIFICATION_ACTION, TRUSTED_PROXY_ACTION } from '../src/features/auth.js'
import { breakingFrom, mockRunContext } from './test-utils.js'

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-auth-pull-'))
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
        enabledFeatures: new Set([registries.features.get('nuxt4:auth').fqid]),
        state: { packageManager: 'pnpm' },
    })
}

const pull = (version: string) => authFeature.update!(context(), { id: 'nuxt4:nuxt4:auth', version, files: {} })

describe('trusted proxy addresses', () => {
    it('registers the runtime config keys the env vars bind onto', async () => {
        await authFeature.execute(context())
        const config = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        expect(config).toMatch(/trustedProxyAddresses: ''/)
        expect(config).toMatch(/clientIpHeader: 'x-forwarded-for'/)
    })

    it('tells a project pulled from an older auth to configure its proxies before deploying', async () => {
        expect(breakingFrom(authFeature, '1.13.0', await pull('1.13.0'))).toContain(TRUSTED_PROXY_ACTION)
    })

    it('stays quiet for a project already on the trusted proxy setting', async () => {
        expect(breakingFrom(authFeature, '1.14.0', await pull('1.14.0'))).not.toContain(TRUSTED_PROXY_ACTION)
    })

    it('documents both env vars', () => {
        const keys = (authFeature.collectEnv!(context()) ?? []).map((v) => v.key)
        expect(keys).toEqual(expect.arrayContaining(['NUXT_TRUSTED_PROXY_ADDRESSES', 'NUXT_CLIENT_IP_HEADER']))
    })
})

describe('registration gated on e-mail verification', () => {
    it('registers the opt-out key closed', async () => {
        await authFeature.execute(context())
        const config = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        expect(config).toMatch(/allowUnverifiedRegistration: false/)
    })

    it('tells a project pulled from an older auth that signup now needs verification', async () => {
        expect(breakingFrom(authFeature, '1.13.0', await pull('1.13.0'))).toContain(REGISTRATION_VERIFICATION_ACTION)
        expect(breakingFrom(authFeature, '1.14.0', await pull('1.14.0'))).not.toContain(REGISTRATION_VERIFICATION_ACTION)
    })
})
