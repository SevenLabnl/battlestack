import { generateSecret as makeSecret, generateURI, verifySync } from 'otplib'
import { openTotpSecret, sealTotpSecret } from '#server/utils/totp-crypto'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { db } from '#server/database/client'
import { totpSecrets } from '#server/database/schema/auth-2fa'

// `epochTolerance` = accepted 30s steps each side of "now": default 2 (±60s) survives clock skew/latency; strict (NUXT_TOTP_STRICT=true) uses 1 (±30s).
// Read per-call from runtimeConfig, available in Nitro request handlers, so the toggle applies without a rebuild.
function verifyOpts() {
    const strict = useRuntimeConfig().totpStrict
    const isStrict = strict === true || String(strict) === 'true'
    return { strategy: 'totp' as const, epochTolerance: isStrict ? 1 : 2 }
}

function getEncryptionKey(): Buffer {
    const hex = useRuntimeConfig().totpEncryptionKey as string | undefined
    if (!hex || hex.length !== 64) {
        throw new Error(
            'NUXT_TOTP_ENCRYPTION_KEY missing or not 64 hex chars. '
            + 'Generate one with `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"` and set it in .env.',
        )
    }
    return Buffer.from(hex, 'hex')
}

export function encryptSecret(plaintext: string): string {
    return sealTotpSecret(plaintext, getEncryptionKey())
}

export function decryptSecret(stored: string): string {
    return openTotpSecret(stored, getEncryptionKey())
}

export function generateTotpSecret(): string {
    return makeSecret()
}

export function otpauthUrl(secret: string, email: string, issuer: string): string {
    return generateURI({ strategy: 'totp', issuer, label: email, secret })
}

export function verifyTotp(secret: string, code: string): boolean {
    const result = verifySync({ secret, token: code, ...verifyOpts() }) as
        | boolean
        | { valid: boolean }
    return typeof result === 'boolean' ? result : result.valid
}

export function verifyEncryptedTotp(encrypted: string, code: string): boolean {
    return verifyTotp(decryptSecret(encrypted), code)
}

/** The time step `code` matches for `secret`, or null when it does not verify. */
export function matchTotpStep(secret: string, code: string): number | null {
    const result = verifySync({ secret, token: code, ...verifyOpts() }) as
        | boolean
        | { valid: boolean, timeStep?: number }
    if (typeof result === 'boolean' || !result.valid || typeof result.timeStep !== 'number') return null
    return result.timeStep
}

/**
 * Verifies `code` and records its time step on the user's secret row in one conditional UPDATE, so each code,
 * and any code from an earlier step, is accepted once even across replicas.
 */
export async function acceptTotpCode(userId: string, encryptedSecret: string, code: string): Promise<boolean> {
    const step = matchTotpStep(decryptSecret(encryptedSecret), code)
    if (step === null) return false
    const updated = await db
        .update(totpSecrets)
        .set({ lastUsedStep: step })
        .where(and(
            eq(totpSecrets.userId, userId),
            or(isNull(totpSecrets.lastUsedStep), lt(totpSecrets.lastUsedStep, step)),
        ))
        .returning({ userId: totpSecrets.userId })
    return updated.length > 0
}
