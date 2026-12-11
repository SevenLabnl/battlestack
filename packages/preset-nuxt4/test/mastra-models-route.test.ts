import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
    applyPlugin,
    BattlestackRegistries,
    finalizeRegistries,
    hashContent,
    queueObsoleteDeletions,
    removeQueuedObsoleteFiles,
} from '@battlestack/core'
import type { RunContext } from '@battlestack/core'
import preset from '../src/index.js'
import { mastraFeature } from '../src/features/mastra.js'
import { mockRunContext } from './test-utils.js'

const MODELS = 'server/api/ai/models.get.ts'
const OLD_MODELS = 'export default defineEventHandler(async () => ({ models: [] }))\n'

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-mastra-models-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n')
    await writeFile(path.join(projectDir, 'package.json'), '{ "name": "app" }\n')
    await mkdir(path.join(projectDir, 'server/api/ai'), { recursive: true })
    await writeFile(path.join(projectDir, MODELS), OLD_MODELS)
})
afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function context(features: string[]): RunContext {
    const registries = new BattlestackRegistries()
    const { extensions } = applyPlugin(preset, 'bundled', registries)
    expect(finalizeRegistries(registries, extensions)).toEqual([])
    return mockRunContext({
        projectName: 'app',
        projectDir,
        registries,
        framework: registries.frameworks.get('nuxt4'),
        template: registries.templates.get('nuxt4-fullstack'),
        enabledFeatures: new Set(features.map((id) => registries.features.get(id).fqid)),
        state: { packageManager: 'pnpm' },
    })
}

async function pull(features: string[]): Promise<{ removed: string[] }> {
    const ctx = context(features)
    queueObsoleteDeletions(ctx)
    await mastraFeature.update!(ctx, { id: 'nuxt4:nuxt4:mastra', version: '2.2.3', files: { [MODELS]: hashContent(OLD_MODELS) } })
    return removeQueuedObsoleteFiles(ctx)
}

it('removes the unguarded model list from a project without the admin pages', async () => {
    const { removed } = await pull(['nuxt4:mastra'])
    expect(removed).toContain(MODELS)
})

it('replaces it with the admin-only version when nuxt4:user-admin is on', async () => {
    const { removed } = await pull(['nuxt4:mastra', 'nuxt4:user-admin'])
    expect(removed).not.toContain(MODELS)
    expect(await readFile(path.join(projectDir, MODELS), 'utf8')).toContain('await requireRole(event, Role.Admin)')
})
