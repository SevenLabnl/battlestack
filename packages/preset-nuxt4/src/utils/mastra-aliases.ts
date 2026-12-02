import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

/**
 * Root aliases, forcing in npm-aliased deps Nitro's tracer cannot copy.
 * Which alias Mastra imports moves between minor versions; the Dockerfile
 * fails the build when the output imports one that is missing here.
 */
const CURRENT_ALIASES = [
    '@ai-sdk/provider-utils-v6@npm:@ai-sdk/provider-utils@^4',
    '@ai-sdk/provider-utils-v7@npm:@ai-sdk/provider-utils@^5',
    '@ai-sdk/provider-v7@npm:@ai-sdk/provider@^4',
]

/**
 * Aliases Mastra stopped importing. Their only targets carry known high-severity
 * advisories with no fixed release on that major, so they are declared only for a
 * project whose installed Mastra still depends on them.
 */
const LEGACY_ALIASES = [
    { name: '@ai-sdk/provider-utils-v5', version: 'npm:@ai-sdk/provider-utils@^3', dependent: '@mastra/core' },
    { name: 'zod-from-json-schema-v3', version: 'npm:zod-from-json-schema@^0.0.5', dependent: '@mastra/schema-compat' },
] as const

type Dependencies = Record<string, string>

function readDependencies(packageDir: string, withDev = false): Dependencies | null {
    try {
        const pkg = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as {
            dependencies?: Dependencies
            devDependencies?: Dependencies
        }
        return withDev ? { ...pkg.devDependencies, ...pkg.dependencies } : pkg.dependencies ?? {}
    } catch {
        return null
    }
}

/** Node's own lookup: the nearest `node_modules/<name>` at or above `fromDir`, and not above `stopDir`. */
function findInstalled(name: string, fromDir: string, stopDir?: string): string | null {
    let dir = fromDir
    for (;;) {
        const candidate = path.join(dir, 'node_modules', name)
        if (existsSync(path.join(candidate, 'package.json'))) return candidate
        const parent = path.dirname(dir)
        if (parent === dir || dir === stopDir) return null
        dir = parent
    }
}

/** Dependencies of each installed Mastra package that may import a legacy alias; null when Mastra is not installed. */
function installedDependents(projectDir: string): Record<string, Dependencies | null> {
    // A Mastra in a parent folder is not this project's, so the lookup stays inside it.
    const core = findInstalled('@mastra/core', projectDir, projectDir)
    if (!core) return { '@mastra/core': null, '@mastra/schema-compat': null }
    // pnpm keeps a package's own deps beside it in the store, so the lookup starts from the real path.
    const coreReal = realpathSync(core)
    const projectReal = realpathSync(projectDir)
    const insideProject = coreReal.startsWith(projectReal + path.sep)
    const schemaCompat = findInstalled('@mastra/schema-compat', coreReal, insideProject ? projectReal : undefined)
    return {
        '@mastra/core': readDependencies(core),
        // With core installed, a missing schema-compat means nothing is left to import the alias.
        '@mastra/schema-compat': schemaCompat ? readDependencies(schemaCompat) : {},
    }
}

/**
 * Splits the Mastra aliases into those to declare and those to retire for this project.
 * A legacy alias is kept while the installed Mastra depends on it, or while that cannot be
 * checked for a project that already lists it.
 */
export function resolveMastraAliases(projectDir: string): { prod: string[], retired: string[] } {
    const listed = readDependencies(projectDir, true) ?? {}
    const dependents = installedDependents(projectDir)
    const prod = [...CURRENT_ALIASES]
    const retired: string[] = []

    for (const alias of LEGACY_ALIASES) {
        const spec = `${alias.name}@${alias.version}`
        const dependencies = dependents[alias.dependent]
        const isNeeded = dependencies ? alias.name in dependencies : alias.name in listed
        if (isNeeded) prod.push(spec)
        else retired.push(spec)
    }
    return { prod, retired }
}
