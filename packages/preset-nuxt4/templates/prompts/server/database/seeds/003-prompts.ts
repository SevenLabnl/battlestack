import { getDefaultPrompts } from '../../utils/prompts/defaults'
import { syncPromptDefaults } from '../../utils/prompts/sync'
import type { db as Db } from '../client'

/** Seed `prompts` rows from the registry, by the same rules as the boot sync. */
export default async function seed(db: typeof Db): Promise<void> {
    // Runs outside Nitro, so the prompt cache is not dropped here; its TTL bounds the staleness.
    await db.transaction((tx) => syncPromptDefaults(tx, getDefaultPrompts(), (msg) => console.log(`  ${msg}`)))
}
