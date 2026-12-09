import { eq, sql } from 'drizzle-orm'
import { db } from '#server/database/client'
import { prompts } from '#server/database/schema/prompts'
import { Role } from '#server/database/schema/users'
import { requireRole, requireRouterParam } from '#server/utils/auth'
import { tryLogAudit } from '#server/utils/audit-bridge'
import { adminPromptColumns, invalidatePromptCache, toAdminPrompt } from '#server/utils/prompts'

export default defineEventHandler(async (event) => {
    await requireRole(event, Role.Admin)
    const id = requireRouterParam(event, 'id')

    const [reset] = await db
        .update(prompts)
        .set({
            content: sql`${prompts.defaultContent}`,
            version: sql`${prompts.version} + 1`,
            updatedAt: new Date(),
        })
        .where(eq(prompts.id, id))
        .returning(adminPromptColumns)

    if (!reset) {
        throw createError({ statusCode: 404, statusMessage: 'Prompt not found' })
    }

    await invalidatePromptCache(reset.key)

    await tryLogAudit(event, 'prompt.reset', null, {
        promptId: reset.id,
        key: reset.key,
        version: reset.version,
    })
    return toAdminPrompt(reset)
})
