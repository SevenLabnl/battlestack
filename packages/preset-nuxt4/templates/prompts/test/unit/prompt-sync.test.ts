// MUST be the first import: its module body loads `.env` into `process.env`, which is where `NUXT_DATABASE_URL` comes from locally.
import '~~/test/helpers/setup'
import { inArray } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { prompts } from '#server/database/schema/prompts'
import { isDefaultChanged } from '#server/utils/prompts/sync-rules'

/** Modules load lazily INSIDE the gate: `#server/database/client` throws from its module body without a database URL. */
let db!: typeof import('#server/database/client')['db']
let syncPromptDefaults!: typeof import('#server/utils/prompts/sync')['syncPromptDefaults']

async function isDbUp(): Promise<boolean> {
    try {
        ;({ db } = await import('#server/database/client'))
        ;({ syncPromptDefaults } = await import('#server/utils/prompts/sync'))
        await db.select({ id: prompts.id }).from(prompts).limit(1)
        return true
    } catch {
        return false
    }
}

const dbUp = await isDbUp()

const UNEDITED = 'test.sync.unedited'
const EDITED = 'test.sync.edited'
const KEYS = [UNEDITED, EDITED]

function defaults(content: string) {
    return KEYS.map((key) => ({ key, name: key, description: '', defaultContent: content }))
}

async function sync(content: string): Promise<string[]> {
    return db.transaction((tx) => syncPromptDefaults(tx, defaults(content), () => {}))
}

async function read(key: string) {
    const rows = await db.select().from(prompts).where(inArray(prompts.key, [key]))
    return rows[0]!
}

describe('syncPromptDefaults', () => {
    afterEach(async () => {
        if (!dbUp) return
        await db.delete(prompts).where(inArray(prompts.key, KEYS))
    })

    it.skipIf(!dbUp)('moves an unedited prompt to a new default and leaves an edited one alone, flagged', async () => {
        await sync('v1')
        // An admin save, as PUT /api/prompts/:id writes it.
        const before = await read(EDITED)
        await db.update(prompts)
            .set({ content: 'mine', defaultReviewed: before.defaultContent, version: before.version + 1 })
            .where(inArray(prompts.key, [EDITED]))

        const changed = await sync('v2')
        expect(changed).toEqual([UNEDITED])

        const unedited = await read(UNEDITED)
        expect(unedited).toMatchObject({ content: 'v2', defaultContent: 'v2', version: 2 })
        expect(isDefaultChanged(unedited)).toBe(false)

        const edited = await read(EDITED)
        expect(edited).toMatchObject({ content: 'mine', defaultContent: 'v2', version: 2 })
        expect(isDefaultChanged(edited)).toBe(true)
    })

    it.skipIf(!dbUp)('changes nothing when the default is unchanged', async () => {
        await sync('v1')
        expect(await sync('v1')).toEqual([])
        expect(await read(UNEDITED)).toMatchObject({ content: 'v1', version: 1 })
    })
})
