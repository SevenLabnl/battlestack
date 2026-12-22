import { eq, sql } from 'drizzle-orm'
import { prompts } from '../../database/schema/prompts'
import type { db as Db } from '../../database/client'
import type { DefaultPrompt } from './defaults'
import { planPromptSync } from './sync-rules'

// Relative imports only: the `db:seed` runner loads this file through tsx, outside Nitro.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]

/**
 * Brings the `prompts` table in line with the code defaults, shared by the boot sync and the seed.
 * Returns the keys whose live `content` changed, for the caller to drop from the cache after commit.
 */
export async function syncPromptDefaults(tx: Tx, defaults: DefaultPrompt[], log: (msg: string) => void = console.log): Promise<string[]> {
    const changed: string[] = []
    for (const p of defaults) {
        // FOR UPDATE: an admin save waits for this transaction, so a row read as unedited stays unedited.
        const [row] = await tx
            .select({
                content: prompts.content,
                defaultContent: prompts.defaultContent,
                defaultReviewed: prompts.defaultReviewed,
                version: prompts.version,
            })
            .from(prompts)
            .where(eq(prompts.key, p.key))
            .limit(1)
            .for('update')

        if (!row) {
            const inserted = await tx.insert(prompts).values({
                key: p.key,
                name: p.name,
                description: p.description,
                content: p.defaultContent,
                defaultContent: p.defaultContent,
            }).onConflictDoNothing().returning({ key: prompts.key })
            if (inserted.length > 0) log(`prompt registered: ${p.key}`)
            continue
        }

        const patch = planPromptSync(row, p.defaultContent)
        if (!patch) continue

        await tx
            .update(prompts)
            .set({
                defaultContent: patch.defaultContent,
                ...(patch.defaultReviewed !== undefined && { defaultReviewed: patch.defaultReviewed }),
                ...(patch.content !== undefined && {
                    content: patch.content,
                    version: sql`${prompts.version} + 1`,
                    updatedAt: new Date(),
                }),
            })
            .where(eq(prompts.key, p.key))

        if (patch.content !== undefined) {
            changed.push(p.key)
            log(`prompt updated to the new default: ${p.key}`)
        } else {
            log(`prompt default changed, the edited content stays: ${p.key}`)
        }
    }
    return changed
}
