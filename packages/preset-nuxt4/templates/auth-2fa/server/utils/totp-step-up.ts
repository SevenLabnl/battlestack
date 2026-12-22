import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { db } from '#server/database/client'
import { totpSecrets } from '#server/database/schema/auth-2fa'
import { acceptTotpCode } from '#server/utils/totp'
import { rateLimit, RATE_LIMIT_POLICIES } from '#server/utils/rate-limit'

/** Requires a current, unused TOTP code from a user with 2FA enabled. Attempts are limited per user. Throws 404 or 401. */
export async function requireFreshTotpCode(event: H3Event, userId: string, code: string): Promise<void> {
    await rateLimit(event, { name: 'auth:2fa-step-up', key: userId, ...RATE_LIMIT_POLICIES.MFA_STEP_UP })

    const [row] = await db
        .select({ enabled: totpSecrets.enabled, encryptedSecret: totpSecrets.encryptedSecret })
        .from(totpSecrets)
        .where(eq(totpSecrets.userId, userId))
        .limit(1)
    if (!row?.enabled) {
        throw createError({ statusCode: 404, statusMessage: '2FA is not enabled' })
    }
    if (!(await acceptTotpCode(userId, row.encryptedSecret, code))) {
        throw createError({ statusCode: 401, statusMessage: 'Invalid code' })
    }
}
