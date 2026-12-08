import { sendRedirect } from 'nuxt/server'
import { signInWithOAuth } from '#server/utils/oauth-link'
import { oauthRefusalPath } from '#server/utils/oauth-policy'
import { tryLogAudit } from '#server/utils/audit-bridge'

export default defineOAuthGitHubEventHandler({
    async onSuccess(event, { user: gh }) {
        // GitHub only lets a verified address be the public email; the fallback never matches a local account.
        const email = (gh.email as string | null) ?? `${gh.login}@users.noreply.github.com`
        const result = await signInWithOAuth(toH3Event(event), {
            provider: 'github',
            providerUserId: String(gh.id),
            email,
            emailVerified: Boolean(gh.email) && gh.email_verified !== false,
            syntheticEmail: !gh.email,
            name: (gh.name as string | null) ?? gh.login,
        })
        if (typeof result === 'string') return sendRedirect(event, oauthRefusalPath(result))
        await tryLogAudit(event, 'auth.oauth.signin', result.userId, { provider: 'github' })
        return sendRedirect(event, '/dashboard')
    },
    onError(event, error) {
        console.error('[oauth:github] callback error', error)
        return sendRedirect(event, '/login?oauth_error=provider_error')
    },
})
