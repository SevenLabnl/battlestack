import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { applyPlugin, BattlestackRegistries, finalizeRegistries } from '@battlestack/core'
import preset from '../src/index.js'
import { authFeature } from '../src/features/auth.js'
import { mockRunContext } from './test-utils.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const TEMPLATES = path.resolve(here, '../templates')
const read = (rel: string) => readFile(path.join(TEMPLATES, rel), 'utf8')

/** The part of a route inside its `db.transaction(...)` callback. */
function insideTransaction(src: string): string {
    const start = src.indexOf('db.transaction(')
    expect(start).toBeGreaterThan(-1)
    return src.slice(start)
}

describe('security-relevant changes are audited inside their transaction', () => {
    it('user-admin PUT logs role, email and password changes in the update transaction', async () => {
        const src = await read('user-admin/server/api/users/[id].put.ts')
        expect(src).not.toMatch(/tryLogAudit/)
        const tx = insideTransaction(src)
        for (const action of ['user.email.changed', 'user.password.changed', 'user.role.changed']) {
            expect(tx).toContain(`logAuditInTx(tx, event, '${action}'`)
        }
    })

    it('user-admin PUT ends the user\'s other sessions on a role, email or password change', async () => {
        const src = await read('user-admin/server/api/users/[id].put.ts')
        expect(src).toMatch(/const roleChanged = body\.role !== undefined && body\.role !== existing\.role/)
        const tx = insideTransaction(src)
        expect(tx).toMatch(/if \(credentialsChanged \|\| roleChanged\) \{[\s\S]*?tx\s*\.delete\(sessions\)/)
        expect(tx).toMatch(/ne\(sessions\.id, currentId\)/)
    })

    it('user-admin PUT rewrites the caller\'s own cookie, which carries the role, after a change to their own account', async () => {
        const src = await read('user-admin/server/api/users/[id].put.ts')
        const after = src.slice(src.indexOf('if (!updated)'))
        expect(after).toMatch(/if \(isSelf\) \{\s*await setUserSession\(event, \{ user: \{ \.\.\.session\.user, email: updated\.email, name: updated\.name, role: updated\.role as Role \} \}\)/)
    })

    it('the role a route checks comes from the sealed cookie, not from a per-request database read', async () => {
        const revocation = await read('auth/server/middleware/02.session-revocation.ts')
        expect(revocation).not.toMatch(/users\.role/)
        const requireRole = await read('auth/server/utils/auth.ts')
        expect(requireRole).toMatch(/const session = await requireUserSession\(event\)\s*if \(!session\.user\.role/)
    })

    it.each([
        ['auth-2fa/server/api/auth/2fa/verify.post.ts', 'user.totp.enabled'],
        ['auth-2fa/server/api/auth/2fa/disable.post.ts', 'user.totp.disabled'],
        ['auth-2fa/server/api/auth/2fa/backup-codes/generate.post.ts', 'user.backup-codes.generated'],
    ])('%s logs %s in its transaction', async (rel, action) => {
        const src = await read(rel)
        expect(src).not.toMatch(/tryLogAudit/)
        expect(insideTransaction(src)).toContain(`logAuditInTx(tx, event, '${action}'`)
    })

    it('the required insert writes through the transaction and does not swallow errors', async () => {
        const src = await read('audit-log/server/utils/audit.ts')
        const fn = src.slice(src.indexOf('export async function logRequiredAudit('))
        expect(fn).toMatch(/await tx\.insert\(auditEvents\)/)
        expect(fn).not.toMatch(/catch/)
    })

    it('indexes audit_events for listing by action and by time', async () => {
        const src = await read('audit-log/server/database/schema/audit-log.ts')
        expect(src).toMatch(/index\('audit_events_action_created_at_idx'\)\.on\(t\.action, t\.createdAt\)/)
        expect(src).toMatch(/index\('audit_events_created_at_idx'\)\.on\(t\.createdAt\)/)
    })
})

describe('server/utils/audit.ts', () => {
    it('exports what the audit bridge imports, from nuxt4:audit-log and from the stub nuxt4:auth writes without it', async () => {
        const bridge = await read('auth/server/utils/audit-bridge.ts')
        const names = /import \{ ([^}]+) \} from '#server\/utils\/audit'/.exec(bridge)![1]!.split(',').map((n) => n.trim())
        expect(names).toEqual(['logAuditEvent', 'logRequiredAudit'])

        const projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-audit-stub-'))
        try {
            await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n')
            const registries = new BattlestackRegistries()
            const { extensions } = applyPlugin(preset, 'bundled', registries)
            expect(finalizeRegistries(registries, extensions)).toEqual([])
            await authFeature.execute(mockRunContext({
                projectDir,
                registries,
                framework: registries.frameworks.get('nuxt4'),
                template: registries.templates.get('nuxt4-fullstack'),
                enabledFeatures: new Set([registries.features.get('nuxt4:auth').fqid]),
                state: { packageManager: 'pnpm' },
            }))
            const stub = await readFile(path.join(projectDir, 'server/utils/audit.ts'), 'utf8')
            const real = await read('audit-log/server/utils/audit.ts')
            for (const name of names) {
                expect(stub).toContain(`export async function ${name}(`)
                expect(real).toContain(`export async function ${name}(`)
            }
        } finally {
            await rm(projectDir, { recursive: true, force: true })
        }
    })
})
