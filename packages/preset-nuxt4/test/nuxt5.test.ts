import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyPlugin, BattlestackRegistries, finalizeRegistries, listedFrameworks, listedTemplates, type RunContext } from '@battlestack/core'
import { promptFramework } from '@battlestack/tui'
import preset from '../src/index.js'
import { essentialsFeature } from '../src/features/essentials.js'
import { templateLayers } from '../src/utils/emit-template.js'
import { mockRunContext } from './test-utils.js'

const PRESET = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const registries = new BattlestackRegistries()
finalizeRegistries(registries, applyPlugin(preset, 'bundled', registries).extensions)

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-nuxt5-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n')
    await writeFile(path.join(projectDir, 'package.json'), '{ "name": "demo" }\n')
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function ctxFor(framework: string): RunContext {
    return mockRunContext({
        projectDir,
        framework: registries.frameworks.get(framework),
        enabledFeatures: new Set(['nuxt4:essentials']),
        state: { packageManager: 'pnpm' },
    })
}

describe('the Nuxt 5 preview', () => {
    it('is registered but not listed', () => {
        expect(registries.templates.all().map((t) => t.id).filter((id) => id.startsWith('nuxt5')).sort())
            .toEqual(['nuxt5-ai', 'nuxt5-fullstack', 'nuxt5-minimal'])
        expect(listedFrameworks(registries).map((f) => f.id)).toEqual(['nuxt4'])
        expect(listedTemplates(registries).map((t) => t.id).sort()).toEqual(['nuxt4-ai', 'nuxt4-fullstack', 'nuxt4-minimal'])
    })

    it('is used only when a Nuxt 5 template is named', async () => {
        expect((await promptFramework(registries)).id).toBe('nuxt4')
        expect((await promptFramework(registries, undefined, 'nuxt4-ai')).id).toBe('nuxt4')
        expect((await promptFramework(registries, undefined, 'nuxt5-ai')).id).toBe('nuxt5')
    })

    it('offers the features of the matching Nuxt 4 template, all open to both majors', () => {
        for (const four of listedTemplates(registries)) {
            const five = registries.templates.get(four.id.replace('nuxt4', 'nuxt5'))
            expect(five.framework).toBe('nuxt5')
            expect(five.requiredFeatures).toEqual(four.requiredFeatures)
            expect(five.optionalFeatures).toEqual(four.optionalFeatures)
            expect(five.defaultEnabledOptional).toEqual(four.defaultEnabledOptional)
        }
        const restricted = registries.features.all().filter((f) => f.frameworks)
        expect(restricted.length).toBeGreaterThan(0)
        for (const f of restricted) expect(f.frameworks, f.id).toEqual(['nuxt4', 'nuxt5'])
    })

    it('installs one Nuxt major per framework', () => {
        const nuxt = (framework: string) => essentialsFeature.collectDeps!(ctxFor(framework))!.prod!.filter((d) => /^(nuxt|nitro|h3)@/.test(d))
        expect(nuxt('nuxt4')).toEqual(['h3@^1', expect.stringMatching(/^nuxt@\^4\./)])
        expect(nuxt('nuxt5')).toEqual(['h3@^2', expect.stringMatching(/^nuxt@5\./), expect.stringMatching(/^nitro@3\./)])
    })

    it('turns on the Nitro legacy layer on Nuxt 5 only, and keeps a value the project set', async () => {
        const config = () => readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        await essentialsFeature.execute(ctxFor('nuxt4'))
        expect(await config()).not.toContain('nitroLegacy')
        await essentialsFeature.execute(ctxFor('nuxt5'))
        expect(await config()).toContain('nitroLegacy: true')

        await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({ nitroLegacy: false })\n')
        await essentialsFeature.execute(ctxFor('nuxt5'))
        expect(await config()).toContain('nitroLegacy: false')
    })
})

describe('templates-nuxt5', () => {
    it('emits its files next to the shared ones on Nuxt 5 only', async () => {
        const EXTRA = 'server/plugins/exit-after-close.ts'
        await essentialsFeature.execute(ctxFor('nuxt4'))
        expect(existsSync(path.join(projectDir, EXTRA))).toBe(false)
        await essentialsFeature.execute(ctxFor('nuxt5'))
        expect(existsSync(path.join(projectDir, EXTRA))).toBe(true)
        expect(existsSync(path.join(projectDir, 'public/favicon.svg'))).toBe(true)
    })

    it('resolves the shared directory first, so an override wins', () => {
        const caller = new URL('../src/features/rag.ts', import.meta.url).href
        const rel = (framework: string) => templateLayers(ctxFor(framework), caller, 'rag')
            .map((dir) => path.relative(PRESET, dir).split(path.sep).join('/'))
        expect(rel('nuxt4')).toEqual(['templates/rag'])
        expect(rel('nuxt5')).toEqual(['templates/rag', 'templates-nuxt5/rag'])
    })

    // A misspelled directory would never be read.
    it('only has directories that exist in templates/', async () => {
        const dirs = await readdir(path.join(PRESET, 'templates-nuxt5'))
        expect(dirs.length).toBeGreaterThan(0)
        for (const dir of dirs) expect(existsSync(path.join(PRESET, 'templates', dir)), dir).toBe(true)
    })
})
