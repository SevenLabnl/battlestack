import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { disownCommand, ownCommand } from '../src/commands/own.js'
import { BattlestackRegistries } from '@battlestack/core/registry.js'
import { copyTemplateDirRecorded } from '@battlestack/core/utils/templates.js'
import { hashFile, MANIFEST_PATH, writeManifest } from '@battlestack/core/manifest.js'
import { STAGE } from '@battlestack/core/constants/stages.js'
import { type Feature } from '@battlestack/core/types/feature.js'
import { type ParsedArgs } from '@battlestack/core/types/cli.js'
import { type Provenance } from '@battlestack/core/types.js'
import { type ProjectManifest } from '@battlestack/core/types/project-manifest.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'

const FW = 'own-test-fw'
const TPL = 'own-test-tpl'
const origin: Provenance = { plugin: '@test/own', namespace: 'owntest' }

// Registries are per-load instances, not a module singleton, so build one shared
// instance and register each test's fixtures against it.
const registries = new BattlestackRegistries()

function ensureRegistry(): void {
    if (!registries.frameworks.has(FW)) {
        registries.frameworks.register({ id: FW, label: FW, supportedFeatures: [] }, origin)
    }
    if (!registries.templates.has(TPL)) {
        registries.templates.register({
            id: TPL,
            label: TPL,
            framework: FW,
            requiredFeatures: [],
            optionalFeatures: [],
        }, origin)
    }
}

function args(positionals: string[]): ParsedArgs {
    return {
        force: false,
        overwrite: false,
        yes: false,
        skipInstall: false,
        debug: false,
        dryRun: false,
        help: false,
        version: false,
        scaffold: false,
        seed: false,
        deep: false,
        verbose: false,
        volumes: false,
        browser: true,
        skills: true,
        format: true,
        skillsOnly: false,
        positionals,
        passthrough: [],
    }
}

interface Handle {
    projectDir: string
    cleanup(): Promise<void>
    readManifest(): Promise<ProjectManifest>
}

async function setup(featureId: string, files: Record<string, string>, extra: Partial<Feature> = {}): Promise<Handle> {
    ensureRegistry()
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-own-test-'))
    const templateDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-own-tpl-'))

    for (const [rel, content] of Object.entries(files)) {
        const dest = path.join(templateDir, rel)
        await mkdir(path.dirname(dest), { recursive: true })
        await writeFile(dest, content, 'utf8')
    }

    const feature: Feature = {
        id: featureId,
        label: featureId,
        version: '0.1.0',
        stage: STAGE.STYLING,
        async execute(ctx) {
            await copyTemplateDirRecorded(ctx, featureId, templateDir)
        },
        ...extra,
    }
    if (!registries.features.has(featureId)) registries.features.register(feature, origin)

    const ctx: RunContext = {
        projectName: path.basename(projectDir),
        projectDir,
        framework: registries.frameworks.get(FW),
        template: registries.templates.get(TPL),
        enabledFeatures: new Set([featureId]),
        state: { packageManager: 'pnpm' },
        debug: false,
        dryRun: false,
        registries,
    }
    await feature.execute(ctx)
    await writeManifest(ctx)

    return {
        projectDir,
        async readManifest() {
            return JSON.parse(
                await readFile(path.join(projectDir, MANIFEST_PATH), 'utf8'),
            ) as ProjectManifest
        },
        async cleanup() {
            await rm(projectDir, { recursive: true, force: true })
            await rm(templateDir, { recursive: true, force: true })
        },
    }
}

const handles: Handle[] = []
afterEach(async () => {
    while (handles.length > 0) await handles.pop()!.cleanup()
})

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
    const orig = process.cwd()
    process.chdir(dir)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
        return await fn()
    } finally {
        log.mockRestore()
        process.chdir(orig)
    }
}

describe('battlestack own / disown', () => {
    it('own marks tracked path as ownedByUser', async () => {
        const id = 'test:feat-own-1'
        const h = await setup(id, { 'a.ts': 'one\n', 'b.ts': 'two\n' })
        handles.push(h)

        await withCwd(h.projectDir, () => ownCommand(args(['own', 'a.ts']), undefined as never))

        const m = await h.readManifest()
        // The persisted record id is the fqid; the bare id was registered under
        // `origin`'s namespace.
        const rec = m.features.find((f) => f.id.endsWith(id))!
        expect(rec.ownedByUser).toEqual(['a.ts'])
    })

    it('own accepts multiple paths in one call', async () => {
        const id = 'test:feat-own-2'
        const h = await setup(id, { 'a.ts': '1\n', 'b.ts': '2\n', 'c.ts': '3\n' })
        handles.push(h)

        await withCwd(h.projectDir, () =>
            ownCommand(args(['own', 'a.ts', 'b.ts']), undefined as never),
        )

        const rec = (await h.readManifest()).features.find((f) => f.id.endsWith(id))!
        expect(rec.ownedByUser).toEqual(['a.ts', 'b.ts'])
    })

    it('own is idempotent: re-owning the same path is a no-op', async () => {
        const id = 'test:feat-own-3'
        const h = await setup(id, { 'a.ts': '1\n' })
        handles.push(h)

        await withCwd(h.projectDir, () => ownCommand(args(['own', 'a.ts']), undefined as never))
        await withCwd(h.projectDir, () => ownCommand(args(['own', 'a.ts']), undefined as never))

        const rec = (await h.readManifest()).features.find((f) => f.id.endsWith(id))!
        expect(rec.ownedByUser).toEqual(['a.ts'])
    })

    it('own rejects unknown paths', async () => {
        const id = 'test:feat-own-4'
        const h = await setup(id, { 'a.ts': '1\n' })
        handles.push(h)

        await expect(
            withCwd(h.projectDir, () =>
                ownCommand(args(['own', 'nope.ts']), undefined as never),
            ),
        ).rejects.toThrow(/not tracked/)
    })

    it('disown removes the path and rebases the recorded hash to current contents', async () => {
        const id = 'test:feat-own-5'
        const h = await setup(id, { 'a.ts': 'original\n' })
        handles.push(h)

        await withCwd(h.projectDir, () => ownCommand(args(['own', 'a.ts']), undefined as never))

        // User edits the file while it is owned.
        await writeFile(path.join(h.projectDir, 'a.ts'), 'mine\n', 'utf8')

        await withCwd(h.projectDir, () =>
            disownCommand(args(['disown', 'a.ts']), undefined as never),
        )

        const rec = (await h.readManifest()).features.find((f) => f.id.endsWith(id))!
        expect(rec.ownedByUser).toBeUndefined()
        // The recorded hash MUST match the current edited contents, or the next pull
        // patches against the long-gone original, which is what disown prevents.
        const liveHash = await hashFile(path.join(h.projectDir, 'a.ts'))
        expect(rec.files['a.ts']).toBe(liveHash)
    })

    it('own claims a path for every feature that tracks it, even when one already owns it', async () => {
        const id = 'test:feat-own-7'
        const h = await setup(id, { 'shared.ts': 'shared\n' })
        handles.push(h)
        const hash = await hashFile(path.join(h.projectDir, 'shared.ts'))
        const manifest = await h.readManifest()
        // Listed first, so a lookup that stops at the first tracker only sees this one.
        manifest.features.unshift({
            id: 'owntest:test:feat-own-7-owner',
            version: '0.1.0',
            files: { 'shared.ts': hash },
            ownedByUser: ['shared.ts'],
        })
        await writeFile(path.join(h.projectDir, MANIFEST_PATH), JSON.stringify(manifest), 'utf8')

        await withCwd(h.projectDir, () => ownCommand(args(['own', 'shared.ts']), undefined as never))

        const features = (await h.readManifest()).features
        expect(features.map((f) => f.ownedByUser)).toEqual([['shared.ts'], ['shared.ts']])
    })

    it('disown releases a path from every feature and refreshes each baseline', async () => {
        const id = 'test:feat-own-8'
        const h = await setup(id, { 'shared.ts': 'shared\n' })
        handles.push(h)
        const manifest = await h.readManifest()
        manifest.features.push({
            id: 'owntest:test:feat-own-8-other',
            version: '0.1.0',
            files: { 'shared.ts': 'stale-hash' },
        })
        await writeFile(path.join(h.projectDir, MANIFEST_PATH), JSON.stringify(manifest), 'utf8')

        await withCwd(h.projectDir, () => ownCommand(args(['own', 'shared.ts']), undefined as never))
        await writeFile(path.join(h.projectDir, 'shared.ts'), 'mine\n', 'utf8')
        await withCwd(h.projectDir, () => disownCommand(args(['disown', 'shared.ts']), undefined as never))

        const liveHash = await hashFile(path.join(h.projectDir, 'shared.ts'))
        for (const rec of (await h.readManifest()).features) {
            expect(rec.ownedByUser).toBeUndefined()
            expect(rec.files['shared.ts']).toBe(liveHash)
        }
    })

    it('disown does not make a feature that only owns a path track it again', async () => {
        const id = 'test:feat-own-9'
        const h = await setup(id, { 'a.ts': '1\n' })
        handles.push(h)
        await writeFile(path.join(h.projectDir, 'retired.ts'), 'mine\n', 'utf8')
        const manifest = await h.readManifest()
        manifest.features[0]!.ownedByUser = ['retired.ts']
        await writeFile(path.join(h.projectDir, MANIFEST_PATH), JSON.stringify(manifest), 'utf8')

        await withCwd(h.projectDir, () => disownCommand(args(['disown', 'retired.ts']), undefined as never))

        const rec = (await h.readManifest()).features[0]!
        expect(rec.ownedByUser).toBeUndefined()
        expect('retired.ts' in rec.files).toBe(false)
    })

    it('disown refuses a structural path, since pull claims it again, and points at --overwrite', async () => {
        const id = 'test:feat-own-10'
        const h = await setup(id, { 'layout.vue': 'shell\n', 'page.vue': 'page\n' }, { structuralFiles: () => ['layout.vue'] })
        handles.push(h)
        await withCwd(h.projectDir, () => ownCommand(args(['own', 'layout.vue', 'page.vue']), undefined as never))

        await expect(
            withCwd(h.projectDir, () => disownCommand(args(['disown', 'layout.vue']), undefined as never, registries)),
        ).rejects.toThrow(/battlestack pull --overwrite/)
        expect((await h.readManifest()).features[0]!.ownedByUser).toEqual(['layout.vue', 'page.vue'])

        await withCwd(h.projectDir, () => disownCommand(args(['disown', 'page.vue']), undefined as never, registries))
        expect((await h.readManifest()).features[0]!.ownedByUser).toEqual(['layout.vue'])
    })

    it('disown says no feature manages a path any more when none tracks it', async () => {
        const id = 'test:feat-own-11'
        const h = await setup(id, { 'a.ts': '1\n' })
        handles.push(h)
        await writeFile(path.join(h.projectDir, 'retired.ts'), 'mine\n', 'utf8')
        const manifest = await h.readManifest()
        manifest.features[0]!.ownedByUser = ['retired.ts']
        await writeFile(path.join(h.projectDir, MANIFEST_PATH), JSON.stringify(manifest), 'utf8')

        const printed: string[] = []
        await withCwd(h.projectDir, async () => {
            vi.mocked(console.log).mockImplementation((...a: unknown[]) => { printed.push(a.join(' ')) })
            await disownCommand(args(['disown', 'retired.ts']), undefined as never)
        })

        const line = printed.find((l) => l.includes('retired.ts'))!
        expect(line).toContain('no feature manages it any more')
        expect(line).not.toContain('baseline hash refreshed')
    })

    it('disown errors when the file does not exist on disk', async () => {
        const id = 'test:feat-own-6'
        const h = await setup(id, { 'a.ts': '1\n' })
        handles.push(h)

        await withCwd(h.projectDir, () => ownCommand(args(['own', 'a.ts']), undefined as never))
        await rm(path.join(h.projectDir, 'a.ts'))

        await expect(
            withCwd(h.projectDir, () =>
                disownCommand(args(['disown', 'a.ts']), undefined as never),
            ),
        ).rejects.toThrow(/does not exist/)
    })
})
