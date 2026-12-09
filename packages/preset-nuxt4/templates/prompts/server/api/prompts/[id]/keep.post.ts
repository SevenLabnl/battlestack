import { eq, sql } from 'drizzle-orm'
import { db } from '#server/database/client'
import { prompts } from '#server/database/schema/prompts'
import { Role } from '#server/database/schema/users'
import { requireRole, requireRouterParam } from '#server/utils/auth'
import { tryLogAudit } from '#server/utils/audit-bridge'
import { adminPromptColumns, toAdminPrompt } from '#server/utils/prompts'

/** Keeps an edited prompt over a changed code default, until that default changes again. */
export default defineEventHandler(async (event) => {
    await requireRole(event, Role.Admin)
    const id = requireRouterParam(event, 'id')

    const [kept] = await db
        .update(prompts)
        .set({ defaultReviewed: sql`${prompts.defaultContent}` })
        .where(eq(prompts.id, id))
        .returning(adminPromptColumns)

    if (!kept) {
        throw createError({ statusCode: 404, statusMessage: 'Prompt not found' })
    }

    await tryLogAudit(event, 'prompt.default-kept', null, {
        promptId: kept.id,
        key: kept.key,
        version: kept.version,
    })
    return toAdminPrompt(kept)
})
