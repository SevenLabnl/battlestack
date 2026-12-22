import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Feature } from '@battlestack/core'
import { auditLogFeature } from '../src/features/audit-log.js'
import { authPasskeysFeature } from '../src/features/auth-passkeys.js'
import { authRecoveryFeature } from '../src/features/auth-recovery.js'
import { authVerificationFeature } from '../src/features/auth-verification.js'
import { chatFeature } from '../src/features/chat.js'
import { dashboardShellFeature } from '../src/features/dashboard-shell.js'
import { mastraFeature } from '../src/features/mastra.js'
import { oauthFeature } from '../src/features/oauth.js'
import { oidcFeature } from '../src/features/oidc.js'
import { promptsFeature } from '../src/features/prompts.js'
import { ragFeature } from '../src/features/rag.js'
import { userAdminFeature } from '../src/features/user-admin.js'
import { patchNuxtConfig, unsetRuntimePublicFlags } from '../src/utils/nuxt-config.js'
import { mockRunContext } from './test-utils.js'

let dir: string

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-remove-flags-'))
})

afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
})

const BASE = `export default defineNuxtConfig({
    runtimeConfig: {
        public: {
            appUrl: '',
        },
    },
})
`

const configPath = (): string => path.join(dir, 'nuxt.config.ts')

/** Each feature with the public flag its `execute` merges into `runtimeConfig.public`. */
const FLAGS: Array<[Feature, Record<string, unknown>]> = [
    [chatFeature, { chat: true }],
    [ragFeature, { rag: true }],
    [promptsFeature, { promptMgmt: true }],
    [auditLogFeature, { auditLog: true }],
    [userAdminFeature, { userAdmin: true }],
    [authPasskeysFeature, { authPasskeys: true }],
    [authRecoveryFeature, { authRecovery: true }],
    [authVerificationFeature, { authVerification: true }],
    [oauthFeature, { oauthProviders: { github: true, google: true } }],
    [oidcFeature, { sso: { enabled: false, label: '' } }],
    [mastraFeature, { mastraAdmin: true }],
    [dashboardShellFeature, { dashboard: true }],
]

describe('a feature\'s remove hook undoes its public runtime flag', () => {
    it.each(FLAGS.map(([f, flag]) => [f.id, f, flag] as const))('%s', async (_id, feature, flag) => {
        await writeFile(configPath(), BASE, 'utf8')
        await patchNuxtConfig(dir, (c) => c.mergeRuntimePublic(flag))
        expect(await readFile(configPath(), 'utf8')).toContain(`${Object.keys(flag)[0]}:`)

        await feature.remove!(mockRunContext({ projectDir: dir }))

        const after = await readFile(configPath(), 'utf8')
        expect(after).not.toContain(`${Object.keys(flag)[0]}:`)
        expect(after).toContain('appUrl: \'\'')
    })
})

describe('unsetRuntimePublicFlags', () => {
    it('leaves a config without the flag byte-for-byte alone', async () => {
        const source = BASE.replace('export default', '// keep me\nexport default')
        await writeFile(configPath(), source, 'utf8')
        await unsetRuntimePublicFlags(dir, ['chat'])
        expect(await readFile(configPath(), 'utf8')).toBe(source)
    })

    it('keeps the linted trailing comma on what becomes the last key', async () => {
        await writeFile(configPath(), BASE.replace("appUrl: '',", "appUrl: '',\n            chat: true,"), 'utf8')
        await unsetRuntimePublicFlags(dir, ['chat'])
        expect(await readFile(configPath(), 'utf8')).toBe(BASE)
    })

    it('leaves a config whose runtimeConfig is not an object literal alone', async () => {
        const source = 'const rc = { public: { chat: true } }\nexport default defineNuxtConfig({\n    runtimeConfig: rc,\n})\n'
        await writeFile(configPath(), source, 'utf8')
        await unsetRuntimePublicFlags(dir, ['chat'])
        expect(await readFile(configPath(), 'utf8')).toBe(source)
    })

    it('does nothing without a nuxt.config.ts', async () => {
        await expect(unsetRuntimePublicFlags(dir, ['chat'])).resolves.toBeUndefined()
    })
})

describe('removing nuxt4:audit-log', () => {
    const auditPath = (): string => path.join(dir, 'server/utils/audit.ts')
    const remove = (...enabled: string[]): Promise<void> =>
        auditLogFeature.remove!(mockRunContext({ projectDir: dir, enabledFeatures: new Set(enabled) }))

    beforeEach(async () => {
        await writeFile(configPath(), BASE, 'utf8')
    })

    it('leaves the no-op module that the auth audit bridge imports', async () => {
        await remove('nuxt4:auth')
        const stub = await readFile(auditPath(), 'utf8')
        expect(stub).toContain('export async function logAuditEvent(')
        expect(stub).toContain('export async function logRequiredAudit(')
    })

    it('keeps an edited audit.ts that was left on disk', async () => {
        await mkdir(path.dirname(auditPath()), { recursive: true })
        await writeFile(auditPath(), '// mine\n', 'utf8')
        await remove('nuxt4:auth')
        expect(await readFile(auditPath(), 'utf8')).toBe('// mine\n')
    })

    it('writes nothing when auth is not installed', async () => {
        await remove()
        await expect(readFile(auditPath(), 'utf8')).rejects.toThrow('ENOENT')
    })
})
