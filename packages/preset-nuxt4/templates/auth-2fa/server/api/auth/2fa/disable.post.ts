import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '#server/database/client'
import { backupCodes, totpSecrets } from '#server/database/schema/auth-2fa'
import { requireFreshTotpCode } from '#server/utils/totp-step-up'
import { logAuditInTx } from '#server/utils/audit-bridge'

const schema = z.object({
    code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
})

export default defineEventHandler(async (event) => {
    const { user } = await requireUserSession(event)
    const { code } = await readValidatedBody(event, schema.parse)

    await requireFreshTotpCode(event, user.id, code)

    await db.transaction(async (tx) => {
        await tx.delete(totpSecrets).where(eq(totpSecrets.userId, user.id))
        await tx.delete(backupCodes).where(eq(backupCodes.userId, user.id))
        await logAuditInTx(tx, event, 'user.totp.disabled', user.id)
    })
    return { ok: true }
})
