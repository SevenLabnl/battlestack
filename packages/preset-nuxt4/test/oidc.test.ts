import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyPlugin, finalizeRegistries } from '@battlestack/core/plugin.js'
import { BattlestackRegistries } from '@battlestack/core/registry.js'
import { CLIError } from '@battlestack/core/utils/errors.js'
import { MANIFEST_PATH } from '@battlestack/core/manifest.js'
import { type InstalledFeatureRecord } from '@battlestack/core/types/feature.js'
import { type ProjectManifest } from '@battlestack/core/types/project-manifest.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { updateLedger } from '@battlestack/core/utils/templates.js'
import presetNuxt4 from '../src/index.js'
import { AUTH_HOOKS_VERSION, oidcFeature } from '../src/features/oidc.js'
import { authFeature } from '../src/features/auth.js'
import { OAUTH_NO_EMAIL_LINK_SINCE, oauthFeature } from '../src/features/oauth.js'
import { mockRunContext } from './test-utils.js'

let registries: BattlestackRegistries
let projectDir: string

beforeAll(() => {
    registries = new BattlestackRegistries()
    const { extensions } = applyPlugin(presetNuxt4, 'bundled', registries)
    expect(finalizeRegistries(registries, extensions)).toEqual([])
})

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-oidc-test-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n', 'utf8')
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function ctx(): RunContext {
    return mockRunContext({ projectDir, registries, enabledFeatures: new Set(['nuxt4:auth', 'nuxt4:oidc']) })
}

async function withAuthRecord(version: string): Promise<void> {
    const manifest: ProjectManifest = {
        schemaVersion: 1,
        cliVersion: '0.0.0',
        framework: 'nuxt4',
        template: 'nuxt4-fullstack',
        packageManager: 'pnpm',
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        features: [{ id: registries.features.get('nuxt4:auth').fqid, version, files: {} }],
    }
    const file = path.join(projectDir, MANIFEST_PATH)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(manifest), 'utf8')
}

describe('nuxt4:oidc', () => {
    it('is opt-in: offered by the templates with auth, enabled by default in none', () => {
        const id = registries.features.get('nuxt4:oidc').fqid
        const offering = registries.templates.all().filter((t) => t.optionalFeatures.includes(id))
        expect(offering.map((t) => t.id).sort()).toEqual(['nuxt4-ai', 'nuxt4-fullstack'])
        for (const t of registries.templates.all()) {
            expect(t.requiredFeatures).not.toContain(id)
            expect(t.defaultEnabledOptional ?? []).not.toContain(id)
        }
        expect(registries.frameworks.get('nuxt4').supportedFeatures).toContain(id)
    })

    it('emits the SSO server code and leaves the button off in nuxt.config', async () => {
        await oidcFeature.execute(ctx())
        for (const rel of [
            'server/utils/sso.ts',
            'server/api/auth/sso/callback.get.ts',
            'server/api/auth/sso/backchannel-logout.post.ts',
            'server/plugins/sso-auth-hooks.ts',
            'server/middleware/00.sso-backchannel.ts',
            'server/database/schema/sso-identities.ts',
        ]) {
            await expect(access(path.join(projectDir, rel))).resolves.toBeUndefined()
        }
        const config = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        expect(config).toMatch(/sso:\s*\{[^}]*issuer: ''/)
        expect(config).toMatch(/sso:\s*\{\s*enabled: false/)
        expect(config).toMatch(/linkByEmail: false/)
        await expect(access(path.join(projectDir, 'server/api/auth/oauth/github.get.ts'))).rejects.toThrow()
    })

    it('refuses a project whose nuxt4:auth predates the login hooks', async () => {
        await withAuthRecord('1.11.2')
        await expect(oidcFeature.execute(ctx())).rejects.toThrow(CLIError)
        await expect(access(path.join(projectDir, 'server/utils/sso.ts'))).rejects.toThrow()
    })

    it('accepts a project on the hooks version', async () => {
        await withAuthRecord(AUTH_HOOKS_VERSION)
        await oidcFeature.execute(ctx())
        await expect(access(path.join(projectDir, 'server/utils/sso.ts'))).resolves.toBeUndefined()
    })

    it('the hooks version is the nuxt4:auth version that ships them', () => {
        expect(authFeature.version).toBe(AUTH_HOOKS_VERSION)
    })
})

describe('nuxt4:oauth next to nuxt4:oidc', () => {
    it('ships no SSO code and its own linking setting, off by default', async () => {
        await oauthFeature.execute(ctx())
        await expect(access(path.join(projectDir, 'server/api/auth/oauth/github.get.ts'))).resolves.toBeUndefined()
        await expect(access(path.join(projectDir, 'server/utils/sso.ts'))).rejects.toThrow()
        const config = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        expect(config).toMatch(/oauth:\s*\{\s*linkByEmail: false/)
        expect(config).not.toMatch(/issuer/)
    })
})

describe('nuxt4:oauth: the email-linking change on an existing project', () => {
    async function pullFrom(version: string): Promise<string[]> {
        const c = ctx()
        const prev: InstalledFeatureRecord = { id: 'nuxt4:oauth', version, files: {} }
        await oauthFeature.update!(c, prev)
        return updateLedger(c).suggestions
    }

    it('lists the step on the pull that crosses the change', async () => {
        const steps = await pullFrom('1.0.5')
        expect(steps).toHaveLength(1)
        expect(steps[0]).toContain('NUXT_OAUTH_LINK_BY_EMAIL=true')
    })

    it('says nothing to a project already past it', async () => {
        expect(await pullFrom(OAUTH_NO_EMAIL_LINK_SINCE)).toHaveLength(0)
    })
})
