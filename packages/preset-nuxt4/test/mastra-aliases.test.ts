import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mastraFeature } from '../src/features/mastra.js'
import { resolveMastraAliases } from '../src/utils/mastra-aliases.js'
import { mockRunContext } from './test-utils.js'

const V5 = '@ai-sdk/provider-utils-v5'
const ZOD_V3 = 'zod-from-json-schema-v3'
const V5_SPEC = `${V5}@npm:@ai-sdk/provider-utils@^3`
const ZOD_V3_SPEC = `${ZOD_V3}@npm:zod-from-json-schema@^0.0.5`
const ALWAYS = [
    '@ai-sdk/provider-utils-v6@npm:@ai-sdk/provider-utils@^4',
    '@ai-sdk/provider-utils-v7@npm:@ai-sdk/provider-utils@^5',
    '@ai-sdk/provider-v7@npm:@ai-sdk/provider@^4',
]

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'bs-mastra-aliases-'))
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

async function writePackage(dir: string, pkg: Record<string, unknown>): Promise<void> {
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'package.json'), JSON.stringify(pkg))
}

async function writeProject(dependencies: Record<string, string>): Promise<void> {
    await writePackage(projectDir, { name: 'fixture', dependencies })
}

/** Hoisted layout, as npm and bun install it. */
async function installHoisted(
    coreDeps: Record<string, string>,
    schemaCompatDeps: Record<string, string>,
): Promise<void> {
    const scope = path.join(projectDir, 'node_modules', '@mastra')
    await writePackage(path.join(scope, 'core'), { name: '@mastra/core', version: '1.0.0', dependencies: coreDeps })
    await writePackage(path.join(scope, 'schema-compat'), { name: '@mastra/schema-compat', version: '1.0.0', dependencies: schemaCompatDeps })
}

/** pnpm's layout: the project links into a store where a package's deps sit beside it, not above the project. */
async function installPnpm(
    coreDeps: Record<string, string>,
    schemaCompatDeps: Record<string, string>,
): Promise<void> {
    const store = path.join(projectDir, 'node_modules', '.pnpm', '@mastra+core@1.0.0', 'node_modules', '@mastra')
    await writePackage(path.join(store, 'core'), { name: '@mastra/core', version: '1.0.0', dependencies: coreDeps })
    await writePackage(path.join(store, 'schema-compat'), { name: '@mastra/schema-compat', version: '1.0.0', dependencies: schemaCompatDeps })
    const scope = path.join(projectDir, 'node_modules', '@mastra')
    await mkdir(scope, { recursive: true })
    // 'junction' so the fixture also builds on Windows without symlink privileges.
    await symlink(path.join(store, 'core'), path.join(scope, 'core'), 'junction')
}

describe('resolveMastraAliases', () => {
    it('declares neither legacy alias for a project that has no Mastra yet', async () => {
        await writeProject({})
        const { prod, retired } = resolveMastraAliases(projectDir)
        expect(prod).toEqual(ALWAYS)
        expect(retired).toEqual([V5_SPEC, ZOD_V3_SPEC])
    })

    it('keeps an alias the installed @mastra/core still depends on', async () => {
        await writeProject({ '@mastra/core': '^1.60.0', [V5]: 'npm:@ai-sdk/provider-utils@^3' })
        await installHoisted({ [V5]: 'npm:@ai-sdk/provider-utils@3.0.20' }, {})
        const { prod, retired } = resolveMastraAliases(projectDir)
        expect(prod).toContain(V5_SPEC)
        expect(retired).toEqual([ZOD_V3_SPEC])
    })

    it('retires an alias once the installed @mastra/core no longer depends on it', async () => {
        await writeProject({ '@mastra/core': '^1.86.0', [V5]: 'npm:@ai-sdk/provider-utils@^3' })
        await installHoisted({ '@ai-sdk/provider-utils-v6': 'npm:@ai-sdk/provider-utils@4.0.66' }, {})
        const { prod, retired } = resolveMastraAliases(projectDir)
        expect(prod).not.toContain(V5_SPEC)
        expect(retired).toContain(V5_SPEC)
    })

    it('reads @mastra/schema-compat from beside @mastra/core in a pnpm store', async () => {
        await writeProject({ '@mastra/core': '^1.50.0', [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' })
        await installPnpm({}, { [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' })
        expect(resolveMastraAliases(projectDir).prod).toContain(ZOD_V3_SPEC)
    })

    it('retires the zod alias when the schema-compat beside @mastra/core dropped it', async () => {
        await writeProject({ '@mastra/core': '^1.86.0', [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' })
        await installPnpm({}, { 'zod-from-json-schema': '0.5.2' })
        const { prod, retired } = resolveMastraAliases(projectDir)
        expect(prod).not.toContain(ZOD_V3_SPEC)
        expect(retired).toContain(ZOD_V3_SPEC)
    })

    it('retires the zod alias when the installed @mastra/core has no schema-compat beside it', async () => {
        await writeProject({ '@mastra/core': '^1.90.0', [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' })
        await writePackage(path.join(projectDir, 'node_modules', '@mastra', 'core'), { name: '@mastra/core', version: '1.0.0', dependencies: {} })
        const { prod, retired } = resolveMastraAliases(projectDir)
        expect(prod).not.toContain(ZOD_V3_SPEC)
        expect(retired).toContain(ZOD_V3_SPEC)
    })

    it('ignores an alias that is only a devDependency of the installed package', async () => {
        await writeProject({ '@mastra/core': '^1.86.0' })
        const scope = path.join(projectDir, 'node_modules', '@mastra')
        await writePackage(path.join(scope, 'core'), { name: '@mastra/core', version: '1.0.0', dependencies: {} })
        await writePackage(path.join(scope, 'schema-compat'), {
            name: '@mastra/schema-compat',
            version: '1.0.0',
            dependencies: {},
            devDependencies: { [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' },
        })
        expect(resolveMastraAliases(projectDir).retired).toContain(ZOD_V3_SPEC)
    })

    it('keeps an alias it cannot check: listed in package.json, Mastra not installed', async () => {
        // A fresh clone before `install`: nothing says which Mastra this project runs.
        await writeProject({ '@mastra/core': '^1.60.0', [V5]: 'npm:@ai-sdk/provider-utils@^3' })
        const { prod, retired } = resolveMastraAliases(projectDir)
        expect(prod).toContain(V5_SPEC)
        expect(retired).not.toContain(V5_SPEC)
    })

    it('keeps an alias it cannot check that is listed as a devDependency', async () => {
        await writePackage(projectDir, { name: 'fixture', devDependencies: { [V5]: 'npm:@ai-sdk/provider-utils@^3' } })
        expect(resolveMastraAliases(projectDir).retired).not.toContain(V5_SPEC)
    })

    it('ignores a Mastra installed in a folder above the project', async () => {
        await installHoisted({ [V5]: 'npm:@ai-sdk/provider-utils@3.0.20' }, { [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' })
        const nested = path.join(projectDir, 'app')
        await writePackage(nested, { name: 'fixture', dependencies: {} })
        expect(resolveMastraAliases(nested).retired).toEqual([V5_SPEC, ZOD_V3_SPEC])
    })

    it('ignores a schema-compat above the project when core has none beside it', async () => {
        await writePackage(path.join(projectDir, 'node_modules', '@mastra', 'schema-compat'), {
            name: '@mastra/schema-compat',
            version: '1.0.0',
            dependencies: { [ZOD_V3]: 'npm:zod-from-json-schema@^0.0.5' },
        })
        const nested = path.join(projectDir, 'app')
        await writePackage(nested, { name: 'fixture', dependencies: {} })
        await writePackage(path.join(nested, 'node_modules', '@mastra', 'core'), { name: '@mastra/core', version: '1.0.0', dependencies: {} })
        expect(resolveMastraAliases(nested).retired).toContain(ZOD_V3_SPEC)
    })

    it('never throws on a project without a package.json', () => {
        expect(resolveMastraAliases(path.join(projectDir, 'missing')).prod).toEqual(ALWAYS)
    })
})

describe('nuxt4:mastra collectDeps', () => {
    it('declares only the aliases current Mastra imports on a fresh scaffold', async () => {
        await writeProject({})
        const deps = mastraFeature.collectDeps!(mockRunContext({ projectDir }))
        const names = (deps?.prod ?? []).map((spec) => spec.split('@npm:')[0])
        expect(names).toContain('@ai-sdk/provider-utils-v6')
        expect(names).not.toContain(V5)
        expect(names).not.toContain(ZOD_V3)
        expect(deps?.retired).toEqual([V5_SPEC, ZOD_V3_SPEC])
    })
})
