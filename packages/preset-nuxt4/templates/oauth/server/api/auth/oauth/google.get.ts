import { sendRedirect } from 'nuxt/server'
import { signInWithOAuth } from '#server/utils/oauth-link'
import { oauthRefusalPath } from '#server/utils/oauth-policy'
import { tryLogAudit } from '#server/utils/audit-bridge'

export default defineOAuthGoogleEventHandler({
    async onSuccess(event, { user: g }) {
        const email = (g.email as string | undefined) ?? ''
        if (!email) return sendRedirect(event, '/login?oauth_error=provider_error')
        const result = await signInWithOAuth(toH3Event(event), {
            provider: 'google',
            providerUserId: String(g.sub),
            email,
            emailVerified: g.email_verified === true,
            name: (g.name as string | undefined) ?? email.split('@')[0]!,
        })
        if (typeof result === 'string') return sendRedirect(event, oauthRefusalPath(result))
        await tryLogAudit(event, 'auth.oauth.signin', result.userId, { provider: 'google' })
        return sendRedirect(event, '/dashboard')
    },
    onError(event, error) {
        console.error('[oauth:google] callback error', error)
        return sendRedirect(event, '/login?oauth_error=provider_error')
    },
})
