import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    CLIError,
    ErrorCode,
    MANIFEST_PATH,
    silentLoader,
    STAGE,
    updateLedger,
    writeManifest,
    writeRecorded,
    type BattlestackRegistries,
    type Feature,
    type ProjectManifest,
    type RunContext,
} from '@battlestack/core'
import { addCommand, removeCommand } from '../src/commands/add-remove.js'
import { pullCommand } from '../src/commands/pull.js'
import { writeReport } from '../src/commands/pull-safety.js'
import { buildRegistries, defaultArgs, withCwd, withCwdCapture } from './test-utils.js'

const NS = 'addtest'
const FW = 'add-fw'
const TPL = 'add-tpl'

async function fileExists(dir: string, rel: string): Promise<boolean> {
    try {
        await stat(path.join(dir, rel))
        return true
    } catch {
        return false
    }
}

/** Minimal installable feature: emits one recorded file named after its own id. */
function feature(id: string, extra: Partial<Feature> = {}): Feature {
    return {
        id,
        label: id,
        version: '1.0.0',
        stage: STAGE.STYLING,
        async execute(ctx) {
            await writeRecorded(ctx, id, `${id.replace(/:/g, '-')}.txt`, `${id}\n`)
        },
        ...extra,
    }
}

/**
 * Ids are authored BARE; `buildRegistries` finalizes them into namespaced fqids. That
 * divergence is what `add` must get right, and what a hand-written fixture cannot fake.
 */
function fixtures(base: Partial<Feature> = {}, extra: Feature[] = [], opt: Partial<Feature> = {}): { registries: BattlestackRegistries, warnings: string[] } {
    return buildRegistries({
        namespace: NS,
        frameworks: [{
            id: FW,
            label: FW,
            supportedFeatures: [
                'add:base',
                'add:opt',
                'add:owning',
                'add:other-fw',
                'add:not-in-template',
                // Advertised but never registered. `supportedFeatures` is a catalog of
                // ids a project MAY carry, so this is a supported state, not a warning.
                'add:unregistered',
                ...extra.map((f) => f.id),
            ],
        }],
        features: [
            feature('add:base', base),
            feature('add:opt', opt),
            feature('add:owning', {
                structuralFiles: () => ['add-owning.txt'],
            }),
            // Registered and advertised, but scoped to another framework.
            feature('add:other-fw', { frameworks: ['some-other-fw'] }),
            // Offered by the template but absent from `supportedFeatures`:
            // the framework check's real job.
            feature('add:not-advertised'),
            // Registered and advertised, but the template does not offer it.
            feature('add:not-in-template'),
            ...extra,
        ],
        templates: [{
            id: TPL,
            label: TPL,
            framework: FW,
            requiredFeatures: ['add:base'],
            optionalFeatures: ['add:opt', 'add:owning', 'add:other-fw', 'add:not-advertised', ...extra.map((f) => f.id)],
        }],
    })
}

interface Project {
    dir: string
    registries: BattlestackRegistries
    warnings: string[]
    manifest(): Promise<ProjectManifest>
}

const dirs: string[] = []

/**
 * Scaffold a project carrying only the template's required feature, via the real
 * `writeManifest`, so on-disk records hold fqids rather than whatever this file typed.
 */
async function project(fx = fixtures()): Promise<Project> {
    const { registries, warnings } = fx
    const dir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-add-test-'))
    dirs.push(dir)

    const base = registries.features.get('add:base')
    const ctx: RunContext = {
        projectName: path.basename(dir),
        projectDir: dir,
        framework: registries.frameworks.get(FW),
        template: registries.templates.get(TPL),
        enabledFeatures: new Set([base.fqid]),
        state: { packageManager: 'pnpm', skipInstall: true },
        debug: false,
        dryRun: false,
        registries,
    }
    await base.execute(ctx)
    await writeManifest(ctx)

    return {
        dir,
        registries,
        warnings,
        async manifest() {
            return JSON.parse(await readFile(path.join(dir, MANIFEST_PATH), 'utf8')) as ProjectManifest
        },
    }
}

afterEach(async () => {
    while (dirs.length > 0) await rm(dirs.pop()!, { recursive: true, force: true })
})

function add(featureId: string) {
    return (p: Project) =>
        addCommand(
            defaultArgs({ projectName: featureId, skipInstall: true }),
            undefined as never,
            p.registries,
        )
}

describe('the fixture really is in production shape', () => {
    // Guard on the guard: every test below is vacuous unless bare and fqid actually
    // DIFFER. Bare ids equalling fqids in test-world is what let past id bugs ship.
    it('stores fqids in the template feature lists, not the authored bare ids', async () => {
        const { registries } = fixtures()
        const tpl = registries.templates.get(TPL)
        expect(tpl.requiredFeatures).toEqual([`${NS}:add:base`])
        expect(tpl.optionalFeatures).toEqual([
            `${NS}:add:opt`,
            `${NS}:add:owning`,
            `${NS}:add:other-fw`,
            `${NS}:add:not-advertised`,
        ])
        expect(registries.features.get('add:opt').fqid).toBe(`${NS}:add:opt`)
    })

    it('finalizing produces no warnings: an advertised-but-unregistered id is a supported state', async () => {
        // `add:unregistered` has no feature behind it. Canonicalizing that field must
        // not turn the documented catalog shape into per-invocation warning noise.
        expect(fixtures().warnings).toEqual([])
    })
})

describe('battlestack add: accepts the ids the CLI itself reports', () => {
    let p: Project
    beforeEach(async () => {
        p = await project()
    })

    // `supportedFeatures` held bare ids and `optionalFeatures` fqids, both checked
    // against one input, so NO input satisfied both. Both spellings must work.
    it('adds an optional feature named by its bare authored id', async () => {
        await withCwd(p.dir, () => add('add:opt')(p))

        const ids = (await p.manifest()).features.map((f) => f.id)
        expect(ids).toContain(`${NS}:add:opt`)
    })

    it('adds an optional feature named by its fully-qualified id', async () => {
        await withCwd(p.dir, () => add(`${NS}:add:opt`)(p))

        const ids = (await p.manifest()).features.map((f) => f.id)
        expect(ids).toContain(`${NS}:add:opt`)
    })

    it('records the feature version and the files it emitted', async () => {
        await withCwd(p.dir, () => add('add:opt')(p))

        const rec = (await p.manifest()).features.find((f) => f.id === `${NS}:add:opt`)!
        expect(rec.version).toBe('1.0.0')
        // An empty `files` map is the silent-failure shape: the file was written but
        // the manifest lost it, so `pull`/`remove`/`doctor` treat it as untracked.
        expect(Object.keys(rec.files)).toEqual(['add-opt.txt'])
    })

    // The state bag is keyed by the feature's own BARE id, the string `execute()` passes
    // to `recordOwned`. Keying it off the user's input loses the other spelling.
    it('preserves structuralFiles ownership when the fqid is what the user typed', async () => {
        await withCwd(p.dir, () => add(`${NS}:add:owning`)(p))

        const rec = (await p.manifest()).features.find((f) => f.id === `${NS}:add:owning`)!
        expect(rec.ownedByUser).toEqual(['add-owning.txt'])
    })

    it('reports an already-installed feature named by the other spelling', async () => {
        await withCwd(p.dir, () => add('add:opt')(p))
        // The manifest holds the fqid; asking again by the BARE id must recognise it as
        // installed. A second install clobbers the hashes a user's edits are diffed against.
        const lines = await withCwdCapture(p.dir, () => add('add:opt')(p))

        expect(lines.join('\n')).toMatch(/already installed/)
        const matching = (await p.manifest()).features.filter((f) => f.id === `${NS}:add:opt`)
        expect(matching).toHaveLength(1)
    })

    // Each leg named by a DIFFERENT spelling. `pull` checks `optedOut` against the
    // template's fqid lists, so a bare entry there resurrects a removed feature.
    it('round-trips add → remove → add, mixing bare and fully-qualified spellings', async () => {
        await withCwd(p.dir, () => add('add:opt')(p))
        expect(await fileExists(p.dir, 'add-opt.txt')).toBe(true)

        await withCwd(p.dir, () =>
            removeCommand(
                defaultArgs({ projectName: `${NS}:add:opt`, skipInstall: true }),
                undefined as never,
                p.registries,
            ),
        )
        const removed = await p.manifest()
        expect(removed.features.map((f) => f.id)).not.toContain(`${NS}:add:opt`)
        expect(removed.optedOut).toContain(`${NS}:add:opt`)
        expect(await fileExists(p.dir, 'add-opt.txt')).toBe(false)

        await withCwd(p.dir, () => add(`${NS}:add:opt`)(p))
        const readded = await p.manifest()
        expect(readded.features.map((f) => f.id)).toContain(`${NS}:add:opt`)
        expect(readded.optedOut ?? []).not.toContain(`${NS}:add:opt`)
        expect(await fileExists(p.dir, 'add-opt.txt')).toBe(true)
    })

    // `remove` reached the manifest's fqid records with the user's raw input too, so a
    // bare-spelled removal reported "not installed" for a feature that plainly was.
    it('removes a feature named by its bare authored id', async () => {
        await withCwd(p.dir, () => add('add:opt')(p))
        await withCwd(p.dir, () =>
            removeCommand(
                defaultArgs({ projectName: 'add:opt', skipInstall: true }),
                undefined as never,
                p.registries,
            ),
        )

        expect((await p.manifest()).features.map((f) => f.id)).not.toContain(`${NS}:add:opt`)
    })
})

describe('battlestack add: .env.example', () => {
    const envFx = (): ReturnType<typeof fixtures> => fixtures(
        { collectEnv: () => [{ key: 'NUXT_BASE_URL', value: 'http://factory', group: 'Base' }] },
        [],
        { collectEnv: () => [{ key: 'NUXT_OPT_TOKEN', value: 'opt-default', group: 'Opt' }] },
    )
    const edited = [
        '# Base',
        'NUXT_BASE_URL=https://gateway.example.test',
        'NUXT_LOCAL_ONLY=1',
        '',
    ].join('\n')

    it('keeps existing keys, values and order, and appends only the added feature\'s keys', async () => {
        const p = await project(envFx())
        await writeFile(path.join(p.dir, '.env.example'), edited)
        await writeFile(path.join(p.dir, '.env'), edited)

        await withCwd(p.dir, () => add('add:opt')(p))

        const example = await readFile(path.join(p.dir, '.env.example'), 'utf8')
        expect(example.startsWith(edited)).toBe(true)
        expect(example.slice(edited.length)).toBe('\n# Opt\nNUXT_OPT_TOKEN=opt-default\n')
    })

    it('puts the new keys above the project-specific section', async () => {
        const custom = '# Project-specific keys, preserved by battlestack across `battlestack install` (battlestack only manages the keys above).'
        const p = await project(envFx())
        const source = `# Base\nNUXT_BASE_URL=https://gateway.example.test\n\n${custom}\nNUXT_LOCAL_ONLY=1\n`
        await writeFile(path.join(p.dir, '.env.example'), source)
        await writeFile(path.join(p.dir, '.env'), source)

        await withCwd(p.dir, () => add('add:opt')(p))

        expect(await readFile(path.join(p.dir, '.env.example'), 'utf8')).toBe(
            `# Base\nNUXT_BASE_URL=https://gateway.example.test\n\n# Opt\nNUXT_OPT_TOKEN=opt-default\n\n${custom}\nNUXT_LOCAL_ONLY=1\n`,
        )
    })
})

describe('battlestack add and remove refresh the generated docs', () => {
    /** Stands in for the preset's docs feature: writes every enabled feature's `collectDocs` headings. */
    const docsWriter = feature('nuxt4:docs', {
        async execute(ctx) {
            await writeDocs(ctx)
        },
        async update(ctx) {
            await writeDocs(ctx)
            return { written: ['DOCS.md'], skipped: [], notes: [] }
        },
    })
    async function writeDocs(ctx: RunContext): Promise<void> {
        const headings = [...ctx.enabledFeatures]
            .flatMap((id) => ctx.registries.features.get(id).collectDocs?.(ctx) ?? [])
            .map((d) => `## ${d.heading}`)
        await writeRecorded(ctx, 'nuxt4:docs', 'DOCS.md', `${headings.join('\n')}\n`)
    }
    const docsFx = (): ReturnType<typeof fixtures> => fixtures({}, [docsWriter], {
        collectDocs: () => [{ heading: 'Opt section', body: 'opt', targets: ['readme'] }],
    })

    it('adds the added feature\'s section and drops it again on remove', async () => {
        const p = await project(docsFx())
        await withCwd(p.dir, () => add('nuxt4:docs')(p))
        expect(await readFile(path.join(p.dir, 'DOCS.md'), 'utf8')).not.toContain('Opt section')

        await withCwd(p.dir, () => add('add:opt')(p))
        const added = await readFile(path.join(p.dir, 'DOCS.md'), 'utf8')
        expect(added).toContain('## Opt section')
        // The record follows the regenerated file, so it does not read as drift.
        const record = (await p.manifest()).features.find((f) => f.id === `${NS}:nuxt4:docs`)!
        expect(record.files['DOCS.md']).toBe(createHash('sha256').update(added).digest('hex'))

        await withCwd(p.dir, () =>
            removeCommand(defaultArgs({ projectName: 'add:opt', skipInstall: true }), undefined as never, p.registries))
        expect(await readFile(path.join(p.dir, 'DOCS.md'), 'utf8')).not.toContain('Opt section')
    })

    it('leaves out a record whose plugin is not loaded, as pull does', async () => {
        const p = await project(docsFx())
        await withCwd(p.dir, () => add('nuxt4:docs')(p))
        await withCwd(p.dir, () => add('add:opt')(p))
        const manifest = await p.manifest()
        manifest.features.push({ id: 'gone:feature', version: '1.0.0', files: {} })
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(manifest, null, 2))

        await withCwd(p.dir, () =>
            removeCommand(defaultArgs({ projectName: 'add:opt', skipInstall: true }), undefined as never, p.registries))

        expect((await p.manifest()).features.map((f) => f.id)).not.toContain(`${NS}:add:opt`)
        expect(await readFile(path.join(p.dir, 'DOCS.md'), 'utf8')).not.toContain('Opt section')
    })
})

describe('battlestack remove: runs the feature\'s remove hook', () => {
    const removeOpt = (p: Project): Promise<void> => withCwd(p.dir, () =>
        removeCommand(defaultArgs({ projectName: 'add:opt', skipInstall: true }), undefined as never, p.registries))

    it('after its files are gone, with the feature no longer enabled', async () => {
        const seen: Array<{ fileLeft: boolean, enabled: boolean }> = []
        const p = await project(fixtures({}, [], {
            async remove(ctx) {
                seen.push({
                    fileLeft: await fileExists(ctx.projectDir, 'add-opt.txt'),
                    enabled: ctx.enabledFeatures.has(`${NS}:add:opt`),
                })
            },
        }))
        await withCwd(p.dir, () => add('add:opt')(p))
        await removeOpt(p)

        expect(seen).toEqual([{ fileLeft: false, enabled: false }])
    })

    it('still records the removal when the hook throws', async () => {
        const p = await project(fixtures({}, [], {
            async remove() {
                throw new Error('config is not a literal')
            },
        }))
        await withCwd(p.dir, () => add('add:opt')(p))
        await removeOpt(p)

        const after = await p.manifest()
        expect(after.features.map((f) => f.id)).not.toContain(`${NS}:add:opt`)
        expect(after.optedOut).toContain(`${NS}:add:opt`)
    })

    it('is skipped on --dry-run', async () => {
        let calls = 0
        const p = await project(fixtures({}, [], {
            async remove() {
                calls++
            },
        }))
        await withCwd(p.dir, () => add('add:opt')(p))
        await withCwd(p.dir, () =>
            removeCommand(defaultArgs({ projectName: 'add:opt', skipInstall: true, dryRun: true }), undefined as never, p.registries))

        expect(calls).toBe(0)
    })
})

describe('battlestack remove: dependencies leave with the feature', () => {
    it('strips what the feature declares and what it retired, and nothing else', async () => {
        const p = await project(fixtures({}, [], {
            collectDeps: () => ({ prod: ['declared-dep@^1'], retired: ['retired-dep@^1'] }),
        }))
        const pkgPath = path.join(p.dir, 'package.json')
        await writeFile(pkgPath, JSON.stringify({ dependencies: {} }))
        await withCwd(p.dir, () => add('add:opt')(p))
        // A project from before the feature retired the dep still lists it.
        await writeFile(pkgPath, JSON.stringify({
            dependencies: { 'declared-dep': '^1', 'retired-dep': '^1', 'unrelated-dep': '^2' },
        }))

        await withCwd(p.dir, () =>
            removeCommand(
                defaultArgs({ projectName: 'add:opt', skipInstall: true }),
                undefined as never,
                p.registries,
            ),
        )

        const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { dependencies: Record<string, string> }
        expect(pkg.dependencies).toEqual({ 'unrelated-dep': '^2' })
    })

    it('keeps a retired dep whose spec was edited by hand', async () => {
        const p = await project(fixtures({}, [], {
            collectDeps: () => ({ prod: ['declared-dep@^1'], retired: ['retired-dep@^1'] }),
        }))
        const pkgPath = path.join(p.dir, 'package.json')
        await writeFile(pkgPath, JSON.stringify({ dependencies: {} }))
        await withCwd(p.dir, () => add('add:opt')(p))
        await writeFile(pkgPath, JSON.stringify({
            dependencies: { 'declared-dep': '^1', 'retired-dep': '1.4.2' },
        }))

        await withCwd(p.dir, () =>
            removeCommand(
                defaultArgs({ projectName: 'add:opt', skipInstall: true }),
                undefined as never,
                p.registries,
            ),
        )

        const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { dependencies: Record<string, string> }
        expect(pkg.dependencies).toEqual({ 'retired-dep': '1.4.2' })
    })

    it('reads an npm alias by its alias name, on add and on remove', async () => {
        const p = await project(fixtures({}, [], {
            collectDeps: () => ({
                prod: ['kept-v2@npm:kept@^2'],
                retired: ['gone-v1@npm:gone@^1'],
            }),
        }))
        const pkgPath = path.join(p.dir, 'package.json')
        await writeFile(pkgPath, JSON.stringify({ dependencies: {} }))
        await withCwd(p.dir, () => add('add:opt')(p))
        const added = JSON.parse(await readFile(pkgPath, 'utf8')) as { dependencies: Record<string, string> }
        expect(added.dependencies).toEqual({ 'kept-v2': 'npm:kept@^2' })

        await writeFile(pkgPath, JSON.stringify({
            dependencies: { 'kept-v2': 'npm:kept@^2', 'gone-v1': 'npm:gone@^1', 'unrelated-dep': '^2' },
        }))
        await withCwd(p.dir, () =>
            removeCommand(
                defaultArgs({ projectName: 'add:opt', skipInstall: true }),
                undefined as never,
                p.registries,
            ),
        )

        const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { dependencies: Record<string, string> }
        expect(pkg.dependencies).toEqual({ 'unrelated-dep': '^2' })
    })
})

/**
 * The framework preset cannot enumerate third-party plugins in `supportedFeatures`,
 * so `extendTemplate` doubles as the catalog opt-in (applied in `finalizeRegistries`).
 * Without it, a plugin feature scaffolds fine but `add` refuses it on every existing
 * project — the coa:nuxt4:theme case.
 */
describe('battlestack add: accepts plugin features injected via extendTemplate', () => {
    function pluginFixtures() {
        return buildRegistries(
            {
                namespace: NS,
                frameworks: [{
                    id: FW,
                    label: FW,
                    // Deliberately does NOT advertise the plugin's feature.
                    supportedFeatures: ['add:base'],
                }],
                features: [feature('add:base')],
                templates: [{
                    id: TPL,
                    label: TPL,
                    framework: FW,
                    requiredFeatures: ['add:base'],
                    optionalFeatures: [],
                }],
            },
            {
                namespace: 'coa',
                features: [feature('add:theme', { frameworks: [FW] })],
                extensions: [{ templateId: TPL, addOptionalFeatures: ['add:theme'] }],
            },
        )
    }

    it('adds the plugin feature on an existing project, framework preset unchanged', async () => {
        const p = await project(pluginFixtures())
        expect(p.warnings).toEqual([])

        await withCwd(p.dir, () => add('coa:add:theme')(p))

        const ids = (await p.manifest()).features.map((f) => f.id)
        expect(ids).toContain('coa:add:theme')
        expect(await fileExists(p.dir, 'add-theme.txt')).toBe(true)
    })
})

/**
 * `removeCommand` persisted the user's typed spelling into `optedOut` while `pull`
 * compares that list against the template's fqid lists, so a bare opt-out never matched.
 */
describe('battlestack remove → pull does not resurrect the feature', () => {
    it('records the fqid in optedOut, so a bare-id removal survives a pull', async () => {
        // `add:base` is the REQUIRED feature deliberately: `pull` only rehydrates
        // `template.requiredFeatures`, so an optional one never reaches the opt-out check.
        const p = await project()
        expect(await fileExists(p.dir, 'add-base.txt')).toBe(true)

        await withCwd(p.dir, () =>
            removeCommand(
                defaultArgs({ projectName: 'add:base', skipInstall: true }),
                undefined as never,
                p.registries,
            ),
        )

        // Raw bytes, deliberately not `readManifest`, which repairs a bare entry in
        // memory and would mask the very thing being checked. This is the real guard.
        expect((await p.manifest()).optedOut).toEqual([`${NS}:add:base`])

        await withCwd(p.dir, () =>
            pullCommand(
                defaultArgs({ skipInstall: true, skills: false, format: false }),
                silentLoader(),
                p.registries,
            ),
        )

        // Over-determined: `migrateManifest` also canonicalizes bare `optedOut` on read
        // (pinned in `core/test/manifest-migration.test.ts`), so this leg cannot fail alone.
        const after = await p.manifest()
        expect(after.features.map((f) => f.id)).not.toContain(`${NS}:add:base`)
        expect(after.optedOut).toEqual([`${NS}:add:base`])
        // The file staying gone is the user-visible half: a manifest that omits the
        // record while the files are back on disk is still the handover leak.
        expect(await fileExists(p.dir, 'add-base.txt')).toBe(false)
    })
})

describe('battlestack add: still rejects what it should', () => {
    let p: Project
    beforeEach(async () => {
        p = await project()
    })

    // Asserted on the `UNKNOWN_FEATURE` code *and* the suggestion list, not the message:
    // deleting `addCommand`'s guard still yields that substring via `Registry.get`.
    async function expectUnknownFeature(id: string): Promise<void> {
        const err = await withCwd(p.dir, () => add(id)(p)).then(
            () => { throw new Error(`expected "${id}" to be rejected`) },
            (e: unknown) => e,
        )
        expect(err).toBeInstanceOf(CLIError)
        expect((err as CLIError).code).toBe(ErrorCode.UNKNOWN_FEATURE)
        expect((err as CLIError).message).toContain(`${NS}:add:opt`)
    }

    it('rejects an id no plugin registered', async () => {
        await expectUnknownFeature('add:nope')
    })

    it('rejects an id advertised by the framework but registered by nobody', async () => {
        // In `supportedFeatures`, no feature behind it. Must fail as unknown rather than
        // being waved through by the framework check.
        await expectUnknownFeature('add:unregistered')
    })

    it('rejects a feature the template does not offer', async () => {
        await expect(
            withCwd(p.dir, () => add('add:not-in-template')(p)),
        ).rejects.toThrow(/not optional for template/)
    })

    it('rejects a feature the framework does not advertise', async () => {
        await expect(
            withCwd(p.dir, () => add('add:not-advertised')(p)),
        ).rejects.toThrow(/not advertised by framework/)
    })

    it('rejects a feature scoped to a different framework', async () => {
        await expect(
            withCwd(p.dir, () => add('add:other-fw')(p)),
        ).rejects.toThrow(/not supported by framework/)
    })

    it('leaves the manifest untouched when validation rejects', async () => {
        const before = await p.manifest()
        await expect(withCwd(p.dir, () => add('add:not-advertised')(p))).rejects.toThrow()
        expect(await p.manifest()).toEqual(before)
    })

    it('throws outside a battlestack project', async () => {
        const outside = await mkdtemp(path.join(os.tmpdir(), 'battlestack-add-outside-'))
        dirs.push(outside)
        await expect(
            withCwd(outside, () => add('add:opt')(p)),
        ).rejects.toThrow(/Not inside a battlestack project/)
    })
})

// The invariant whose absence caused the bug: the CLI must never print an id it will then
// reject. Asserted on ids actually PRINTED, not re-derived, so it checks the round-trip.
describe('battlestack add --help offers only ids that add accepts', () => {
    it('every id the help lists is accepted', async () => {
        const p = await project()

        const lines = await withCwdCapture(p.dir, () =>
            addCommand(defaultArgs({ help: true }), undefined as never, p.registries),
        )
        // `ui.kv` prints `  <id><padding>  <label>`; the id is the first token.
        const offered = lines
            .map((line) => line.trim().split(/\s+/)[0] ?? '')
            .filter((token) => /^[a-z0-9][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)+$/.test(token))

        // Guard against a vacuous pass: if the help stopped listing anything, every
        // assertion below would still be green.
        expect(offered.length).toBeGreaterThan(0)
        expect(offered).toContain(`${NS}:add:opt`)

        for (const id of offered) {
            await withCwd(p.dir, () =>
                addCommand(
                    defaultArgs({ projectName: id, skipInstall: true, dryRun: true }),
                    undefined as never,
                    p.registries,
                ),
            )
        }
    })
})

// The same invariant where users actually reach it: `printAddHelp` is unreachable from
// the CLI, so the ids a real user sees come from error messages, not the help text.
describe('battlestack add error messages suggest only addable ids', () => {
    it('every id an error suggests is itself accepted', async () => {
        const p = await project()
        // Install one optional feature first, so "already installed" is a live exclusion
        // rather than a vacuously-satisfied one. Caught by mutation, not by inspection.
        await withCwd(p.dir, () => add('add:opt')(p))

        // `add:other-fw` is in `optionalFeatures` but scoped to another framework, so it
        // must NOT be suggested even though the raw array contains it.
        const err = await withCwd(p.dir, () => add('add:nope')(p)).then(
            () => { throw new Error('expected rejection') },
            (e: unknown) => e as CLIError,
        )
        const suggested = err.message
            .split(/[\s,]+/)
            .map((token) => token.replace(/[.".]+$/, ''))
            .filter((token) => /^[a-z0-9][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)+$/.test(token))
            .filter((token) => token !== 'add:nope')

        expect(suggested.length).toBeGreaterThan(0)
        expect(suggested).not.toContain(`${NS}:add:other-fw`)
        // Asserted directly, not via the loop below: re-adding an installed feature is a
        // graceful skip, so a loop checking "nothing was rejected" cannot see it.
        expect(suggested).not.toContain(`${NS}:add:opt`)
        for (const id of suggested) {
            await withCwd(p.dir, () =>
                addCommand(
                    defaultArgs({ projectName: id, skipInstall: true, dryRun: true }),
                    undefined as never,
                    p.registries,
                ),
            )
        }
    })
})

describe('battlestack add --dry-run', () => {
    it('reports what it would do and writes nothing', async () => {
        const p = await project()
        const before = await p.manifest()

        const lines = await withCwdCapture(p.dir, () =>
            addCommand(
                defaultArgs({ projectName: 'add:opt', skipInstall: true, dryRun: true }),
                undefined as never,
                p.registries,
            ),
        )

        expect(lines.join('\n')).toMatch(/dry-run/)
        expect(await p.manifest()).toEqual(before)
    })
})

describe('battlestack add into an existing file', () => {
    it('keeps the project\'s file, stages the feature\'s version and flags the run', async () => {
        const p = await project()
        await writeFile(path.join(p.dir, 'add-opt.txt'), 'the project\'s own file\n')

        await withCwd(p.dir, () => add('add:opt')(p))

        expect(await readFile(path.join(p.dir, 'add-opt.txt'), 'utf8')).toBe('the project\'s own file\n')
        expect(await readFile(path.join(p.dir, '.battlestack', 'pull', 'add-opt.txt.new'), 'utf8')).toBe('add:opt\n')
        expect(await fileExists(p.dir, '.battlestack/pull/REPORT.md')).toBe(true)
        expect(process.exitCode).toBe(2)
        process.exitCode = undefined
    })
})

describe('battlestack add over a path another feature owns', () => {
    it('leaves the owned file alone and stages nothing', async () => {
        const p = await project()
        await writeFile(path.join(p.dir, 'add-opt.txt'), 'the project\'s own file\n')
        const manifest = await p.manifest()
        manifest.features[0]!.ownedByUser = ['add-opt.txt']
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(manifest), 'utf8')

        process.exitCode = undefined
        await withCwd(p.dir, () => add('add:opt')(p))

        expect(await readFile(path.join(p.dir, 'add-opt.txt'), 'utf8')).toBe('the project\'s own file\n')
        expect(await fileExists(p.dir, '.battlestack/pull/add-opt.txt.new')).toBe(false)
        expect(process.exitCode).toBeUndefined()
        process.exitCode = undefined
    })
})

describe('battlestack add after a pull that left work', () => {
    it('keeps the pull\'s items in REPORT.md next to its own', async () => {
        const p = await project()
        await writeReport(p.dir, {
            merged: [], conflicts: ['app/conflicted.ts'], staged: [], backups: [], unmanaged: [], restored: [],
            added: [], orphans: [], actions: ['Run the new database migration'], repairs: [],
        })
        await writeFile(path.join(p.dir, 'add-opt.txt'), 'the project\'s own file\n')

        await withCwd(p.dir, () => add('add:opt')(p))

        const report = await readFile(path.join(p.dir, '.battlestack', 'pull', 'REPORT.md'), 'utf8')
        expect(report).toContain('`add-opt.txt`')
        expect(report).toContain('`app/conflicted.ts`')
        expect(report).toContain('Run the new database migration')
        expect(report.indexOf('`add-opt.txt`')).toBeLessThan(report.indexOf('# battlestack pull report'))
        process.exitCode = undefined
    })
})

describe('battlestack remove of a feature whose plugin is not loaded', () => {
    it('drops only the record and leaves the files', async () => {
        const p = await project()
        const manifestPath = path.join(p.dir, MANIFEST_PATH)
        const m = await p.manifest()
        m.features.push({ id: 'gone:feature', version: '1.0.0', files: { 'gone.txt': 'abc' } })
        await writeFile(manifestPath, JSON.stringify(m))
        await writeFile(path.join(p.dir, 'gone.txt'), 'still here\n')

        await withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: 'gone:feature' }), undefined as never, p.registries))

        const after = await p.manifest()
        expect(after.features.map((f) => f.id)).not.toContain('gone:feature')
        expect(after.optedOut).toContain('gone:feature')
        expect(await readFile(path.join(p.dir, 'gone.txt'), 'utf8')).toBe('still here\n')
    })

    const GONE = 'goneplugin:gone:feature'

    async function withGone(p: Project): Promise<void> {
        const m = await p.manifest()
        m.features.push({ id: GONE, version: '1.0.0', files: { 'gone.txt': 'abc' } })
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(m))
    }

    const remove = (p: Project, force = false): Promise<void> =>
        withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: GONE, force }), undefined as never, p.registries))

    it('refuses when an installed feature requires it, unless --force', async () => {
        const p = await project(fixtures({ requires: ['gone:feature'] }))
        await withGone(p)

        await expect(remove(p)).rejects.toThrow(`${NS}:add:base requires it`)
        expect((await p.manifest()).features.map((f) => f.id)).toContain(GONE)

        await remove(p, true)
        expect((await p.manifest()).features.map((f) => f.id)).not.toContain(GONE)
    })

    it('refuses a required feature, unless --force', async () => {
        const p = await project()
        // Loading drops an unresolvable id from requiredFeatures; a template listing it anyway still reaches the check.
        p.registries.templates.get(TPL).requiredFeatures.push(GONE)
        await withGone(p)

        await expect(remove(p)).rejects.toThrow('required feature')
        expect((await p.manifest()).features.map((f) => f.id)).toContain(GONE)

        await remove(p, true)
        expect((await p.manifest()).features.map((f) => f.id)).not.toContain(GONE)
    })
})

describe('battlestack remove keeps ownership the removed feature held for others', () => {
    it('moves an owned path the feature did not track to the features that do', async () => {
        const p = await project()
        await withCwd(p.dir, () => add('add:opt')(p))
        const m = await p.manifest()
        m.features.find((f) => f.id === `${NS}:add:opt`)!.ownedByUser = ['add-base.txt']
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(m))

        await withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: 'add:opt', skipInstall: true }), undefined as never, p.registries))

        const base = (await p.manifest()).features.find((f) => f.id === `${NS}:add:base`)!
        expect(base.ownedByUser).toEqual(['add-base.txt'])
    })

    it('does the same for a feature whose plugin is not loaded', async () => {
        const p = await project()
        const m = await p.manifest()
        m.features.push({ id: 'gone:feature', version: '1.0.0', files: {}, ownedByUser: ['add-base.txt'] })
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(m))

        await withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: 'gone:feature' }), undefined as never, p.registries))

        const base = (await p.manifest()).features.find((f) => f.id === `${NS}:add:base`)!
        expect(base.ownedByUser).toEqual(['add-base.txt'])
    })
})

describe('battlestack remove takes the project lock', () => {
    it('refuses while another battlestack process holds it', async () => {
        const p = await project()
        const lock = { pid: process.pid, hostname: os.hostname(), startedAt: new Date().toISOString(), command: 'battlestack pull' }
        await writeFile(path.join(p.dir, '.battlestack', 'lock'), JSON.stringify(lock))

        await expect(withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: 'add:base' }), undefined as never, p.registries)))
            .rejects.toThrow('Another battlestack process')
        expect((await p.manifest()).features.map((f) => f.id)).toContain(`${NS}:add:base`)
    })
})

describe('battlestack add with only steps left', () => {
    it('says so instead of counting files to merge', async () => {
        const steps = feature('add:steps', {
            async execute(ctx) {
                updateLedger(ctx).actions.push('Set a secret in production')
            },
        })
        const p = await project(fixtures({}, [steps]))

        const lines = await withCwdCapture(p.dir, () => add('add:steps')(p))

        expect(lines.join('\n')).toContain(`Added ${NS}:add:steps, with steps left`)
        expect(process.exitCode).toBe(2)
        process.exitCode = undefined
    })
})

describe('battlestack add twice into the same report', () => {
    it('replaces its own earlier section instead of stacking another', async () => {
        const p = await project()
        await writeReport(p.dir, {
            merged: [], conflicts: [], staged: [], backups: [], unmanaged: [], restored: [],
            added: [], orphans: [], actions: ['Run the new database migration'], repairs: [],
        })
        await writeFile(path.join(p.dir, 'add-opt.txt'), 'the project\'s own file\n')

        await withCwd(p.dir, () => add('add:opt')(p))
        await withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: 'add:opt' }), undefined as never, p.registries))
        await withCwd(p.dir, () => add('add:opt')(p))
        process.exitCode = undefined

        const report = await readFile(path.join(p.dir, '.battlestack', 'pull', 'REPORT.md'), 'utf8')
        expect(report.match(new RegExp(`^# battlestack add ${NS}:add:opt$`, 'gm'))).toHaveLength(1)
        expect(report.match(/`add-opt\.txt`/g)).toHaveLength(1)
        expect(report).toContain('Run the new database migration')
    })
})

describe('battlestack add and remove leave the versions of other features as recorded', () => {
    async function recordBaseAt(p: Project, version: string): Promise<void> {
        const manifest = await p.manifest()
        manifest.features.find((f) => f.id === `${NS}:add:base`)!.version = version
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(manifest, null, 2))
    }
    const baseVersion = async (p: Project) => (await p.manifest()).features.find((f) => f.id === `${NS}:add:base`)!.version

    // 2.0.0: the installed plugin is older than the project. 0.9.0: it has an update that only pull applies.
    it.each([['2.0.0', true], ['0.9.0', false]])('with add:base recorded at %s and 1.0.0 installed', async (recorded, warns) => {
        const p = await project()
        await recordBaseAt(p, recorded)
        const lines = await withCwdCapture(p.dir, () => add('add:opt')(p))
        expect(await baseVersion(p)).toBe(recorded)
        lines.push(...await withCwdCapture(p.dir, () =>
            removeCommand(defaultArgs({ projectName: 'add:opt', skipInstall: true }), undefined as never, p.registries)))
        expect(await baseVersion(p)).toBe(recorded)
        expect(lines.filter((l) => l.includes('the project has 2.0.0, but this machine has 1.0.0'))).toHaveLength(warns ? 2 : 0)
    })

    it('does not rewrite the docs with a writer older than the project', async () => {
        const update = vi.fn(async () => ({ written: [], skipped: [], notes: [] }))
        const p = await project(fixtures({}, [feature('nuxt4:docs', { update })]))
        await withCwd(p.dir, () => add('nuxt4:docs')(p))
        update.mockClear()
        const manifest = await p.manifest()
        manifest.features.find((f) => f.id === `${NS}:nuxt4:docs`)!.version = '2.0.0'
        await writeFile(path.join(p.dir, MANIFEST_PATH), JSON.stringify(manifest, null, 2))

        await withCwd(p.dir, () => add('add:opt')(p))

        expect(update).not.toHaveBeenCalled()
    })
})

describe('features that need other features', () => {
    const chain = (): Feature[] => [
        feature('add:db', { label: 'Database' }),
        feature('add:auth', { label: 'Auth', requires: ['add:db'], requiresReason: { 'add:db': 'sessions live there' } }),
        feature('add:sso', { label: 'SSO', requires: ['add:auth'], requiresReason: { 'add:auth': 'it signs in to an account' } }),
    ]
    const error = async (p: Project, id: string): Promise<CLIError> => {
        const result = await withCwd(p.dir, () => add(id)(p)).then(() => null, (e: unknown) => e)
        expect(result).toBeInstanceOf(CLIError)
        return result as CLIError
    }

    it('refuses with the reason for each one and the commands in the order that works', async () => {
        const p = await project(fixtures({}, chain()))
        const before = await p.manifest()
        const err = await error(p, 'add:sso')

        expect(err.code).toBe(ErrorCode.MISSING_REQUIREMENT)
        expect(err.message).toContain(`SSO needs Auth (${NS}:add:auth): it signs in to an account`)
        expect(err.message).toContain(`Auth needs Database (${NS}:add:db): sessions live there`)
        const commands = err.message.split('\n').filter((l) => l.startsWith('  battlestack add ')).map((l) => l.trim().split(' ').at(-1)!)
        expect(commands).toEqual([`${NS}:add:db`, `${NS}:add:auth`, `${NS}:add:sso`])
        expect(await p.manifest()).toEqual(before)

        for (const id of commands) await withCwd(p.dir, () => add(id)(p))
        expect((await p.manifest()).features.map((f) => f.id)).toEqual(expect.arrayContaining(commands))
    })

    it('names the templates that have them when this one does not', async () => {
        const fx = buildRegistries({
            namespace: NS,
            frameworks: [{ id: FW, label: FW, supportedFeatures: ['add:base', ...chain().map((f) => f.id)] }],
            features: [feature('add:base'), ...chain()],
            templates: [
                { id: TPL, label: TPL, framework: FW, requiredFeatures: ['add:base'], optionalFeatures: [] },
                { id: 'full-tpl', label: 'full', framework: FW, requiredFeatures: ['add:base', 'add:db', 'add:auth'], optionalFeatures: ['add:sso'] },
            ],
        })
        const err = await error(await project(fx), 'add:sso')
        expect(err.message).toContain('These templates do: full-tpl.')
        expect(err.message).toContain(`battlestack <project-name> full-tpl --features ${NS}:add:sso`)
        expect(err.message).not.toContain('Add them in this order')
    })

    it('lists them apart from the addable ones in the help', async () => {
        const p = await project(fixtures({}, chain()))
        const out = (await withCwdCapture(p.dir, () => addCommand(defaultArgs({ help: true }), undefined as never, p.registries))).join('\n')
        const [addable, waiting] = out.split('Need another feature first')
        expect(addable).toContain(`${NS}:add:db`)
        expect(addable).not.toContain(`${NS}:add:sso`)
        expect(waiting).toMatch(new RegExp(`${NS}:add:sso.*needs ${NS}:add:db, ${NS}:add:auth`))
    })

    it('counts a feature that provides the required one as installed', async () => {
        const blob = feature('add:blob', { label: 'Blob database', provides: ['add:db'] })
        const p = await project(fixtures({}, [...chain(), blob]))
        await withCwd(p.dir, () => add('add:blob')(p))

        await withCwd(p.dir, () => add('add:auth')(p))
        expect((await p.manifest()).features.map((f) => f.id)).toContain(`${NS}:add:auth`)

        const out = await withCwdCapture(p.dir, () => removeCommand(defaultArgs({ projectName: 'add:blob', dryRun: true }), undefined as never, p.registries))
        expect(out.join('\n')).toMatch(/Auth needs Database .*sessions live there.*battlestack remove addtest:add:auth/)
    })

    it('warns on remove about the installed features that need the removed one', async () => {
        const p = await project(fixtures({}, chain()))
        for (const id of ['add:db', 'add:auth']) await withCwd(p.dir, () => add(id)(p))
        const out = await withCwdCapture(p.dir, () => removeCommand(defaultArgs({ projectName: 'add:db', dryRun: true }), undefined as never, p.registries))
        expect(out.join('\n')).toMatch(/Auth needs Database .*sessions live there.*battlestack remove addtest:add:auth/)
    })
})

describe('battlestack remove of a feature that shares a file', () => {
    const SHELL = 'line 1\nline 2\nline 3\nshell\nline 5\n'
    const OVERLAY = 'line 1\nline 2\nline 3\noverlay\nline 5\n'
    const EDITED = 'edited\nline 2\nline 3\noverlay\nline 5\n'

    /** Writes its own version of `shared.txt` on scaffold and on every update, like a template-dir feature. */
    function writer(id: string, content: string, extra: Partial<Feature> = {}): Feature {
        const write = (ctx: RunContext) => writeRecorded(ctx, id, 'shared.txt', content)
        return feature(id, {
            async execute(ctx) {
                await write(ctx)
                await writeRecorded(ctx, id, `${id.replace(/:/g, '-')}.txt`, `${id}\n`)
            },
            async update(ctx) {
                await write(ctx)
                await writeRecorded(ctx, id, `${id.replace(/:/g, '-')}.txt`, `${id}\n`)
                return { written: [], skipped: [], notes: [] }
            },
            ...extra,
        })
    }

    async function shellThenOverlay(shell: Partial<Feature> = {}): Promise<Project> {
        const p = await project(fixtures({}, [writer('add:shell', SHELL, shell), writer('add:overlay', OVERLAY)]))
        await withCwd(p.dir, () => add('add:shell')(p))
        await withCwd(p.dir, () => add('add:overlay')(p))
        expect(await readFile(path.join(p.dir, 'shared.txt'), 'utf8')).toBe(OVERLAY)
        return p
    }

    const removeOverlay = (p: Project) =>
        withCwd(p.dir, () => removeCommand(defaultArgs({ projectName: 'add:overlay', skipInstall: true }), undefined as never, p.registries))

    afterEach(() => {
        process.exitCode = undefined
    })

    it('writes the other feature\'s version back and deletes only the unshared files', async () => {
        const p = await shellThenOverlay()

        await removeOverlay(p)

        expect(await readFile(path.join(p.dir, 'shared.txt'), 'utf8')).toBe(SHELL)
        expect(await fileExists(p.dir, 'add-overlay.txt')).toBe(false)
        expect(await fileExists(p.dir, 'add-shell.txt')).toBe(true)
        const m = await p.manifest()
        expect(m.features.map((f) => f.id)).not.toContain(`${NS}:add:overlay`)
        const shell = m.features.find((f) => f.id === `${NS}:add:shell`)!
        expect(shell.files['shared.txt']).toBe(createHash('sha256').update(SHELL).digest('hex'))
        expect(process.exitCode).toBeUndefined()
    })

    it('keeps an edited shared file and stages the other feature\'s version when no merge base is known', async () => {
        const p = await shellThenOverlay()
        await writeFile(path.join(p.dir, 'shared.txt'), EDITED)

        await removeOverlay(p)

        expect(await readFile(path.join(p.dir, 'shared.txt'), 'utf8')).toBe(EDITED)
        expect(await readFile(path.join(p.dir, '.battlestack', 'pull', 'shared.txt.new'), 'utf8')).toBe(SHELL)
        expect(await readFile(path.join(p.dir, '.battlestack', 'pull', 'REPORT.md'), 'utf8')).toContain('shared.txt')
        expect(process.exitCode).toBe(2)
    })

    it('merges an edited shared file against the version git holds', async () => {
        const p = await shellThenOverlay()
        const git = (...a: string[]) => execFileSync('git', a, { cwd: p.dir, stdio: 'ignore' })
        git('init', '-q')
        git('add', '-A')
        git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'scaffold')
        await writeFile(path.join(p.dir, 'shared.txt'), EDITED)

        await removeOverlay(p)

        expect(await readFile(path.join(p.dir, 'shared.txt'), 'utf8')).toBe('edited\nline 2\nline 3\nshell\nline 5\n')
        expect(process.exitCode).toBeUndefined()
    })

    it('leaves the file and says so when the other feature cannot write its version', async () => {
        const p = await shellThenOverlay({ update: undefined })

        const lines = await withCwdCapture(p.dir, () =>
            removeCommand(defaultArgs({ projectName: 'add:overlay', skipInstall: true }), undefined as never, p.registries))

        expect(await readFile(path.join(p.dir, 'shared.txt'), 'utf8')).toBe(OVERLAY)
        expect(lines.join('\n')).toContain('no loaded feature can write its own version')
    })

    it('lists the shared files on a dry run and writes nothing', async () => {
        const p = await shellThenOverlay()
        const before = await p.manifest()

        const lines = await withCwdCapture(p.dir, () =>
            removeCommand(defaultArgs({ projectName: 'add:overlay', dryRun: true }), undefined as never, p.registries))

        expect(lines.join('\n')).toContain(`would hand 1 shared file(s) back to ${NS}:add:shell`)
        expect(await readFile(path.join(p.dir, 'shared.txt'), 'utf8')).toBe(OVERLAY)
        expect((await p.manifest()).features).toEqual(before.features)
    })
})
