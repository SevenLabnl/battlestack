import { isSsoLinked, ssoConfig, ssoEndSessionUrl, ssoSessionAllowed } from '#server/utils/sso'
import { tryLogAudit } from '#server/utils/audit-bridge'

export default defineNitroPlugin((nitroApp) => {
    // A linked account signs in through the provider only, also while the SSO config is missing or broken.
    nitroApp.hooks.hook('auth:password-login', async ({ event, user }) => {
        if (!(await isSsoLinked(user.id))) return
        await tryLogAudit(event, 'user.login.fail', user.id, { email: user.email, reason: 'sso_required' })
        throw createError({ statusCode: 403, statusMessage: 'Sign in with SSO', data: { code: 'SSO_REQUIRED' } })
    })

    // Every other way in (passkey, magic link, OAuth, password reset) ends in createDbSession.
    // `battlestack login` (method `dev-login`) is let through in `nuxt dev` only; production compiles it out.
    nitroApp.hooks.hook('auth:session-create', async ({ userId, method }) => {
        if (method === 'sso' || (import.meta.dev && method === 'dev-login')) return
        if (!(await isSsoLinked(userId))) return
        throw createError({ statusCode: 403, statusMessage: 'Sign in with SSO', data: { code: 'SSO_REQUIRED' } })
    })

    nitroApp.hooks.hook('auth:session-live', async (ctx) => {
        if (!(await ssoSessionAllowed(ssoConfig(), ctx.userId, ctx.sessionId))) ctx.live = false
    })

    // Runs before the session row is deleted: the sign-in it looks up goes with it.
    nitroApp.hooks.hook('auth:logout', async (ctx) => {
        const cfg = ssoConfig(ctx.event)
        if (!cfg || !ctx.sessionId) return
        const url = await ssoEndSessionUrl(cfg, ctx.sessionId)
        if (url) ctx.redirectTo = url
    })
})
