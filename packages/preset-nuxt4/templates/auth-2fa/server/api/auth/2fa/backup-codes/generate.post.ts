import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '#server/database/client'
import { backupCodes } from '#server/database/schema/auth-2fa'
import { generateBackupCodes, hashBackupCode } from '#server/utils/backup-codes'
import { requireFreshTotpCode } from '#server/utils/totp-step-up'
import { tryLogAudit } from '#server/utils/audit-bridge'

const schema = z.object({
    code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
})

export default defineEventHandler(async (event) => {
    const { user } = await requireUserSession(event)
    const { code } = await readValidatedBody(event, schema.parse)

    await requireFreshTotpCode(event, user.id, code)

    const codes = generateBackupCodes()

    await db.delete(backupCodes).where(eq(backupCodes.userId, user.id))
    await db.insert(backupCodes).values(
        codes.map((c) => ({
            userId: user.id,
            codeHash: hashBackupCode(c),
        })),
    )

    await tryLogAudit(event, 'user.backup-codes.generated', user.id, {
        count: codes.length,
    })

    setResponseHeaders(event, {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Pragma': 'no-cache',
    })
    return { codes }
})
