import { ssoConfig, ssoSessionAllowed } from '#server/utils/sso'

const LOGOUT_PATH = '/api/auth/logout'

/**
 * - An account linked to SSO may only hold sessions minted by the SSO callback; any other session for it is dropped.
 * - An SSO session ends once its sign-in is gone (logout, back-channel logout) or the periodic re-check with the
 *   provider fails.
 * - The session's role follows `users.role` on every request, so a demotion found by any re-check applies here.
 * WebSockets skip server middleware; `server/plugins/sso-auth-hooks.ts` applies the same rule there.
 */
export default defineEventHandler(async (event) => {
    // Logout must still find its session to send the user to the provider's end-session endpoint.
    if (event.method === 'POST' && event.path.split('?')[0] === LOGOUT_PATH) return

    const session = await getUserSession(event)
    const userId = session.user?.id
    if (!userId) return

    const result = await ssoSessionAllowed(ssoConfig(event), userId, session.secure?.sessionId ?? null)
    if (result) {
        if (result.role !== session.user?.role) {
            await setUserSession(event, { user: { ...session.user, id: userId, email: session.user?.email ?? '', role: result.role } })
        }
        return
    }

    // Same as 02.session-revocation: continue signed out, and refuse only if the session could not be cleared.
    await clearUserSession(event)
    if ((await getUserSession(event)).user) {
        throw createError({ statusCode: 401, statusMessage: 'Unauthorized', data: { code: 'SSO_REQUIRED' } })
    }
})
