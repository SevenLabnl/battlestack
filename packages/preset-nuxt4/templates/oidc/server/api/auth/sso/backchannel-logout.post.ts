import { ssoBackchannelLogout, ssoConfig } from '#server/utils/sso'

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
        console.warn('[sso] rejected logout_token', (err as Error).message)
        throw createError({ statusCode: 400, statusMessage: 'invalid_request' })
    }
    return ''
})
