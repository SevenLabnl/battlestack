import { and, eq, sql } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { db } from '#server/database/client'
import { users, Role, type Role as RoleT } from '#server/database/schema/users'
import { oauthAccounts } from '#server/database/schema/oauth-accounts'
import { createDbSession } from '#server/utils/auth'
import { normalizeEmail, oauthAccountDecision, type OAuthRefusal } from '#server/utils/oauth-policy'

export interface OAuthProfile {
    provider: 'github' | 'google'
    providerUserId: string
    email: string
    emailVerified: boolean
    /** A stand-in address unique to this identity (GitHub's noreply fallback); never links to a local account. */
    syntheticEmail?: boolean
    name: string
}

/** Whether a first sign-in may link to an existing local account with the same email (`NUXT_OAUTH_LINK_BY_EMAIL`). */
export function oauthLinkByEmail(): boolean {
    const value = (useRuntimeConfig().oauth as { linkByEmail?: unknown } | undefined)?.linkByEmail
    return value === true || value === 'true'
}

/**
 * Find or create the account for a provider identity and start a session, or say why not. The link is stored
 * only after the session was allowed, so a refused sign-in leaves no link behind.
 */
export async function signInWithOAuth(event: H3Event, profile: OAuthProfile): Promise<{ userId: string } | OAuthRefusal> {
    const email = normalizeEmail(profile.email)
    const [link] = await db
        .select({ user: users })
        .from(oauthAccounts)
        .innerJoin(users, eq(oauthAccounts.userId, users.id))
        .where(and(eq(oauthAccounts.provider, profile.provider), eq(oauthAccounts.providerUserId, profile.providerUserId)))
        .limit(1)
    const [existing] = link
        ? []
        : await db.select().from(users).where(sql`lower(${users.email}) = ${email}`).limit(1)

    const decision = oauthAccountDecision({
        linked: link !== undefined,
        emailTaken: existing !== undefined,
        emailVerified: profile.emailVerified,
        syntheticEmail: profile.syntheticEmail === true,
        linkByEmail: oauthLinkByEmail(),
    })
    if (decision === 'email_in_use' || decision === 'email_unverified') return decision

    let user = link?.user ?? existing
    if (decision === 'create') {
        ;[user] = await db
            .insert(users)
            .values({ email, name: profile.name, passwordHash: '', role: Role.User })
            .returning()
    }
    if (!user) throw createError({ statusCode: 500, statusMessage: 'Failed to create user' })

    let sessionId: string
    try {
        sessionId = await createDbSession(user.id, event)
    } catch (err) {
        // `nuxt4:oidc` refuses other sign-in paths for an SSO-linked account.
        if ((err as { data?: { code?: string } }).data?.code === 'SSO_REQUIRED') return 'sso_required'
        throw err
    }
    if (!link) {
        await db.insert(oauthAccounts).values({ userId: user.id, provider: profile.provider, providerUserId: profile.providerUserId })
    }
    await setUserSession(event, {
        user: { id: user.id, email: user.email, name: user.name, role: user.role as RoleT },
        secure: { sessionId },
        loggedInAt: Date.now(),
    })
    return { userId: user.id }
}
