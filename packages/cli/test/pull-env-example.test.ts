import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashContent, MANIFEST_PATH, silentLoader, STAGE, writeManifest, type EnvVar, type ProjectManifest, type RunContext } from '@battlestack/core'
import { envFeature } from '../../preset-nuxt4/src/features/env.js'
import { pullCommand } from '../src/commands/pull.js'
import { REPORT_PATH } from '../src/commands/pull-safety.js'
import { buildRegistries, defaultArgs, withCwdCapture } from './test-utils.js'

const NS = 'envpull'
const URL_VAR: EnvVar = { key: 'NUXT_URL', value: 'http://factory', group: 'Gateway', description: 'Gateway address.' }
const OLD_VAR: EnvVar = { key: 'NUXT_OLD', value: 'old', group: 'Legacy', description: 'No longer read.' }
const NEW_VAR: EnvVar = { key: 'NUXT_NEW', value: 'new', group: 'Fresh', description: 'Added upstream.' }

function registriesWith(version: string, vars: EnvVar[]) {
    return buildRegistries({
        namespace: NS,
        frameworks: [{ id: 'fw', label: 'fw', supportedFeatures: ['test:vars', 'shared:env'] }],
        features: [
            { id: 'test:vars', label: 'vars', version, stage: STAGE.STYLING, collectEnv: () => vars, async execute() {}, async update() { return { written: [], skipped: [], notes: [] } } },
            { ...envFeature, version },
        ],
        templates: [{ id: 'tpl', label: 'tpl', framework: 'fw', requiredFeatures: ['test:vars', 'shared:env'], optionalFeatures: [] }],
    }).registries
}

let dir: string
const example = () => readFile(path.join(dir, '.env.example'), 'utf8')
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir, stdio: 'ignore' })

async function record() {
    const manifest = JSON.parse(await readFile(path.join(dir, MANIFEST_PATH), 'utf8')) as ProjectManifest
    return manifest.features.find((f) => f.id === `${NS}:shared:env`)!
}

async function edit(change: (raw: string) => string): Promise<void> {
    await writeFile(path.join(dir, '.env.example'), change(await example()))
    git('add', '-A')
    git('commit', '-q', '-m', 'edit')
}

async function pull(version: string, vars: EnvVar[], flags = {}): Promise<string> {
    process.exitCode = undefined
    await withCwdCapture(dir, () => pullCommand(defaultArgs({ format: false, skipInstall: true, ...flags }), silentLoader(), registriesWith(version, vars)))
    return readFile(path.join(dir, REPORT_PATH), 'utf8')
}

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-pull-env-'))
    const registries = registriesWith('1.0.0', [URL_VAR, OLD_VAR])
    const ctx: RunContext = {
        projectName: path.basename(dir),
        projectDir: dir,
        framework: registries.frameworks.get('fw'),
        template: registries.templates.get('tpl'),
        enabledFeatures: new Set([`${NS}:test:vars`, `${NS}:shared:env`]),
        state: { packageManager: 'pnpm' },
        debug: false,
        dryRun: false,
        registries,
    }
    await registries.features.get('shared:env').execute(ctx)
    await writeManifest(ctx)
    await writeFile(path.join(dir, '.gitignore'), '.env\n.env.battlestack.bak\n.battlestack/pull/\n.battlestack/lock\n')
    git('init', '-q')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')
})

afterEach(async () => {
    process.exitCode = undefined
    await rm(dir, { recursive: true, force: true })
})

describe('battlestack pull: .env.example', () => {
    it('keeps edited values and order, appends new keys and leaves nothing to merge', async () => {
        await edit((raw) => `NUXT_MINE=1\n${raw.replace('http://factory', 'https://ours.example.test')}`)
        const before = await example()

        const report = await pull('2.0.0', [URL_VAR, OLD_VAR, NEW_VAR])

        expect(await example()).toBe(`${before}\n# Fresh\n# Added upstream.\nNUXT_NEW=new\n`)
        expect(process.exitCode).toBeUndefined()
        expect(report).not.toContain('.env.example.new')
        // Still recorded as the version battlestack wrote, so the edit keeps showing as drift.
        expect((await record()).files['.env.example']).not.toBe(hashContent(await example()))
    })

    it('drops a retired key the project left alone, with its comments and group heading, and reports it', async () => {
        await edit((raw) => raw.replace('http://factory', 'https://ours.example.test'))

        const report = await pull('2.0.0', [URL_VAR])

        const after = await example()
        expect(after).toContain('NUXT_URL=https://ours.example.test')
        expect(after).not.toMatch(/NUXT_OLD|No longer read|# Legacy/)
        expect(report).toContain('`.env.example`: removed `NUXT_OLD`')
    })

    it.each([
        ['value', (raw: string) => raw.replace('NUXT_OLD=old', 'NUXT_OLD=ours')],
        ['comment', (raw: string) => raw.replace('# No longer read.', '# We still use this.')],
    ])('keeps a retired key whose %s the project changed', async (_what, change) => {
        await edit(change)
        const before = await example()

        const report = await pull('2.0.0', [URL_VAR])

        expect(await example()).toBe(before)
        expect(report).not.toContain('NUXT_OLD')
    })

    it('regenerates an example nobody edited, without the retired key', async () => {
        await pull('2.0.0', [{ ...URL_VAR, description: 'New wording.' }])

        const after = await example()
        expect(after).toContain('# New wording.')
        expect(after).not.toContain('NUXT_OLD')
        expect((await record()).files['.env.example']).toBe(hashContent(after))
    })

    it('rewrites an edited example under --force and keeps a backup', async () => {
        await edit((raw) => raw.replace('http://factory', 'https://ours.example.test'))

        await pull('2.0.0', [URL_VAR, OLD_VAR], { force: true })

        expect(await example()).toContain('NUXT_URL=http://factory')
        expect(await readFile(path.join(dir, '.battlestack/pull/.env.example.bak'), 'utf8')).toContain('https://ours.example.test')
    })
})
