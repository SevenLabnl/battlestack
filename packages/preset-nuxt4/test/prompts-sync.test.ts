import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The pure sync rules ship to generated projects; run their suite here too.
import '../templates/prompts/test/unit/prompt-sync-rules.test.js'

const PROMPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'prompts', 'server')

describe('prompt sync callers', () => {
    for (const rel of ['plugins/11-sync-prompts-on-boot.ts', 'database/seeds/003-prompts.ts']) {
        it(`${rel} goes through syncPromptDefaults and writes no prompt row itself`, async () => {
            const src = await readFile(path.join(PROMPTS, rel), 'utf8')
            expect(src).toMatch(/syncPromptDefaults\(tx, getDefaultPrompts\(\)/)
            expect(src).not.toMatch(/\.(insert|update)\(prompts\)/)
        })
    }

    it('the sync helper loads outside Nitro (relative imports only)', async () => {
        for (const rel of ['utils/prompts/sync.ts', 'utils/prompts/sync-rules.ts']) {
            const src = await readFile(path.join(PROMPTS, rel), 'utf8')
            expect(src, rel).not.toMatch(/from '#/)
        }
    })

    it('the boot sync drops changed prompts from the cache after the transaction', async () => {
        const src = await readFile(path.join(PROMPTS, 'plugins/11-sync-prompts-on-boot.ts'), 'utf8')
        const afterTx = src.slice(src.indexOf('db.transaction'))
        expect(afterTx).toMatch(/\}\)\n\s+for \(const key of changed\) await invalidatePromptCache\(key\)/)
    })
})
