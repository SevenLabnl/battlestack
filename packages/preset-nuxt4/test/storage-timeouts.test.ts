import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { storageFeature } from '../src/features/storage.js'
import { mockRunContext } from './test-utils.js'

const templates = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates')

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-storage-timeouts-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({\n})\n', 'utf8')
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

describe('storage S3 client timeouts', () => {
    it('builds the S3 client with the timeout request handler', async () => {
        const src = await readFile(path.join(templates, 'storage/server/utils/storage.ts'), 'utf8')
        expect(src).toContain('requestHandler: s3RequestHandler(cfg),')
    })

    it('adds overridable runtimeConfig defaults', async () => {
        await storageFeature.execute(mockRunContext({
            projectDir,
            enabledFeatures: new Set(['nuxt4:storage']),
            state: { packageManager: 'pnpm' },
        }))
        const cfg = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        expect(cfg).toMatch(/s3ConnectionTimeoutMs:\s*5000/)
        expect(cfg).toMatch(/s3SocketTimeoutMs:\s*30000/)
    })
})
