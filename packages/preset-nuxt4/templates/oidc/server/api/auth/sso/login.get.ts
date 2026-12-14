import { ssoAuthorizeUrl, ssoConfig } from '#server/utils/sso'

export default defineEventHandler(async (event) => {
    const cfg = ssoConfig(event)
    if (!cfg) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    return sendRedirect(event, await ssoAuthorizeUrl(event, cfg))
})
