import { count, desc } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#server/database/client'
import { prompts } from '#server/database/schema/prompts'
import { adminPromptColumns, toAdminPrompt } from '#server/utils/prompts'
import { Role } from '#server/database/schema/users'
import { requireRole } from '#server/utils/auth'

const querySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})

export default defineEventHandler(async (event) => {
    await requireRole(event, Role.Admin)
    const { limit, offset } = await getValidatedQuery(event, querySchema.parse)

    const [rows, totalRow] = await Promise.all([
        db
            .select(adminPromptColumns)
            .from(prompts)
            .orderBy(desc(prompts.updatedAt))
            .limit(limit)
            .offset(offset),
        db.select({ n: count() }).from(prompts),
    ])

    return {
        rows: rows.map(toAdminPrompt),
        total: Number(totalRow[0]?.n ?? 0),
        limit,
        offset,
    }
})
