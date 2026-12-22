import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
    applyPlugin,
    BattlestackRegistries,
    CLIError,
    finalizeRegistries,
    MANIFEST_PATH,
    type ProjectManifest,
    type RunContext,
} from '@battlestack/core'
import presetNuxt4 from '../src/index.js'
import { AUDIT_IN_TX_SINCE, authFeature, versionBelow } from '../src/features/auth.js'
import { auditLogFeature } from '../src/features/audit-log.js'
import { auth2faFeature } from '../src/features/auth-2fa.js'
import { userAdminFeature } from '../src/features/user-admin.js'
import { mockRunContext } from './test-utils.js'

let registries: BattlestackRegistries
let projectDir: string

beforeAll(() => {
    registries = new BattlestackRegistries()
    const { extensions } = applyPlugin(presetNuxt4, 'bundled', registries)
    expect(finalizeRegistries(registries, extensions)).toEqual([])
})

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-audit-floor-test-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n', 'utf8')
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function ctx(): RunContext {
    return mockRunContext({ projectDir, registries, enabledFeatures: new Set(['nuxt4:auth', 'nuxt4:audit-log', 'nuxt4:user-admin', 'nuxt4:auth-2fa']) })
}

async function installed(versions: Record<string, string>): Promise<void> {
    const manifest: ProjectManifest = {
        schemaVersion: 1,
        cliVersion: '0.0.0',
        framework: 'nuxt4',
        template: 'nuxt4-fullstack',
        packageManager: 'pnpm',
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        features: Object.entries(versions).map(([id, version]) => ({ id: registries.features.get(id).fqid, version, files: {} })),
    }
    const file = path.join(projectDir, MANIFEST_PATH)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(manifest), 'utf8')
}

describe('adding a feature that audits inside a transaction', () => {
    it('ships the floors with the current features', () => {
        expect(versionBelow(authFeature.version, AUDIT_IN_TX_SINCE['nuxt4:auth'])).toBe(false)
        expect(versionBelow(auditLogFeature.version, AUDIT_IN_TX_SINCE['nuxt4:audit-log'])).toBe(false)
    })

    it('refuses user-admin next to an older nuxt4:auth or nuxt4:audit-log', async () => {
        await installed({ 'nuxt4:auth': '1.13.0', 'nuxt4:audit-log': AUDIT_IN_TX_SINCE['nuxt4:audit-log'] })
        await expect(userAdminFeature.execute(ctx())).rejects.toThrow(CLIError)
        await installed({ 'nuxt4:auth': AUDIT_IN_TX_SINCE['nuxt4:auth'], 'nuxt4:audit-log': '1.0.3' })
        await expect(userAdminFeature.execute(ctx())).rejects.toThrow(/nuxt4:audit-log 1\.0\.4 or later.*battlestack pull/)
        await expect(access(path.join(projectDir, 'server/api/users/[id].put.ts'))).rejects.toThrow()
    })

    it('refuses auth-2fa next to an older nuxt4:auth', async () => {
        await installed({ 'nuxt4:auth': '1.13.0' })
        await expect(auth2faFeature.execute(ctx())).rejects.toThrow(/nuxt4:auth 1\.14\.0 or later/)
    })

    it('accepts both on the floor versions', async () => {
        await installed(AUDIT_IN_TX_SINCE)
        await userAdminFeature.execute(ctx())
        await auth2faFeature.execute(ctx())
        await expect(access(path.join(projectDir, 'server/api/users/[id].put.ts'))).resolves.toBeUndefined()
        await expect(access(path.join(projectDir, 'server/api/auth/2fa/disable.post.ts'))).resolves.toBeUndefined()
    })
})
