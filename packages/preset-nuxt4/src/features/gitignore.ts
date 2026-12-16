import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { exists, updateLedger, writeFileEnsured, STAGE, type Feature, type RunContext } from '@battlestack/core'
import { ui } from '@battlestack/tui'
import { patchNuxtConfig } from '../utils/nuxt-config.js'

const REQUIRED_PATTERNS = [
    'node_modules',
    '.nuxt',
    '.output',
    '.data',
    '.nitro',
    '.cache',
    'dist',
    '.DS_Store',
    '.idea',
    '.vscode',
    '.env',
    '.env.*',
    '!.env.example',
    'auto-imports.d.ts',
    'components.d.ts',
    '.battlestack/local.json',
    '.battlestack/lock',
    // `battlestack pull` stages merge artifacts here. They may hold secrets.
    '.battlestack/pull/',
    '.mastra',
    // Fetched third-party skill content, recorded by the tracked `skills-lock.json`.
    '.agents/',
    // Claude Code's per-person settings; the shared ones are `.claude/settings.json`.
    '.claude/settings.local.json',
    // Git worktrees Claude Code agents create; each is a full checkout.
    '.claude/worktrees/',
    // Legacy in-tree pull artifacts. Never a bare `*.battlestack`.
    '*.battlestack.bak',
    '*.battlestack.new',
    '*.battlestack.patch',
]

// Patterns only earlier CLI versions wrote, so removing them cannot take a line the project added.
const OBSOLETE_PATTERNS = [
    '*.battlestack',
    '*.wolf',
    '*.wolf.bak',
    '*.wolf.new',
    '*.wolf.patch',
]

/** Drops obsolete patterns and appends missing required ones, leaving every other line as it is. */
async function applyPatterns(ctx: RunContext): Promise<void> {
    const target = path.join(ctx.projectDir, '.gitignore')
    const current = (await exists(target)) ? await readFile(target, 'utf8') : ''
    const eol = current.includes('\r\n') ? '\r\n' : '\n'
    const lines = current === '' ? [] : current.replace(/\r?\n$/, '').split(/\r?\n/)
    const removed = lines.filter((l) => OBSOLETE_PATTERNS.includes(l.trim()))
    const kept = lines.filter((l) => !OBSOLETE_PATTERNS.includes(l.trim()))
    const present = new Set(kept.map((l) => l.trim()))
    const next = [...kept, ...REQUIRED_PATTERNS.filter((p) => !present.has(p))].join(eol) + eol
    if (next === current) return
    await writeFileEnsured(target, next)
    updateLedger(ctx).changes.push(...removed.map((l) => `\`.gitignore\`: removed \`${l.trim()}\``))
}

// Legacy in-tree merge artifacts, hidden from Nitro's scanner.
const NUXT_IGNORE_PATTERNS = [
    '**/*.battlestack.bak',
    '**/*.battlestack.new',
    '**/*.battlestack.patch',
    '**/*.battlestack',
    '**/*.wolf.bak',
    '**/*.wolf.new',
    '**/*.wolf.patch',
    '**/*.wolf',
    // Claude Code agent worktrees: full checkouts the dev watcher would otherwise watch.
    '.claude/worktrees/**',
]

// `eslint .` walks the project root, including the `.agents/` trees `skills add` fetches and the
// `.claude/` config tree. Neither is app source.
const ESLINT_IGNORE_PATTERNS = ['.agents/**', '.claude/**']

// Marks our block so the insert happens exactly once. The config file stays the user's.
const ESLINT_IGNORE_MARKER = 'battlestack:fetched-skills'

const ESLINT_CONFIG_FILE = 'eslint.config.mjs'

/** Text-inserts an `ignores` entry for non-source trees into the flat ESLint config. */
async function applyEslintIgnore(projectDir: string): Promise<void> {
    const target = path.join(projectDir, ESLINT_CONFIG_FILE)
    // An adopted project may never have added `@nuxt/eslint`.
    if (!(await exists(target))) return

    const current = await readFile(target, 'utf8')
    // A project scaffolded before a pattern was added carries the block without it, so top up
    // the existing block rather than returning and leaving the new tree linted.
    if (current.includes(ESLINT_IGNORE_MARKER)) {
        await topUpEslintIgnore(target, current)
        return
    }

    // `withNuxt(` is `@nuxt/eslint`'s documented entry point.
    const anchor = current.indexOf('withNuxt(')
    if (anchor === -1) {
        ui.warn(
            `${ESLINT_CONFIG_FILE}: no \`withNuxt(\` call found; skipping the `
            + `\`${ESLINT_IGNORE_PATTERNS.join(', ')}\` ignore. Fetched AI-agent skill `
            + 'content under `.agents/` is third-party code and `.claude/` is agent config, not '
            + 'app source; add them to this config\'s `ignores` by hand or `eslint .` will lint '
            + 'them as if they were yours.',
        )
        return
    }

    const insertAt = anchor + 'withNuxt('.length
    const patterns = ESLINT_IGNORE_PATTERNS.map((p) => `'${p}'`).join(', ')
    const block = [
        '',
        `    // ${ESLINT_IGNORE_MARKER} (managed by @battlestack/preset-nuxt)`,
        '    // Third-party skill trees fetched by `skills add`; not this project\'s',
        '    // code, so linting them reports someone else\'s style as ours.',
        `    { ignores: [${patterns}] },`,
    ].join('\n')

    await writeFileEnsured(target, current.slice(0, insertAt) + block + current.slice(insertAt))
}

/**
 * Adds patterns missing from an existing marked block, editing only the `ignores: [...]` array
 * that follows the marker so anything the user added around it is untouched.
 */
async function topUpEslintIgnore(target: string, current: string): Promise<void> {
    const markerAt = current.indexOf(ESLINT_IGNORE_MARKER)
    const arrayStart = current.indexOf('ignores: [', markerAt)
    if (arrayStart === -1) return
    const open = arrayStart + 'ignores: ['.length
    const close = current.indexOf(']', open)
    if (close === -1) return

    const listed = current.slice(open, close)
    const absent = ESLINT_IGNORE_PATTERNS.filter((pattern) => !listed.includes(`'${pattern}'`))
    if (absent.length === 0) return

    const added = absent.map((pattern) => `'${pattern}'`).join(', ')
    // Append after the last entry rather than before the `]`: an array the user or
    // `eslint --fix` reflowed onto several lines carries a trailing comma, and splicing a
    // second one in front of it (`'.agents/**',\n, '.claude/**'`) is a syntax error, which
    // would cost the project its whole config rather than just the ignore.
    const trimmed = listed.trimEnd()
    const separator = trimmed.length === 0 ? '' : trimmed.endsWith(',') ? ' ' : ', '
    const insertAt = open + trimmed.length
    const next = current.slice(0, insertAt) + separator + added + current.slice(insertAt)
    await writeFileEnsured(target, next)
}

// A second, distinct marker from the ignore block's.
const ESLINT_STYLE_MARKER = 'battlestack:formatting'

/** Pins `vue/html-self-closing`. */
async function applyEslintStyle(projectDir: string): Promise<void> {
    const target = path.join(projectDir, ESLINT_CONFIG_FILE)
    if (!(await exists(target))) return

    const current = await readFile(target, 'utf8')
    if (current.includes(ESLINT_STYLE_MARKER)) return

    const anchor = current.indexOf('withNuxt(')
    if (anchor === -1) {
        ui.warn(
            `${ESLINT_CONFIG_FILE}: no \`withNuxt(\` call found; skipping the `
            + 'formatting rules. `<img />` may be reformatted against your '
            + 'preference; add `vue/html-self-closing` to this config by hand.',
        )
        return
    }

    const insertAt = anchor + 'withNuxt('.length
    const block = [
        '',
        `    // ${ESLINT_STYLE_MARKER} (managed by @battlestack/preset-nuxt)`,
        '    // ESLint owns formatting (no Prettier). Self-closing tags are allowed',
        '    // on purpose: `<img />` reads as a thing, not as an unclosed tag.',
        '    {',
        '        rules: {',
        "            'vue/html-self-closing': ['error', {",
        "                html: { void: 'always', normal: 'always', component: 'always' },",
        '            }],',
        '        },',
        '    },',
    ].join('\n')

    await writeFileEnsured(target, current.slice(0, insertAt) + block + current.slice(insertAt))
}

/** Stylistic rules replacing `.prettierrc.json`, compatible with it and `.editorconfig`. */
async function applyStylisticConfig(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => {
        c.mutate((cfg) => {
            if (!cfg.eslint) cfg.eslint = {}
            const eslint = cfg.eslint as Record<string, unknown>
            if (!eslint.config) eslint.config = {}
            const config = eslint.config as Record<string, unknown>
            config.stylistic = {
                indent: 4,
                quotes: 'single',
                semi: false,
                commaDangle: 'always-multiline',
                arrowParens: true,
                braceStyle: '1tbs',
            }
        })
    })
}

async function applyNuxtIgnore(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => {
        c.mutate((cfg) => {
            const existing = Array.isArray(cfg.ignore) ? (cfg.ignore as string[]) : []
            const merged = new Set<string>(existing)
            for (const p of NUXT_IGNORE_PATTERNS) merged.add(p)
            cfg.ignore = [...merged]

            // Set directly on Nitro. Assigned then re-read, not via `??=`.
            if (!cfg.nitro) cfg.nitro = {}
            const nitro = cfg.nitro as Record<string, unknown>
            const nitroIgnore = Array.isArray(nitro.ignore) ? (nitro.ignore as string[]) : []
            const nitroMerged = new Set<string>(nitroIgnore)
            for (const p of NUXT_IGNORE_PATTERNS) nitroMerged.add(p)
            nitro.ignore = [...nitroMerged]
        })
    })
}

/** Ignore patterns for git, Nuxt's and Nitro's auto-import scanners, and the ESLint config. */
export const gitignoreFeature: Feature = {
    id: 'nuxt4:gitignore',
    version: '1.5.5',
    label: 'Enforce ignore patterns (git, Nuxt, ESLint)',
    frameworks: ['nuxt4'],
    stage: STAGE.GITIGNORE,

    async execute(ctx) {
        await applyPatterns(ctx)
        await applyNuxtIgnore(ctx.projectDir)
        await applyEslintIgnore(ctx.projectDir)
        await applyEslintStyle(ctx.projectDir)
        await applyStylisticConfig(ctx.projectDir)
    },

    async update(ctx) {
        await applyPatterns(ctx)
        await applyNuxtIgnore(ctx.projectDir)
        await applyEslintIgnore(ctx.projectDir)
        await applyEslintStyle(ctx.projectDir)
        await applyStylisticConfig(ctx.projectDir)
        return {
            written: ['.gitignore', 'nuxt.config.ts', ESLINT_CONFIG_FILE],
            skipped: [],
            notes: [],
        }
    },
}
