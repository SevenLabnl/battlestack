import { isSsoLinked, ssoConfig, ssoEndSessionUrl, ssoSessionAllowed } from '#server/utils/sso'
import { tryLogAudit } from '#server/utils/audit-bridge'

export default defineNitroPlugin((nitroApp) => {
    // A linked account signs in through the provider only.
    nitroApp.hooks.hook('auth:password-login', async ({ event, user }) => {
        if (!ssoConfig(event) || !(await isSsoLinked(user.id))) return
        await tryLogAudit(event, 'user.login.fail', user.id, { email: user.email, reason: 'sso_required' })
        throw createError({ statusCode: 403, statusMessage: 'Sign in with SSO', data: { code: 'SSO_REQUIRED' } })
    })

    // Every other way in (passkey, magic link, OAuth, password reset) ends in createDbSession.
    nitroApp.hooks.hook('auth:session-create', async ({ event, userId, method }) => {
        if (method === 'sso' || !ssoConfig(event) || !(await isSsoLinked(userId))) return
        throw createError({ statusCode: 403, statusMessage: 'Sign in with SSO', data: { code: 'SSO_REQUIRED' } })
    })

    nitroApp.hooks.hook('auth:session-live', async (ctx) => {
        const cfg = ssoConfig()
        if (cfg && !(await ssoSessionAllowed(cfg, ctx.userId, ctx.sessionId))) ctx.live = false
    })

    // Runs before the session row is deleted: the sign-in it looks up goes with it.
    nitroApp.hooks.hook('auth:logout', async (ctx) => {
        const cfg = ssoConfig(ctx.event)
        if (!cfg || !ctx.sessionId) return
        const url = await ssoEndSessionUrl(cfg, ctx.sessionId)
        if (url) ctx.redirectTo = url
    })
})
