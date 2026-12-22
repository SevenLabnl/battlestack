import { sql } from 'drizzle-orm'
import { db } from '#server/database/client'
import { getDefaultPrompts } from '#server/utils/prompts/defaults'
import { syncPromptDefaults } from '#server/utils/prompts/sync'
import { invalidatePromptCache } from '#server/utils/prompts'
import { ADVISORY_LOCK } from '#server/utils/advisory-locks'
import { afterBootTask, runBootTask } from '#server/utils/boot-tasks'

/**
 * Counterpart to `10-sync-ai-on-boot`: guarantees a row per registry prompt every boot, without the dev-only `db:seed`.
 * Unedited prompts follow the code default; edited ones keep their content. The advisory lock serialises replicas.
 */
const SYNC_ADVISORY_LOCK_KEY = ADVISORY_LOCK.SYNC_PROMPTS

export default defineNitroPlugin(() => {
    const config = useRuntimeConfig()
    // Waits for the migrator: its tables may be created by the migration this boot applies.
    void runBootTask('sync-prompts', async () => {
        await afterBootTask('migrate')
        await syncPromptsOnBoot(String(config.databaseUrl ?? ''))
    })
})

async function syncPromptsOnBoot(connectionString: string): Promise<void> {
    if (!connectionString) {
        console.warn('[sync-prompts-on-boot] no runtimeConfig.databaseUrl, skipping')
        return
    }

    try {
        const changed = await db.transaction(async (tx) => {
            await tx.execute(sql`SELECT pg_advisory_xact_lock(${SYNC_ADVISORY_LOCK_KEY})`)
            return syncPromptDefaults(tx, getDefaultPrompts(), (msg) => console.log(`[sync-prompts-on-boot] ${msg}`))
        })
        for (const key of changed) await invalidatePromptCache(key)
    } catch (err) {
        console.error('[sync-prompts-on-boot] failed:', err)
    }
}
