import path from 'node:path'
import { emitAuditStub } from './auth.js'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig, unsetRuntimePublicFlags } from '../utils/nuxt-config.js'
import type { Feature } from '@battlestack/core'
import { exists, isFeatureEnabled, STAGE } from '@battlestack/core'

/** Append-only audit trail. */
export const auditLogFeature: Feature = {
    id: 'nuxt4:audit-log',
    version: '1.0.4',
    label: 'Audit log (security events)',
    description: 'Append-only trail of login, signup, role changes, and passkey events.',
    frameworks: ['nuxt4'],
    stage: STAGE.DATABASE,
    requires: ['nuxt4:database'],
    failureIsNonFatal: true,

    collectDocs() {
        return [
            {
                heading: 'Audit log',
                body: [
                    'Append-only `audit_events` table, indexed on user, on action plus time, and on time. Auth-relevant events (login, signup, role change, TOTP toggle, passkey register, etc.) are inserted by `server/utils/audit.ts`.',
                    '',
                    '- `logAuditEvent` (through `tryLogAudit`) is best-effort: a failed insert is logged to `console.error` and the request proceeds normally. Used for logins, logouts and other events.',
                    '- `logRequiredAudit(tx, ...)` (through `logAuditInTx`) inserts inside the caller\'s transaction and throws on failure, so the change rolls back with it. Used for role, email and password changes in user admin and for enabling or disabling 2FA and new backup codes. Use it for any change of your own that must not go unrecorded.',
                    '',
                    '- `GET /api/audit/me`: last 50 events for the calling user (used by `/dashboard/security`)',
                    '',
                    'Query everything via `battlestack db:studio` or psql. No retention policy yet, so the table grows unbounded.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await emitTemplate(ctx, 'nuxt4:audit-log', import.meta.url, 'audit-log')
        await flagAuditEnabled(ctx.projectDir)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, 'nuxt4:audit-log', import.meta.url, 'audit-log', prev)
        await flagAuditEnabled(ctx.projectDir)
        return result
    },

    async remove(ctx) {
        await unsetRuntimePublicFlags(ctx.projectDir, ['auditLog'])
        // `audit-bridge.ts` from `nuxt4:auth` imports this path; an edited copy stays.
        const kept = await exists(path.join(ctx.projectDir, 'server/utils/audit.ts'))
        if (isFeatureEnabled(ctx, 'nuxt4:auth') && !kept) await emitAuditStub(ctx)
    },
}

async function flagAuditEnabled(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => c.mergeRuntimePublic({ auditLog: true }))
}
