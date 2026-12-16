import type { H3Event } from 'h3'
import type { RequestEvent } from 'nuxt/server'
import { logAuditEvent, logRequiredAudit } from '#server/utils/audit'
import { toH3Event } from '#server/utils/auth'

export interface TryLogAuditOptions {
    onError?: (err: Error) => void
}

/** Log an audit event when `nuxt:audit-log` is installed; no-op otherwise. */
export async function tryLogAudit(
    event: H3Event | RequestEvent | null,
    action: string,
    userId: string | null,
    metadata?: Record<string, unknown>,
    opts?: TryLogAuditOptions,
): Promise<void> {
    if (useRuntimeConfig().public.auditLog !== true) return
    try {
        await logAuditEvent(
            event && toH3Event(event),
            action as Parameters<typeof logAuditEvent>[1],
            userId,
            metadata,
        )
    } catch (err) {
        opts?.onError?.(err instanceof Error ? err : new Error(String(err)))
    }
}

/**
 * Log an audit event inside the caller's transaction when `nuxt:audit-log` is installed; no-op otherwise.
 * A failed insert throws, which rolls the change back: use it for changes that must not go unrecorded.
 */
export async function logAuditInTx(
    tx: Parameters<typeof logRequiredAudit>[0],
    event: H3Event | RequestEvent | null,
    action: string,
    userId: string | null,
    metadata?: Record<string, unknown>,
): Promise<void> {
    if (useRuntimeConfig().public.auditLog !== true) return
    await logRequiredAudit(
        tx,
        event && toH3Event(event),
        action as Parameters<typeof logRequiredAudit>[2],
        userId,
        metadata,
    )
}
