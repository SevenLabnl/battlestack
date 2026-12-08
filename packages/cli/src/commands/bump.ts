import type { Ora } from 'ora'
import * as ui from '@battlestack/tui/ui.js'
import { dropRetiredFromProject } from '@battlestack/preset-nuxt4/utils/declared-deps.js'
import { addArgs, installArgs } from '@battlestack/core/utils/package-manager.js'
import { CLIError, ErrorCode } from '@battlestack/core/utils/errors.js'
import { findProjectRoot } from '@battlestack/core/project-root.js'
import { readManifest } from '@battlestack/core/manifest.js'
import { run } from '@battlestack/core/utils/run.js'
import { type BattlestackRegistries } from '@battlestack/core/registry.js'
import { type PackageManager } from '@battlestack/core/types/package-manager.js'
import { type ParsedArgs } from '@battlestack/core/types/cli.js'
import { type ReservedCommand } from '@battlestack/core/types/command.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { resolveProjectName } from '@battlestack/core/project-name.js'

/** Static metadata only. `run` is built per-dispatch in `project.ts`. */
export const bumpReservedMeta: Omit<ReservedCommand, 'run'> = {
    name: 'bump',
    usage: 'battlestack bump',
    label: 'bump npm deps to latest',
    group: 'Sync with upstream',
}

/** Bumps every feature-tracked npm dep to `@latest`. */
export async function bumpCommand(args: ParsedArgs, _loader: Ora, registries: BattlestackRegistries): Promise<void> {
    const projectRoot = await findProjectRoot(process.cwd())
    if (!projectRoot) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'Not inside a battlestack project (no .battlestack/manifest.json found).',
        )
    }

    const manifest = await readManifest(projectRoot, registries)
    if (!manifest) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `No manifest at ${projectRoot}/.battlestack/manifest.json`,
        )
    }

    const pm = manifest.packageManager as PackageManager
    const ctx = buildCtx(projectRoot, manifest, pm, args, registries)

    const prod = new Set<string>()
    const dev = new Set<string>()

    for (const record of manifest.features) {
        if (!registries.features.has(record.id)) continue
        const feature = registries.features.get(record.id)
        const deps = feature.collectDeps?.(ctx)
        for (const d of deps?.prod ?? []) prod.add(toUpgradeSpec(d))
        for (const d of deps?.dev ?? []) dev.add(toUpgradeSpec(d))
    }

    ui.section('Bump')
    if (prod.size === 0 && dev.size === 0) {
        ui.skip('No deps tracked by features, nothing to upgrade')
        return
    }

    ui.info(`Upgrading ${prod.size} prod + ${dev.size} dev deps via ${pm}`)
    ui.blank()

    if (args.dryRun) {
        if (prod.size) ui.warn(`would: ${pm} ${addArgs(pm, [...prod], false).join(' ')}`)
        if (dev.size) ui.warn(`would: ${pm} ${addArgs(pm, [...dev], true).join(' ')}`)
        return
    }

    if (prod.size) {
        await run(pm, addArgs(pm, [...prod], false), {
            cwd: projectRoot,
            inherit: true,
        })
    }
    if (dev.size) {
        await run(pm, addArgs(pm, [...dev], true), {
            cwd: projectRoot,
            inherit: true,
        })
    }

    // Collected again: whether a dependency is retired can turn on the version just installed.
    const dropped = await dropRetiredFromProject(ctx)
    if (dropped.length > 0) {
        ui.dim(`  Removed ${dropped.join(', ')}: no enabled feature needs ${dropped.length === 1 ? 'it' : 'them'} any more.`)
        if (!args.skipInstall) await run(pm, installArgs(pm), { cwd: projectRoot, inherit: true })
    }

    ui.blank()
    ui.ok('Upgrade complete')
    ui.blank()
}

function buildCtx(
    projectRoot: string,
    manifest: { framework: string, template: string, projectName?: string, features: Array<{ id: string }> },
    pm: PackageManager,
    args: ParsedArgs,
    registries: BattlestackRegistries,
): RunContext {
    return {
        projectName: resolveProjectName(projectRoot, manifest),
        projectDir: projectRoot,
        framework: registries.frameworks.get(manifest.framework),
        template: registries.templates.get(manifest.template),
        enabledFeatures: new Set(manifest.features.map((f) => f.id)),
        state: { packageManager: pm, skipInstall: args.skipInstall },
        debug: args.debug,
        dryRun: args.dryRun,
        registries,
    }
}

/** A `collectDeps` spec as an `<pm> add` argument. Bare names get `@latest`. */
function toUpgradeSpec(spec: string): string {
    const lastAt = spec.lastIndexOf('@')
    if (lastAt > 0) return spec
    return `${spec}@latest`
}
