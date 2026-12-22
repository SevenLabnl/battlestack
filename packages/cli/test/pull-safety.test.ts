import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BattlestackRegistries, exists, ownedAnywhere, ownedPaths, updateLedger, type ProjectManifest, type RunContext } from '@battlestack/core'
import { parseArgs } from '../src/cli/args.js'
import {
    importersOfStaged,
    needsAttention,
    preflight,
    recordedAtStart,
    renderReport,
    repairOverwrites,
    type PullSummary,
} from '../src/commands/pull-safety.js'

let projectDir: string
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

function git(...args: string[]): void {
    execFileSync('git', args, {
        cwd: projectDir,
        stdio: 'ignore',
        env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    })
}

async function write(rel: string, content: string): Promise<void> {
    await mkdir(path.dirname(path.join(projectDir, rel)), { recursive: true })
    await writeFile(path.join(projectDir, rel), content)
}

const read = (rel: string): Promise<string> => readFile(path.join(projectDir, rel), 'utf8')

function manifestWith(files: Record<string, string>): ProjectManifest {
    return {
        schemaVersion: 1,
        cliVersion: '1.0.0',
        framework: 'fw',
        template: 'tpl',
        packageManager: 'pnpm',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
        features: [{ id: 'test:feat', version: '1.0.0', files }],
    }
}

function ctxRecording(files: Record<string, string>, dir = projectDir, state: Record<string, unknown> = {}): RunContext {
    return {
        projectName: 'demo',
        projectDir: dir,
        framework: undefined as never,
        template: undefined as never,
        enabledFeatures: new Set(),
        state: { 'files:test:feat': files, ...state },
        debug: false,
        dryRun: false,
        registries: new BattlestackRegistries(),
    }
}

async function commitAll(): Promise<void> {
    git('add', '-A')
    git('commit', '-q', '-m', 'commit')
}

const EMPTY: PullSummary = {
    merged: [], conflicts: [], staged: [], backups: [], unmanaged: [], restored: [], added: [], orphans: [], actions: [], repairs: [],
}

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-pull-safety-'))
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

// Labelled as pull's own merges label them.
const MERGED = '<<<<<<< a.ts (yours)\nx\n||||||| a.ts (upstream before, test:feat)\nw\n=======\ny\n>>>>>>> a.ts (upstream now, test:feat)\n'

describe('preflight', () => {
    it('refuses a working tree with uncommitted changes, unless allowed', async () => {
        git('init', '-q')
        await write('a.txt', 'a\n')
        git('add', '-A')
        git('commit', '-q', '-m', 'init')
        await write('a.txt', 'changed\n')
        const manifest = manifestWith({})
        await expect(preflight(projectDir, manifest, { allowDirty: false })).rejects.toThrow(/uncommitted changes/)
        await expect(preflight(projectDir, manifest, { allowDirty: true })).resolves.toEqual({ git: true, clean: false })
    })

    it('refuses to start while a file still has markers from a battlestack merge, with no report on this clone', async () => {
        await write('a.ts', MERGED)
        await expect(preflight(projectDir, manifestWith({ 'a.ts': sha256('y\n') }), { allowDirty: true }))
            .rejects.toThrow(/a\.ts still has conflict markers/)
    })

    it('refuses on the markers of a CRLF checkout of the merged file', async () => {
        await write('a.ts', MERGED.replaceAll('\n', '\r\n'))
        await expect(preflight(projectDir, manifestWith({ 'a.ts': sha256('y\n') }), { allowDirty: true }))
            .rejects.toThrow(/a\.ts still has conflict markers/)
    })

    it('refuses on markers a formatter indented', async () => {
        await write('a.vue', MERGED.split('\n').map((l) => (/^[<>]{7}/.test(l) ? `        ${l}` : l)).join('\n'))
        await expect(preflight(projectDir, manifestWith({ 'a.vue': sha256('y\n') }), { allowDirty: true }))
            .rejects.toThrow(/a\.vue still has conflict markers/)
    })

    it('starts over conflict markers battlestack did not write', async () => {
        await write('a.ts', '<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature/login\n')
        await write('docs/git.md', 'Git marks a conflict like this:\n\n<<<<<<< yours\nx\n>>>>>>> theirs\n')
        const manifest = manifestWith({ 'a.ts': sha256('y\n'), 'docs/git.md': sha256('docs\n') })
        await expect(preflight(projectDir, manifest, { allowDirty: true })).resolves.toEqual({ git: false, clean: false })
    })

    it('runs outside git, reporting that it could not check', async () => {
        await expect(preflight(projectDir, manifestWith({}), { allowDirty: false })).resolves.toEqual({ git: false, clean: false })
    })

    it('lets --force and --overwrite start over conflict markers, since they replace the file', async () => {
        await write('a.ts', MERGED)
        await expect(preflight(projectDir, manifestWith({ 'a.ts': sha256('y\n') }), { allowDirty: true, replacing: true }))
            .resolves.toEqual({ git: false, clean: false })
    })

    it('in a monorepo, looks only at the project directory', async () => {
        git('init', '-q')
        await write('apps/web/a.txt', 'a\n')
        await write('README.md', 'root\n')
        await commitAll()
        await write('README.md', 'edited elsewhere in the repository\n')
        await expect(preflight(path.join(projectDir, 'apps/web'), manifestWith({}), { allowDirty: false }))
            .resolves.toEqual({ git: true, clean: true })
    })
})

/** Files put back from HEAD are in their checked-out form, which is CRLF on a Windows runner with core.autocrlf. */
const lf = (text: string): string => text.replaceAll('\r\n', '\n')

describe('repairOverwrites', () => {
    it('puts back local edits a feature wrote over, and stages its version', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\nCOPY patches/ ./patches/\n')
        git('add', '-A')
        git('commit', '-q', '-m', 'init')
        const start = recordedAtStart(manifestWith({ Dockerfile: sha256('FROM node\n') }))

        // A feature that writes without the drift check.
        await write('Dockerfile', 'FROM node:24\n')
        const ctx = ctxRecording({ Dockerfile: sha256('FROM node:24\n') })

        const repairs = await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))
        expect(repairs).toEqual([{ rel: 'Dockerfile', featureId: 'test:feat', outcome: 'staged' }])
        expect(lf(await read('Dockerfile'))).toBe('FROM node\nCOPY patches/ ./patches/\n')
        expect(await read('.battlestack/pull/Dockerfile.new')).toBe('FROM node:24\n')
        expect(await read('.battlestack/pull/Dockerfile.patch')).toContain('+FROM node:24')
        expect(updateLedger(ctx).staged).toContain('Dockerfile')
        // Unmerged, so the next pull must still see the old upstream as the base.
        expect((ctx.state['files:test:feat'] as Record<string, string>).Dockerfile).toBe(sha256('FROM node\n'))
    })

    it('merges a feature\'s write into local edits when the earlier upstream version is known', async () => {
        const base = 'FROM node\nWORKDIR /app\nCOPY . .\nRUN build\nCMD start\n'
        git('init', '-q')
        await write('Dockerfile', base)
        await commitAll()
        await write('Dockerfile', base.replace('RUN build', 'RUN build --prod'))
        await commitAll()
        const start = recordedAtStart(manifestWith({ Dockerfile: sha256(base) }))

        const upstream = base.replace('FROM node', 'FROM node:24')
        await write('Dockerfile', upstream)
        const ctx = ctxRecording({ Dockerfile: sha256(upstream) })

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([{ rel: 'Dockerfile', featureId: 'test:feat', outcome: 'merged' }])
        expect(lf(await read('Dockerfile'))).toBe('FROM node:24\nWORKDIR /app\nCOPY . .\nRUN build --prod\nCMD start\n')
        expect(updateLedger(ctx).merged).toContain('Dockerfile')
    })

    it('puts back an owned file a feature wrote over even when it was unedited', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\n')
        await commitAll()
        // HEAD matches what battlestack recorded, so the file was never edited.
        const start = recordedAtStart(manifestWith({ Dockerfile: sha256('FROM node\n') }))

        await write('Dockerfile', 'FROM node:24\n')
        const ctx = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, projectDir, { 'owned:test:feat': ['Dockerfile'] })

        expect((await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).map((r) => r.outcome)).toEqual(['kept yours, owned'])
        expect(lf(await read('Dockerfile'))).toBe('FROM node\n')
    })

    it('puts back an owned file a feature wrote over, without staging anything', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\nCOPY patches/ ./patches/\n')
        git('add', '-A')
        git('commit', '-q', '-m', 'init')
        const start = recordedAtStart(manifestWith({ Dockerfile: sha256('FROM node\n') }))

        await write('Dockerfile', 'FROM node:24\n')
        // Owned under a feature other than the one that wrote it.
        const ctx = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, projectDir, { 'owned:other:feat': ['Dockerfile'] })

        const repairs = await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))
        expect(repairs).toEqual([{ rel: 'Dockerfile', featureId: 'test:feat', outcome: 'kept yours, owned' }])
        expect(lf(await read('Dockerfile'))).toBe('FROM node\nCOPY patches/ ./patches/\n')
        expect(await exists(path.join(projectDir, '.battlestack/pull/Dockerfile.new'))).toBe(false)
        expect(updateLedger(ctx).staged).toEqual([])
    })

    it('puts back an owned file a direct patch changed after a guarded writer skipped it', async () => {
        git('init', '-q')
        await write('app.config.ts', "primary: 'blue'\n")
        await commitAll()
        const start = recordedAtStart(manifestWith({ 'app.config.ts': sha256("primary: 'blue'\n") }))

        await write('app.config.ts', "primary: 'brand'\n")
        const ctx = ctxRecording({ 'app.config.ts': sha256("primary: 'brand'\n") }, projectDir, { 'owned:test:feat': ['app.config.ts'] })
        updateLedger(ctx).handled.push('app.config.ts')

        expect((await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).map((r) => r.outcome)).toEqual(['kept yours, owned'])
        expect(lf(await read('app.config.ts'))).toBe("primary: 'blue'\n")
        expect((ctx.state['files:test:feat'] as Record<string, string>)['app.config.ts']).toBe(sha256("primary: 'blue'\n"))
    })

    it('lets a structural file arrive through an upgrade at a path another feature tracked', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\n')
        await commitAll()
        const startManifest: ProjectManifest = {
            ...manifestWith({}),
            features: [{ id: 'other:feat', version: '1.0.0', files: { Dockerfile: sha256('FROM node\n') } }],
        }
        const start = recordedAtStart(startManifest)

        // test:feat ships the file for the first time and claims it as structural during this pull.
        await write('Dockerfile', 'FROM node:24\n')
        const ctx = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, projectDir, {
            'files:other:feat': { Dockerfile: sha256('FROM node:24\n') },
            'owned:test:feat': ['Dockerfile'],
        })
        updateLedger(ctx).handled.push('Dockerfile')

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedPaths(startManifest))).toEqual([])
        expect(await read('Dockerfile')).toBe('FROM node:24\n')
        expect((ctx.state['files:test:feat'] as Record<string, string>).Dockerfile).toBe(sha256('FROM node:24\n'))
    })

    it('leaves a file alone that was pristine before the pull', async () => {
        git('init', '-q')
        await write('a.ts', 'v1\n')
        git('add', '-A')
        git('commit', '-q', '-m', 'init')
        const start = recordedAtStart(manifestWith({ 'a.ts': sha256('v1\n') }))
        await write('a.ts', 'v2\n')
        const ctx = ctxRecording({ 'a.ts': sha256('v2\n') })

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([])
        expect(await read('a.ts')).toBe('v2\n')
    })

    it('compares against HEAD as checked out, so an eol-converted pristine file is not taken for an edit', async () => {
        git('init', '-q')
        await write('.gitattributes', '*.txt text eol=crlf\n')
        await write('a.txt', 'v1\r\n')
        await commitAll()
        const start = recordedAtStart(manifestWith({ 'a.txt': sha256('v1\r\n') }))
        await write('a.txt', 'v2\r\n')
        const ctx = ctxRecording({ 'a.txt': sha256('v2\r\n') })

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([])
        expect(await read('a.txt')).toBe('v2\r\n')
    })

    it('takes a file battlestack wrote as LF under core.autocrlf for pristine, as on a Windows runner', async () => {
        git('init', '-q')
        git('config', 'core.autocrlf', 'true')
        await write('a.txt', 'v1\n')
        await commitAll()
        const start = recordedAtStart(manifestWith({ 'a.txt': sha256('v1\n') }))
        await write('a.txt', 'v2\n')
        const ctx = ctxRecording({ 'a.txt': sha256('v2\n') })

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([])
        expect(await read('a.txt')).toBe('v2\n')
    })

    it('reads HEAD with the attributes of the file\'s repository path in a subdirectory project', async () => {
        git('init', '-q')
        await write('apps/web/.gitattributes', '/a.txt text eol=crlf\n')
        await write('apps/web/a.txt', 'v1\r\n')
        await commitAll()
        const start = recordedAtStart(manifestWith({ 'a.txt': sha256('v1\r\n') }))
        await write('apps/web/a.txt', 'v2\r\n')
        const ctx = ctxRecording({ 'a.txt': sha256('v2\r\n') }, path.join(projectDir, 'apps/web'))

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([])
        expect(await read('apps/web/a.txt')).toBe('v2\r\n')
    })

    it('works on a project in a subdirectory of the repository', async () => {
        git('init', '-q')
        await write('apps/web/Dockerfile', 'FROM node\nCOPY patches/ ./patches/\n')
        await commitAll()
        const web = path.join(projectDir, 'apps/web')
        const start = recordedAtStart(manifestWith({ Dockerfile: sha256('FROM node\n') }))
        await write('apps/web/Dockerfile', 'FROM node:24\n')
        const ctx = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, web)

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([{ rel: 'Dockerfile', featureId: 'test:feat', outcome: 'staged' }])
        expect(lf(await read('apps/web/Dockerfile'))).toBe('FROM node\nCOPY patches/ ./patches/\n')
        expect(await read('apps/web/.battlestack/pull/Dockerfile.new')).toBe('FROM node:24\n')
    })

    it('leaves the feature output alone under --force and --overwrite', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\nCOPY patches/ ./patches/\n')
        await commitAll()
        const start = recordedAtStart(manifestWith({ Dockerfile: sha256('FROM node\n') }))
        await write('Dockerfile', 'FROM node:24\n')

        const cli = parseArgs(['--overwrite'])
        const overwrite = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, projectDir, { force: cli.force, overwrite: cli.overwrite })
        expect(await repairOverwrites(overwrite, start, overwrite.registries, ownedAnywhere(overwrite))).toEqual([])
        expect(await read('Dockerfile')).toBe('FROM node:24\n')
        expect(await exists(path.join(projectDir, '.battlestack', 'pull', 'Dockerfile.bak'))).toBe(false)

        // --force keeps the output too, but saves the local version, as the drift-aware writers do.
        const force = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, projectDir, { force: true })
        expect((await repairOverwrites(force, start, force.registries, ownedAnywhere(force))).map((r) => r.outcome)).toEqual(['backed up'])
        expect(await read('Dockerfile')).toBe('FROM node:24\n')
        expect(lf(await read(path.join('.battlestack', 'pull', 'Dockerfile.bak')))).toBe('FROM node\nCOPY patches/ ./patches/\n')

        // --overwrite also takes an owned file, as confirmed at its prompt, and leaves no backup.
        const both = ctxRecording({ Dockerfile: sha256('FROM node:24\n') }, projectDir, { overwrite: true, force: true, 'owned:test:feat': ['Dockerfile'] })
        expect(await repairOverwrites(both, start, both.registries, ownedAnywhere(both))).toEqual([])
        expect(await read('Dockerfile')).toBe('FROM node:24\n')
    })

    it('puts back the record of the feature that wrote the file, not another tracker\'s', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\nCOPY patches/ ./patches/\n')
        await commitAll()
        const manifest = manifestWith({})
        manifest.features = [
            { id: 'test:x:other', version: '1.0.0', files: { Dockerfile: sha256('FROM other\n') } },
            { id: 'test:x:feat', version: '1.0.0', files: { Dockerfile: sha256('FROM node\n') } },
        ]
        const start = recordedAtStart(manifest)
        await write('Dockerfile', 'FROM node:24\n')
        // State maps key on bare ids while the manifest records fqids.
        const ctx = ctxRecording({}, projectDir)
        ctx.state = { 'files:x:other': { Dockerfile: sha256('FROM other\n') }, 'files:x:feat': { Dockerfile: sha256('FROM node:24\n') } }
        for (const id of ['x:other', 'x:feat']) {
            ctx.registries.features.register({ id, label: id, version: '1.0.0', stage: 0, async execute() {} } as never, { plugin: 'p', namespace: 'test' })
        }

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([{ rel: 'Dockerfile', featureId: 'x:feat', outcome: 'staged' }])
        expect(ctx.state['files:x:feat']).toEqual({ Dockerfile: sha256('FROM node\n') })
        expect(ctx.state['files:x:other']).toEqual({ Dockerfile: sha256('FROM other\n') })
    })

    it('puts back the record of every feature tracking a staged file', async () => {
        git('init', '-q')
        await write('Dockerfile', 'FROM node\nCOPY patches/ ./patches/\n')
        await commitAll()
        const manifest = manifestWith({})
        manifest.features = [
            { id: 'test:x:other', version: '1.0.0', files: { Dockerfile: sha256('FROM other\n') } },
            { id: 'test:x:feat', version: '1.0.0', files: { Dockerfile: sha256('FROM node\n') } },
        ]
        const start = recordedAtStart(manifest)
        await write('Dockerfile', 'FROM node:24\n')
        // Both re-baselined on the write, and a third feature started tracking the file during the pull.
        const ctx = ctxRecording({}, projectDir)
        ctx.state = {
            'files:x:other': { Dockerfile: sha256('FROM node:24\n') },
            'files:x:feat': { Dockerfile: sha256('FROM node:24\n') },
            'files:x:new': { Dockerfile: sha256('FROM node:24\n') },
        }
        for (const id of ['x:other', 'x:feat', 'x:new']) {
            ctx.registries.features.register({ id, label: id, version: '1.0.0', stage: 0, async execute() {} } as never, { plugin: 'p', namespace: 'test' })
        }

        expect((await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).map((r) => r.outcome)).toEqual(['staged'])
        expect(ctx.state['files:x:feat']).toEqual({ Dockerfile: sha256('FROM node\n') })
        expect(ctx.state['files:x:other']).toEqual({ Dockerfile: sha256('FROM other\n') })
        expect(ctx.state['files:x:new']).toEqual({})
    })

    it('stages a binary file instead of merging it as text', async () => {
        const base = 'a\nb\nc\nd\ne\n'
        git('init', '-q')
        await write('logo.png', base)
        await commitAll()
        await write('logo.png', base.replace('a', 'A'))
        await commitAll()
        const start = recordedAtStart(manifestWith({ 'logo.png': sha256(base) }))
        const upstream = base.replace('e', 'E')
        await write('logo.png', upstream)
        const ctx = ctxRecording({ 'logo.png': sha256(upstream) })

        expect(await repairOverwrites(ctx, start, ctx.registries, ownedAnywhere(ctx))).toEqual([{ rel: 'logo.png', featureId: 'test:feat', outcome: 'staged' }])
        expect(lf(await read('logo.png'))).toBe(base.replace('a', 'A'))
        expect(await read('.battlestack/pull/logo.png.new')).toBe(upstream)
        expect(updateLedger(ctx).merged).toEqual([])
    })
})

describe('report', () => {
    it('needs attention for conflicts, staged files, actions and a failed lint, not for clean merges', () => {
        expect(needsAttention({ ...EMPTY, merged: ['a'] })).toBe(false)
        expect(needsAttention({ ...EMPTY, conflicts: ['a'] })).toBe(true)
        expect(needsAttention({ ...EMPTY, actions: ['set a variable'] })).toBe(true)
        expect(needsAttention({ ...EMPTY, formatError: 'eslint exited 1' })).toBe(true)
        expect(needsAttention({ ...EMPTY, unmanaged: ['an edited file no feature ships'] })).toBe(true)
    })

    it('puts breaking changes first and tells an agent to pass them on', () => {
        const summary = { ...EMPTY, conflicts: ['a.ts'], breaking: ['**`x` 1.0.0 → 2.0.0:** Set `X`.'] }
        expect(needsAttention({ ...EMPTY, breaking: summary.breaking })).toBe(true)
        const text = renderReport(summary)
        expect(text.indexOf('## Breaking changes')).toBeLessThan(text.indexOf('## Conflicts'))
        expect(text).toMatch(/AI agent[\s\S]*tell them about every breaking change[\s\S]*## Breaking changes[\s\S]*Set `X`/)
        expect(renderReport({ ...EMPTY, conflicts: ['a.ts'] })).not.toContain('Breaking changes')
        expect(renderReport({ ...EMPTY, merged: ['a.ts'] })).not.toContain('AI agent')
    })

    it('explains how to resolve each kind of leftover', () => {
        const text = renderReport({ ...EMPTY, conflicts: ['a.ts'], staged: ['b.ts'], actions: ['Set `X`.'] })
        expect(text).toContain('## Conflicts')
        expect(text).toContain('git diff --check')
        expect(text).toContain('.battlestack/pull/<path>.new')
        expect(text).toContain('- Set `X`.')
        expect(text).not.toMatch(/—/)
    })

    it('warns that staged files can break the build and says why they had no earlier version', () => {
        const text = renderReport({ ...EMPTY, staged: ['b.ts'] })
        expect(text).toContain('may not build or type-check until these are merged')
        expect(text).toContain('created by an older version')
    })

    it('names the files that import a staged file under the staged list', () => {
        const text = renderReport({ ...EMPTY, staged: ['server/utils/ai-model.ts'], stagedImporters: ['server/utils/agent-runtime.ts'] })
        expect(text).toMatch(/## Staged for a manual merge[\s\S]*import a staged file[\s\S]*- `server\/utils\/agent-runtime\.ts`/)
    })

    it('asks for typecheck and tests over cleanly merged files', () => {
        expect(renderReport({ ...EMPTY, merged: ['a.ts'] })).toMatch(/## Merged cleanly\n\n.*run typecheck and the tests over these files/)
    })

    it('lists changes to shared files for review without counting them as work left', () => {
        const summary = { ...EMPTY, changes: ['`package.json`: removed `a` (`^1`) from dependencies'] }
        expect(needsAttention(summary)).toBe(false)
        expect(renderReport(summary)).toMatch(/## Other changes to review[\s\S]*- `package.json`: removed `a`/)
    })

    it('lists a suggestion under Optional without counting it as work left', () => {
        const summary = { ...EMPTY, suggestions: ['Add the header actions slot'] }
        expect(needsAttention(summary)).toBe(false)
        expect(renderReport(summary)).toMatch(/## Optional[\s\S]*- Add the header actions slot/)
        expect(renderReport(summary)).toContain('Nothing needs attention')
    })

    it('lists a restored file once under New files', () => {
        const text = renderReport({ ...EMPTY, added: ['a.ts'], restored: ['a.ts'] })
        expect(text.match(/^- `a\.ts`$/gm)).toHaveLength(1)
    })
})

describe('importersOfStaged', () => {
    it('names changed and new files that import a staged file, through relative paths and Nuxt aliases', async () => {
        git('init', '-q')
        await write('server/utils/ai-model.ts', 'export const a = 1\n')
        await write('server/utils/agent-runtime.ts', 'export {}\n')
        await write('server/api/chat.ts', 'export {}\n')
        await write('server/api/untouched.ts', "import { a } from '../utils/ai-model'\n")
        await write('app/components/Other.vue', '<script setup lang="ts"></script>\n')
        await commitAll()

        await write('server/utils/agent-runtime.ts', "import { getActiveReasoningEffort } from './ai-model'\n")
        await write('server/api/chat.ts', "const m = await import('#server/utils/ai-model.js')\n")
        await write('app/components/Other.vue', "<script setup lang=\"ts\">\nimport { x } from '~/utils/other'\n</script>\n")
        await write('server/api/new.ts', "export { a } from '~~/server/utils/ai-model'\n")

        expect(await importersOfStaged(projectDir, ['server/utils/ai-model.ts'])).toEqual([
            'server/api/chat.ts',
            'server/api/new.ts',
            'server/utils/agent-runtime.ts',
        ])
    })

    it('finds nothing when no staged file is source code', async () => {
        git('init', '-q')
        await write('a.ts', 'export {}\n')
        await commitAll()
        await write('a.ts', "import x from './logo.png'\n")
        expect(await importersOfStaged(projectDir, ['logo.png'])).toEqual([])
    })
})
