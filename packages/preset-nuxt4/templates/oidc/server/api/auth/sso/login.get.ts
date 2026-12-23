import { markSsoSilentAttempt, ssoAuthorizeUrl, ssoConfig } from '#server/utils/sso'
import { ssoReturnPath, ssoSilentAllowed } from '#server/utils/sso-policy'

/** `?to=<path>` opens that page after sign-in; `?silent=1` signs in without interaction or falls back to `/login`. */
export default defineEventHandler(async (event) => {
    const query = getQuery(event)
    const silent = query.silent === '1'
    const returnTo = ssoReturnPath(query.to)

    const cfg = ssoConfig(event)
    if (!cfg) {
        if (silent) return sendRedirect(event, '/login')
        throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    }
    if (!silent) return sendRedirect(event, await ssoAuthorizeUrl(event, cfg, { silent, returnTo }))

    if (!ssoSilentAllowed(cfg, markSsoSilentAttempt(event, cfg))) return sendRedirect(event, '/login')
    try {
        return await sendRedirect(event, await ssoAuthorizeUrl(event, cfg, { silent, returnTo }))
    } catch (err) {
        console.error('[sso] automatic sign-in failed, showing the login page', err)
        return sendRedirect(event, '/login')
    }
})
