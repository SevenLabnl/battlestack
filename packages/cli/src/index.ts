#!/usr/bin/env node
import path from 'node:path'
import os from 'node:os'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Ora } from 'ora'
import { CLIError, ErrorCode, wrapError } from '@battlestack/core/utils/errors.js'
import { discoverPlugins, loadPlugins, type LoadResult } from '@battlestack/core/loader.js'
import { findProjectRoot } from '@battlestack/core/project-root.js'
import { notifyIfOutdated } from '@battlestack/core/utils/update-check.js'
import { setHostServices } from '@battlestack/core/host-services.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { type ParsedArgs } from '@battlestack/core/types/cli.js'
import { type BattlestackRegistries } from '@battlestack/core/registry.js'
import * as ui from '@battlestack/tui/ui.js'
import { installUiPort } from '@battlestack/tui/install-ui-port.js'
import { parseArgs, stripCommandToken } from './cli/args.js'
import { dispatchPluginCommand } from './cli/plugin-commands.js'
import { printCommandHelp, printHelp } from './cli/help.js'
import { bootstrapProject } from './commands/install.js'
import { doctorCommand } from './commands/doctor.js'
import { gatewayUp, registerProject } from './commands/gateway.js'
import { projectCommand, RESERVED_COMMANDS } from './commands/project.js'
import { selfUpdateCommand } from './commands/self-update.js'
import {
    pluginAdd,
    pluginList,
    pluginOutdated,
    pluginRemove,
    pluginUpdate,
    storePluginLoadError,
} from './plugin-store.js'
import {
    applyPendingPluginUpdates,
    notifyOutdatedPlugins,
    recordRejectedVersion,
    resetPluginUpdateCheck,
    setAutoUpdatePolicy,
} from './plugin-auto-update.js'

const BATTLESTACK_HOME = process.env.BATTLESTACK_HOME ?? path.join(os.homedir(), '.battlestack')

/** Presets shipped with the CLI itself, resolved from our own deps. */
const BUNDLED = ['@battlestack/preset-nuxt4']

const VERSION = readVersion()

function readVersion(): string {
    try {
        const here = path.dirname(fileURLToPath(import.meta.url))
        const pkgPath = path.resolve(here, '..', 'package.json')
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }
        return pkg.version ?? '0.0.0'
    } catch {
        return '0.0.0'
    }
}

async function boot(): Promise<LoadResult> {
    const sources = await discoverPlugins({
        bundled: BUNDLED,
        bundledBasedir: path.dirname(fileURLToPath(import.meta.url)),
        battlestackHome: BATTLESTACK_HOME,
        projectDir: process.cwd(),
    })
    return loadPlugins(sources)
}

/** Boots, runs one report, then surfaces load issues once. */
async function show(print: (result: LoadResult) => void): Promise<void> {
    const result = await boot()
    print(result)
    printLoadIssues(result)
}

/**
 * Every way a boot can go wrong, in one place: template-extension warnings, then plugins
 * that did not load at all. The second list used to print from `printPlugins` only, so a
 * broken plugin was invisible on every other command, and since its commands are then
 * absent from the registry, running one falls through to "unknown command", which outside
 * a project means the scaffold wizard treats it as a new project's name.
 */
function printLoadIssues(result: LoadResult): void {
    for (const w of result.warnings) console.log(`  ! ${w}`)
    for (const s of result.skipped) {
        console.log(`  ! plugin ${s.specifier} (via ${s.via}) failed to load; its commands, features and templates are unavailable: ${s.error}`)
    }
}

function printPlugins(result: LoadResult): void {
    console.log('Loaded plugins:')
    for (const p of result.plugins) console.log(`  ${p.name}  (via ${p.via})`)
}

function printTemplates(result: LoadResult): void {
    console.log('Templates (resolved feature lists):')
    for (const t of result.registries.templates.all()) {
        console.log(`  ${t.fqid}  (${t.label})`)
        for (const fid of t.requiredFeatures) console.log(`      - ${fid} (required)`)
        for (const fid of t.optionalFeatures) console.log(`      - ${fid} (optional)`)
    }
}

function printFeatures(result: LoadResult): void {
    console.log('Available features (fully-qualified id / bare id):')
    for (const f of result.registries.features.all()) {
        console.log(`  ${f.fqid.padEnd(26)} ${f.label.padEnd(30)} (bare: ${f.id})`)
    }
    console.log('\nDeploy targets:')
    for (const t of result.registries.deployTargets.all()) {
        console.log(`  ${t.fqid.padEnd(26)} ${t.label.padEnd(30)} [${t.origin.plugin}]`)
    }
}

/** What `skills add` would receive for a project with every feature enabled. */
function printSkills(result: LoadResult): void {
    const ctx: RunContext = {
        projectName: '',
        projectDir: process.cwd(),
        framework: { id: '', label: '', supportedFeatures: [] },
        template: { id: '', label: '', framework: '', requiredFeatures: [], optionalFeatures: [] },
        enabledFeatures: new Set(result.registries.features.all().map((f) => f.fqid)),
        state: {},
        debug: false,
        dryRun: true,
        registries: result.registries,
    }
    const sources = new Set<string>()
    for (const f of result.registries.features.all()) {
        for (const s of f.collectSkills?.(ctx) ?? []) sources.add(s)
    }
    console.log('Skill sources (all features enabled):')
    for (const s of sources) console.log(`  ${s}`)
}

const INTROSPECTION = new Map<string, (result: LoadResult) => void>([
    ['plugins', printPlugins],
    ['templates', printTemplates],
    ['features', printFeatures],
    ['skills', printSkills],
])

function toCliError(error: unknown): CLIError {
    return error instanceof CLIError ? error : wrapError(error, ErrorCode.SCAFFOLD_FAILED)
}

async function main(): Promise<void> {
    installUiPort()
    setHostServices({ bootstrapProject, gatewayUp, registerProject })

    const rawArgv = process.argv.slice(2)
    const args = parseArgs(rawArgv)

    if (args.version) {
        console.log(VERSION)
        return
    }

    if (await runProjectAgnosticCommand(args)) return

    await runBootedCommand(args, rawArgv)
}

/** Commands that run before plugin auto-updates and never look for a project. Returns true when handled. */
async function runProjectAgnosticCommand(args: ParsedArgs): Promise<boolean> {
    // Runs inside a project or not: it upgrades the globally-installed CLI, not deps.
    if (args.projectName === 'self-update' || args.projectName === 'update') {
        await runSelfUpdate(args)
        return true
    }

    // Plugin-store management, project-agnostic.
    if (args.projectName === 'plugin') {
        await runPluginStore(args)
        return true
    }

    // Introspection builtins: always available, no project needed.
    const report = args.projectName ? INTROSPECTION.get(args.projectName) : undefined
    if (report) {
        await show(report)
        return true
    }

    // Bare `battlestack help` mirrors `--help` outside a project.
    if (args.projectName === 'help') {
        const result = await boot()
        printLoadIssues(result)
        const projectRoot = await findProjectRoot(process.cwd())
        ui.banner(VERSION)
        await printHelp(projectRoot ? 'project' : 'scaffold', result.registries, projectRoot ?? undefined)
        return true
    }

    return false
}

async function runSelfUpdate(args: ParsedArgs): Promise<void> {
    if (args.help) {
        printCommandHelp('self-update')
        return
    }
    try {
        await selfUpdateCommand({
            packageManager: args.packageManager,
            tag: args.template,
            force: args.force,
        })
        await resetPluginUpdateCheck(BATTLESTACK_HOME)
    } catch (error) {
        const cliError = toCliError(error)
        ui.printError(
            cliError.getUserMessage(),
            cliError.getRecoveryHint(),
            args.debug ? String(cliError.stack ?? cliError) : undefined,
        )
        process.exitCode = 1
    }
}

async function runPluginStore(args: ParsedArgs): Promise<void> {
    try {
        await runPluginSubcommand(args)
    } catch (error) {
        ui.printError((error as Error).message ?? String(error), undefined, args.debug ? String((error as Error).stack) : undefined)
        process.exitCode = 1
    }
}

async function runPluginSubcommand(args: ParsedArgs): Promise<void> {
    const [sub, spec, ...rest] = args.positionals.slice(1)
    if (sub === 'add' && spec) await pluginAdd(BATTLESTACK_HOME, spec)
    else if (sub === 'remove' && spec) await pluginRemove(BATTLESTACK_HOME, spec)
    else if (sub === 'list') await pluginList(BATTLESTACK_HOME)
    else if (sub === 'update') await runPluginUpdate(spec ? [spec, ...rest] : [], args.force)
    else if (sub === 'outdated') {
        if (await pluginOutdated(BATTLESTACK_HOME) > 0) process.exitCode = 1
    } else if (sub === 'auto-update' && spec) await setAutoUpdatePolicy(BATTLESTACK_HOME, spec)
    else printPluginUsage()
}

async function runPluginUpdate(names: string[], force: boolean | undefined): Promise<void> {
    const ok = await pluginUpdate(BATTLESTACK_HOME, names, {
        force,
        verify: async (name) => storePluginLoadError(await discoverPlugins({
            bundled: BUNDLED,
            bundledBasedir: path.dirname(fileURLToPath(import.meta.url)),
            battlestackHome: BATTLESTACK_HOME,
            env: {},
        }), name),
        onRejected: (name, version) => recordRejectedVersion(BATTLESTACK_HOME, name, version),
    })
    if (!ok) process.exitCode = 1
}

function printPluginUsage(): void {
    console.error('usage: battlestack plugin <add|remove> <package>')
    console.error('       battlestack plugin update [package...] [--force]')
    console.error('       battlestack plugin list | outdated')
    console.error('       battlestack plugin auto-update <off|notify|apply>')
}

/** Applies pending plugin updates, boots, then dispatches with top-level error reporting. */
async function runBootedCommand(args: ParsedArgs, rawArgv: string[]): Promise<void> {
    await applyPendingPluginUpdates(BATTLESTACK_HOME)
    const result = await boot()
    printLoadIssues(result)
    const registries = result.registries

    const loader = ui.spinner()

    try {
        await dispatchCommand(args, rawArgv, loader, registries)
    } catch (error) {
        const cliError = toCliError(error)
        if (loader.isSpinning) loader.stop()
        ui.printError(
            cliError.getUserMessage(),
            cliError.getRecoveryHint(),
            args.debug ? formatDebug(cliError) : undefined,
        )
        process.exitCode = 1
    }
}

async function dispatchCommand(args: ParsedArgs, rawArgv: string[], loader: Ora, registries: BattlestackRegistries): Promise<void> {
    // Intercepted before mode detection, and routed via the plugin registry.
    if (args.projectName === 'init' && !args.help) {
        await runInit(rawArgv, loader, registries)
        return
    }

    // `--scaffold` forces create mode, else detect via .battlestack/manifest.json.
    const projectRoot = args.scaffold ? null : await findProjectRoot(process.cwd())

    // Outside a project, `doctor` self-diagnoses the CLI install and host environment.
    if (args.projectName === 'doctor' && !projectRoot && !args.help) {
        await doctorCommand(args, loader, registries)
        return
    }

    if (args.help) {
        if (printCommandHelp(args.projectName)) return
        ui.banner(VERSION)
        await printHelp(projectRoot ? 'project' : 'scaffold', registries, projectRoot ?? undefined)
        return
    }

    if (projectRoot) {
        await projectCommand(args, loader, projectRoot, registries, rawArgv)
    } else {
        await runOutsideProject(args, rawArgv, loader, registries)
    }

    // Best-effort, cached daily.
    await notifyIfOutdated(VERSION)
    await notifyOutdatedPlugins(BATTLESTACK_HOME)
}

async function runInit(rawArgv: string[], loader: Ora, registries: BattlestackRegistries): Promise<void> {
    const dispatched = await dispatchPluginCommand('init', stripCommandToken(rawArgv), loader, registries)
    if (!dispatched) {
        ui.printError('No "init" command available. Is @battlestack/preset-nuxt4 installed?')
        process.exitCode = 1
    }
}

async function runOutsideProject(args: ParsedArgs, rawArgv: string[], loader: Ora, registries: BattlestackRegistries): Promise<void> {
    ui.banner(VERSION)
    // A recognized plugin command beats treating the positional as a project name.
    const asCommand = args.projectName
        ? await dispatchPluginCommand(args.projectName, stripCommandToken(rawArgv), loader, registries)
        : false
    if (asCommand) return
    if (args.projectName && RESERVED_COMMANDS.some((c) => c.name === args.projectName)) {
        const migrate = registries.commands.all().some((c) => c.id === 'migrate')
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            `\`${args.projectName}\` runs inside a battlestack project, and there is none here or in a parent directory.`
            + (migrate ? ' A project made with another tool can be converted first: battlestack migrate' : ''),
        )
    }
    // Implicit `create`: the positional is the project name, so nothing is stripped.
    const dispatched = await dispatchPluginCommand('create', rawArgv, loader, registries)
    if (!dispatched) {
        throw new CLIError(
            ErrorCode.SCAFFOLD_FAILED,
            'No "create" command available. Is @battlestack/preset-nuxt4 installed?',
        )
    }
}

function formatDebug(err: CLIError): string {
    const parts: string[] = [String(err.stack ?? err)]
    if (err.cause) {
        const causeStack = (err.cause as Error)?.stack
        parts.push(causeStack ?? JSON.stringify(err.cause))
    }
    return parts.join('\n')
}

await main()
