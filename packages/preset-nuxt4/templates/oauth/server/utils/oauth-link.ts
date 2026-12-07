import { and, eq, sql } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { db } from '#server/database/client'
import { users, Role, type Role as RoleT } from '#server/database/schema/users'
import { oauthAccounts } from '#server/database/schema/oauth-accounts'
import { createDbSession } from '#server/utils/auth'

export interface OAuthProfile {
    provider: 'github' | 'google'
    providerUserId: string
    email: string
    emailVerified: boolean
    name: string
}

/** Whether a first sign-in may link to an existing local account with the same email (`NUXT_OAUTH_LINK_BY_EMAIL`). */
export function oauthLinkByEmail(): boolean {
    const value = (useRuntimeConfig().oauth as { linkByEmail?: unknown } | undefined)?.linkByEmail
    return value === true || value === 'true'
}

/**
 * Find or create the account for a provider identity and start a session. Returns 'email_in_use' when the email
 * belongs to a local account that may not be linked. The link is stored only after the session was allowed.
 */
export async function signInWithOAuth(event: H3Event, profile: OAuthProfile): Promise<{ userId: string } | 'email_in_use'> {
    const [link] = await db
        .select({ user: users })
        .from(oauthAccounts)
        .innerJoin(users, eq(oauthAccounts.userId, users.id))
        .where(and(eq(oauthAccounts.provider, profile.provider), eq(oauthAccounts.providerUserId, profile.providerUserId)))
        .limit(1)

    let user = link?.user
    if (!user) {
        const [existing] = await db
            .select()
            .from(users)
            .where(sql`lower(${users.email}) = ${profile.email.toLowerCase()}`)
            .limit(1)
        if (existing) {
            if (!oauthLinkByEmail() || !profile.emailVerified) return 'email_in_use'
            user = existing
        } else {
            ;[user] = await db
                .insert(users)
                .values({ email: profile.email, name: profile.name, passwordHash: '', role: Role.User })
                .returning()
            if (!user) throw createError({ statusCode: 500, statusMessage: 'Failed to create user' })
        }
    }

    const sessionId = await createDbSession(user.id, event)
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
