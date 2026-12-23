import { consumeSsoState, recordSsoLogin, ssoCompleteSignIn, ssoConfig, SsoError, ssoRoleFor, upsertSsoUser } from '#server/utils/sso'
import { ssoNeedsInteraction } from '#server/utils/sso-policy'
import { createDbSession } from '#server/utils/auth'
import { tryLogAudit } from '#server/utils/audit-bridge'

export default defineEventHandler(async (event) => {
    const cfg = ssoConfig(event)
    if (!cfg) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

    const query = getQuery(event)
    const saved = consumeSsoState(event, query.state)

    const refuse = async (code: string, email?: string) => {
        await tryLogAudit(event, 'user.login.fail', null, { method: 'sso', reason: code, email })
        return sendRedirect(event, `/login?sso_error=${code}`)
    }

    if (saved?.silent && ssoNeedsInteraction(query.error)) return sendRedirect(event, '/login')
    if (query.error || typeof query.code !== 'string') return refuse('provider_error')
    if (!saved) return refuse('invalid_state')

    let email: string | undefined
    try {
        const signIn = await ssoCompleteSignIn(cfg, query.code, saved)
        email = signIn.claims.email
        const role = ssoRoleFor(cfg, signIn.claims.groups)
        const { user, outcome, previousRole } = await upsertSsoUser(cfg, signIn.claims, role)

        const sessionId = await createDbSession(user.id, event, { method: 'sso' })
        await recordSsoLogin(cfg, sessionId, user.id, signIn)
        await setUserSession(event, {
            user: { id: user.id, email: user.email, name: user.name, role },
            secure: { sessionId },
            loggedInAt: Date.now(),
        })
        await tryLogAudit(event, 'user.login.success', user.id, {
            method: 'sso',
            account: outcome,
            ...(previousRole !== role ? { roleChanged: { from: previousRole, to: role } } : {}),
        })
        return sendRedirect(event, saved.returnTo)
    } catch (err) {
        if (err instanceof SsoError) return refuse(err.code, email)
        console.error('[sso] callback failed', err)
        return refuse('provider_error', email)
    }
})
