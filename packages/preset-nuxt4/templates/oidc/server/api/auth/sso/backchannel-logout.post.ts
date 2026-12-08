import { ssoBackchannelLogout, ssoConfig } from '#server/utils/sso'
import { SsoLogoutTokenError } from '#server/utils/sso-jwt'

/** OIDC Back-Channel Logout 1.0: the provider POSTs a `logout_token` when a sign-in ends there. */
export default defineEventHandler(async (event) => {
    const cfg = ssoConfig(event)
    if (!cfg) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    setResponseHeader(event, 'Cache-Control', 'no-store')

    const body = await readBody<Record<string, unknown> | string | null>(event).catch(() => null)
    const token = typeof body === 'string'
        ? new URLSearchParams(body).get('logout_token')
        : body?.logout_token
    if (typeof token !== 'string' || !token) {
        throw createError({ statusCode: 400, statusMessage: 'invalid_request' })
    }
    try {
        await ssoBackchannelLogout(cfg, token)
    } catch (err) {
        if (err instanceof SsoLogoutTokenError) {
            console.warn('[sso] rejected logout_token', err.message)
            throw createError({ statusCode: 400, statusMessage: 'invalid_request' })
        }
        // Not the token's fault (discovery, key set, database): a 5xx leaves the provider free to retry.
        console.error('[sso] back-channel logout failed', err)
        throw createError({ statusCode: 503, statusMessage: 'temporarily_unavailable' })
    }
    return ''
})
