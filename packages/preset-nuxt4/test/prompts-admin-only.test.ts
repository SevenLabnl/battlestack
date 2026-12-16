import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const API = path.resolve(here, '../templates/prompts/server/api/prompts')

describe('nuxt4:prompts API', () => {
    it('requires the admin role on every route, the list included', async () => {
        const files = (await readdir(API, { recursive: true })).filter((f) => f.endsWith('.ts'))
        expect(files).toContain('index.get.ts')
        for (const file of files) {
            const src = await readFile(path.join(API, file), 'utf8')
            expect(src, file).toMatch(/await requireRole\(event, Role\.Admin\)/)
            expect(src, file).not.toMatch(/requireUserSession\(/)
        }
    })
})
