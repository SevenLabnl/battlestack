import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The client module needs `postgres` and a database URL to import, so this checks its source.
const clientPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'templates/database/server/database/client.ts',
)

describe('database pool timeouts', () => {
    it('bounds connecting, idling and statements, each overridable by env', async () => {
        const src = await readFile(clientPath, 'utf8')
        expect(src).toContain(`connect_timeout: envInt('NUXT_DATABASE_CONNECT_TIMEOUT_SECONDS', 10)`)
        expect(src).toContain(`idle_timeout: envInt('NUXT_DATABASE_IDLE_TIMEOUT_SECONDS', 60)`)
        expect(src).toContain(`envInt('NUXT_DATABASE_STATEMENT_TIMEOUT_MS', 30_000)`)
        expect(src).toMatch(/connection: \{ statement_timeout: statementTimeoutMs \}/)
    })

    it('omits the statement_timeout startup parameter when set to 0, for poolers that refuse it', async () => {
        const src = await readFile(clientPath, 'utf8')
        expect(src).toMatch(/statementTimeoutMs > 0 \? \{ connection:/)
    })
})
