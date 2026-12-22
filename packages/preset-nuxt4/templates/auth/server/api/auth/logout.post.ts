import { eq } from 'drizzle-orm'
import { db } from '#server/database/client'
import { sessions } from '#server/database/schema/sessions'
import { tryLogAudit } from '#server/utils/audit-bridge'

export default defineEventHandler(async (event) => {
    const session = await getUserSession(event)
    const userId = session.user?.id ?? null
    const sessionId = (session as { secure?: { sessionId?: string } }).secure?.sessionId
    const hookCtx: { event: typeof event, userId: string | null, sessionId: string | null, redirectTo?: string }
        = { event, userId, sessionId: sessionId ?? null }
    try {
        await useNitroApp().hooks?.callHook('auth:logout', hookCtx)
    } catch (err) {
        // A listener failing must not keep the user signed in here.
        console.error('[auth] auth:logout listener failed', err)
    }
    if (sessionId) {
        await db.delete(sessions).where(eq(sessions.id, sessionId))
    }
    await clearUserSession(event)
    await tryLogAudit(event, 'user.logout', userId)
    return hookCtx.redirectTo ? { ok: true, redirectTo: hookCtx.redirectTo } : { ok: true }
})
