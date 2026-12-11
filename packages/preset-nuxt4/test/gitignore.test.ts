import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updateLedger } from '@battlestack/core'
import { ui } from '@battlestack/tui'
import { gitignoreFeature } from '../src/features/gitignore.js'
import { mockRunContext } from './test-utils.js'

let projectDir: string

// The stub `@nuxt/eslint` writes on `nuxi module add`: the exact shape a real scaffold
// hands to this feature, captured from a scaffolded nuxt4-fullstack.
const NUXT_ESLINT_STUB = `// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  // Your custom configs here
)
`

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-ignore-test-'))
    // patchNuxtConfig needs a config to patch; keep it minimal.
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n', 'utf8')
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
    vi.restoreAllMocks()
})

function ctx() {
    return mockRunContext({
        projectDir,
        enabledFeatures: new Set(['nuxt4:gitignore']),
        state: { packageManager: 'pnpm' },
    })
}

const readEslint = (): Promise<string> =>
    readFile(path.join(projectDir, 'eslint.config.mjs'), 'utf8')
const readGitignore = (): Promise<string> =>
    readFile(path.join(projectDir, '.gitignore'), 'utf8')

describe('gitignoreFeature: fetched AI-agent skill content (.agents/)', () => {
    it('git-ignores the fetched skill tree', async () => {
        await gitignoreFeature.execute(ctx())
        // Anchored: a bare `.agents` substring would also match e.g. `.agents-old`.
        expect(await readGitignore()).toMatch(/^\.agents\/$/m)
    })

    it('git-ignores the per-person Claude Code settings, not the shared ones', async () => {
        await gitignoreFeature.execute(ctx())
        const out = await readGitignore()
        expect(out).toMatch(/^\.claude\/settings\.local\.json$/m)
        expect(out).toMatch(/^\.claude\/worktrees\/$/m)
        expect(out).not.toMatch(/^\.claude\/?$/m)
    })

    it('keeps Nuxt and Nitro from watching or scanning Claude Code agent worktrees', async () => {
        await gitignoreFeature.execute(ctx())
        const cfg = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        // Once in `ignore` (Nuxt and its Vite dev watcher) and once in `nitro.ignore`.
        expect(cfg.match(/['"]\.claude\/worktrees\/\*\*['"]/g)).toHaveLength(2)
    })

    it('keeps skills-lock.json tracked: it is the record of what was fetched', async () => {
        await gitignoreFeature.execute(ctx())
        expect(await readGitignore()).not.toMatch(/skills-lock/)
    })

    it('eslint-ignores the fetched skill tree in the flat config', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        expect(await readEslint()).toContain(".agents/**")
    })

    it('inserts the ignore INSIDE the withNuxt() call, not after it', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        const out = await readEslint()
        // An ignore placed outside the call is inert. Assert ordering rather than exact
        // formatting so a reflow does not break this.
        const call = out.indexOf('withNuxt(')
        const ignore = out.indexOf('.agents/**')
        const close = out.indexOf(')', ignore)
        expect(call).toBeGreaterThan(-1)
        expect(ignore).toBeGreaterThan(call)
        expect(close).toBeGreaterThan(ignore)
    })

    it('preserves the user\'s own config content', async () => {
        const withCustom = NUXT_ESLINT_STUB.replace(
            '  // Your custom configs here',
            "  { rules: { 'no-console': 'error' } },",
        )
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), withCustom, 'utf8')
        await gitignoreFeature.execute(ctx())
        expect(await readEslint()).toContain("{ rules: { 'no-console': 'error' } },")
    })

    it('is idempotent across scaffold + repeated pulls', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        const afterFirst = await readEslint()
        await gitignoreFeature.update!(ctx(), null)
        await gitignoreFeature.update!(ctx(), null)
        // `pull` re-fires this every run, so a second ignores block would grow unbounded.
        expect(await readEslint()).toBe(afterFirst)
        expect(afterFirst.match(/\.agents\/\*\*/g)).toHaveLength(1)
    })

    it('reports the ignore among the files it wrote on update', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        const report = await gitignoreFeature.update!(ctx(), null)
        expect(report.written).toContain('eslint.config.mjs')
    })

    it('is a no-op when the project has no flat config (battlestack init on a bare dir)', async () => {
        await expect(gitignoreFeature.execute(ctx())).resolves.toBeUndefined()
    })

    it('warns instead of guessing when the config has no withNuxt() call', async () => {
        const warn = vi.spyOn(ui, 'warn').mockImplementation(() => {})
        const rewritten = "export default [{ rules: {} }]\n"
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), rewritten, 'utf8')
        await gitignoreFeature.execute(ctx())
        // Corrupting a hand-written lint config is worse than leaving it, but silence
        // would hide why `.agents/` is still being linted.
        expect(await readEslint()).toBe(rewritten)
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('.agents/**'))
    })
})

describe('gitignoreFeature: the project\'s own lines', () => {
    it('keeps lines no feature wrote, with their comments and blank lines, in place', async () => {
        const own = '# scanners\n.scannerwork\ndependencycheck\n\n# local\nnode_modules\n'
        await writeFile(path.join(projectDir, '.gitignore'), own, 'utf8')
        await gitignoreFeature.update!(ctx(), null)
        expect(await readGitignore()).toMatch(/^# scanners\n\.scannerwork\ndependencycheck\n\n# local\nnode_modules\n\.nuxt\n/)
    })

    it('keeps a CRLF file on CRLF line endings', async () => {
        await writeFile(path.join(projectDir, '.gitignore'), 'node_modules\r\n.scannerwork\r\n', 'utf8')
        await gitignoreFeature.update!(ctx(), null)
        expect((await readGitignore()).replace(/\r\n/g, '')).not.toContain('\n')
    })

    it('removes the patterns earlier versions wrote and lists each one for the report', async () => {
        await writeFile(path.join(projectDir, '.gitignore'), 'node_modules\n*.battlestack\n.scannerwork\n', 'utf8')
        const c = ctx()
        await gitignoreFeature.update!(c, null)
        const lines = (await readGitignore()).split('\n')
        expect(lines).not.toContain('*.battlestack')
        expect(lines).toContain('.scannerwork')
        expect(updateLedger(c).changes).toEqual(['`.gitignore`: removed `*.battlestack`'])
    })
})

describe('gitignoreFeature: pull state', () => {
    // The manifest records merged hashes whose bytes live only in `.battlestack/base/`, so every clone needs it.
    it('keeps stored merge bases committed and pull artifacts ignored', async () => {
        await gitignoreFeature.execute(ctx())
        execFileSync('git', ['init', '-q'], { cwd: projectDir })
        const ignored = (rel: string): boolean =>
            spawnSync('git', ['-c', 'core.excludesFile=', 'check-ignore', '-q', '--no-index', rel], { cwd: projectDir }).status === 0
        expect(ignored('.battlestack/base/0123abcd')).toBe(false)
        expect(ignored('.battlestack/pull/REPORT.md')).toBe(true)
    })
})

// A project scaffolded before a pattern joined ESLINT_IGNORE_PATTERNS carries the marked
// block without it. The marker used to short-circuit the whole feature, so `pull` left the
// new tree linted forever; it now tops the existing array up.
describe('gitignoreFeature: topping up an existing ignore block', () => {
    // The shape this feature itself emits: one line, no trailing comma.
    const blockWith = (entries: string): string => NUXT_ESLINT_STUB.replace(
        '  // Your custom configs here',
        `  // battlestack:fetched-skills (managed by @battlestack/preset-nuxt)\n  { ignores: [${entries}] },`,
    )

    const ignoresArray = (cfg: string): string => {
        const start = cfg.indexOf('ignores: [')
        return cfg.slice(start, cfg.indexOf(']', start) + 1)
    }

    it('adds a pattern the block predates, keeping the one already there', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), blockWith("'.agents/**'"), 'utf8')
        await gitignoreFeature.execute(ctx())
        const out = await readEslint()
        expect(ignoresArray(out)).toBe("ignores: ['.agents/**', '.claude/**']")
        // Topping up must not also insert a second block.
        expect(out.match(/battlestack:fetched-skills/g)).toHaveLength(1)
    })

    it('is idempotent: a block already holding every pattern is untouched', async () => {
        const full = blockWith("'.agents/**', '.claude/**'")
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), full, 'utf8')
        await gitignoreFeature.execute(ctx())
        const afterFirst = await readEslint()
        await gitignoreFeature.update!(ctx(), null)
        expect(await readEslint()).toBe(afterFirst)
        expect(afterFirst.match(/\.claude\/\*\*/g)).toHaveLength(1)
    })

    it('does not emit a double comma into an array reflowed with a trailing comma', async () => {
        // What `eslint --fix` (comma-dangle) leaves once the array outgrows one line.
        // Splicing ahead of the `]` here used to yield `'.agents/**',\n, '.claude/**'`,
        // costing the project its whole config instead of just the ignore.
        const reflowed = NUXT_ESLINT_STUB.replace(
            '  // Your custom configs here',
            '  // battlestack:fetched-skills (managed by @battlestack/preset-nuxt)\n'
            + '  {\n    ignores: [\n      \'.agents/**\',\n    ],\n  },',
        )
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), reflowed, 'utf8')
        await gitignoreFeature.execute(ctx())
        const out = await readEslint()
        expect(ignoresArray(out)).not.toMatch(/,\s*,/)
        expect(out).toContain("'.claude/**'")
        // Parses as real JS, which a stray comma would not.
        expect(() => new Function(`return ${ignoresArray(out).replace('ignores: ', '')}`)()).not.toThrow()
    })

    it('fills an array the user emptied without a leading comma', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), blockWith(''), 'utf8')
        await gitignoreFeature.execute(ctx())
        expect(ignoresArray(await readEslint())).toBe("ignores: ['.agents/**', '.claude/**']")
    })

    it('leaves the user\'s own neighbouring entries in place', async () => {
        await writeFile(
            path.join(projectDir, 'eslint.config.mjs'),
            blockWith("'.agents/**', 'vendor/**'"),
            'utf8',
        )
        await gitignoreFeature.execute(ctx())
        expect(ignoresArray(await readEslint())).toBe("ignores: ['.agents/**', 'vendor/**', '.claude/**']")
    })
})

describe('gitignoreFeature: ESLint as the single formatter', () => {
    it('pins vue/html-self-closing to always, so `<img />` keeps its slash', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        const cfg = await readEslint()
        expect(cfg).toContain('vue/html-self-closing')
        // `void: 'always'` is the whole point: the plugin default 'never' strips the
        // slash, which is what fought Prettier.
        expect(cfg).toMatch(/void:\s*'always'/)
    })

    it('inserts the formatting rules INSIDE withNuxt(, where eslint sees them', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        const cfg = await readEslint()
        // A rules block placed after the closing paren is inert.
        expect(cfg.indexOf('withNuxt(')).toBeLessThan(cfg.indexOf('vue/html-self-closing'))
        expect(cfg.indexOf('vue/html-self-closing')).toBeLessThan(cfg.lastIndexOf(')'))
        // ...and nested under a `rules:` key. Without this a typo'd key still contains
        // the rule name, so every other assertion passes while eslint ignores the block.
        const rulesAt = cfg.search(/\brules:\s*\{/)
        expect(rulesAt).toBeGreaterThan(-1)
        expect(rulesAt).toBeLessThan(cfg.indexOf('vue/html-self-closing'))
    })

    it('writes the stylistic config that replaces .prettierrc.json', async () => {
        await gitignoreFeature.execute(ctx())
        const cfg = await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8')
        // The five settings that used to live in .prettierrc.json. Quote style is left
        // open because `eslint --fix` normalises it afterwards; the VALUES are pinned.
        expect(cfg).toMatch(/indent:\s*4/)
        expect(cfg).toMatch(/quotes:\s*['"]single['"]/)
        expect(cfg).toMatch(/semi:\s*false/)
        expect(cfg).toMatch(/commaDangle:\s*['"]always-multiline['"]/)
        expect(cfg).toMatch(/arrowParens:\s*true/)
    })

    // max-len is `fixable: null`, so enabling it produces lint errors `eslint --fix` can
    // never clear: a permanently red gate, to catch one long line per 200-file scaffold.
    it('sets no max-len rule (it is not auto-fixable)', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        expect(await readEslint()).not.toMatch(/max-len/)
        expect(await readFile(path.join(projectDir, 'nuxt.config.ts'), 'utf8'))
            .not.toMatch(/printWidth|max-len/)
    })

    it('is idempotent: a second run does not duplicate the rules block', async () => {
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), NUXT_ESLINT_STUB, 'utf8')
        await gitignoreFeature.execute(ctx())
        const once = await readEslint()
        await gitignoreFeature.update!(ctx(), null)
        const twice = await readEslint()
        expect(twice).toBe(once)
        expect(twice.match(/vue\/html-self-closing/g)).toHaveLength(1)
    })

    // The formatting rules use their OWN marker: reusing the fetched-skills one would
    // make the guard return early on older projects, so `pull` would never deliver them.
    it('adds the rules to a project that already has the fetched-skills block', async () => {
        const preExisting = NUXT_ESLINT_STUB.replace(
            'withNuxt(',
            "withNuxt(\n    // battlestack:fetched-skills: managed by @battlestack/preset-nuxt.\n    { ignores: ['.agents/**'] },",
        )
        await writeFile(path.join(projectDir, 'eslint.config.mjs'), preExisting, 'utf8')
        await gitignoreFeature.execute(ctx())
        expect(await readEslint()).toContain('vue/html-self-closing')
    })
})
