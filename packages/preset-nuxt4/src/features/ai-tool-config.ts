import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
    hashFile,
    isFeatureEnabled,
    recordFile,
    type Feature,
    type RunContext,
    type AiTool,
} from '@battlestack/core'
import { copyTemplateDirRecorded, templatesDir, updateFromTemplateDirs } from '@battlestack/core/utils/templates.js'
import { writeFileEnsured } from '@battlestack/core/utils/fs.js'
import { STAGE } from '@battlestack/core/constants/stages.js'
import { templateLayers } from '../utils/emit-template.js'

const SUPPORTED: AiTool[] = ['claude-code', 'gemini-cli', 'cursor', 'codex']

/** AI coding tool rules + MCP server scaffolding. Selection via `state.aiTool` (default: `claude-code`). */
export const aiToolConfigFeature: Feature = {
    id: 'shared:ai-tool-config',
    version: '1.3.4',
    label: 'AI coding tool config',
    stage: STAGE.AI_TOOL_CONFIG,

    collectDocs() {
        // Each entry matches the `paths:` frontmatter of its rule file.
        const rules = [
            '- `drizzle.md` (server/database/**, drizzle.config.ts)',
            '- `postgres.md` (server/database/**, **/*.sql)',
            '- `vue.md` (**/*.vue)',
            '- `tailwind.md` (**/*.vue, **/*.css, **/app.config.ts)',
            '- `ts.md` (**/*.ts)',
            '- `i18n.md` (i18n/**, **/*.vue)',
            '- `security.md` (server/**/*.ts, app/**/*.ts, app/**/*.vue)',
            '- `global.md` (always loaded)',
        ]
        return [
            {
                heading: 'AI coding tool',
                body: [
                    'Curated rules for context-aware AI assistance live in `.claude/rules/`. Each rule lists glob patterns under `paths:` in its frontmatter, and Claude Code loads it only once it reads a matching file. Workflow skills live in `.claude/skills/` and load on demand.',
                    '',
                    'Currently shipping rules:',
                    '',
                    ...rules,
                    '',
                    'Feature-gated rules ship from the relevant feature: `mastra.md` (mastra), `realtime.md` (chat).',
                    '',
                    'MCP servers live in `.mcp.json` at the project root (Claude Code picks them up automatically). Entries are gated by the enabled feature set: `nuxt` (always for Nuxt projects), `nuxt-ui` (when `nuxt:nuxt-ui` is on), `mastra` (when `nuxt:mastra` is on), `playwright` (when `shared:playwright` is on). Each server package is pinned to an exact version and `npx` fetches it outside the lockfile, so do not change a pin to `@latest`; `battlestack pull` rewrites `.mcp.json` with current pins.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        const tool = pickTool(ctx.state.aiTool)
        ctx.state.aiTool = tool
        const src = templateLayers(ctx, import.meta.url, `ai-tool-config/${tool}`)
        await copyTemplateDirRecorded(ctx, 'shared:ai-tool-config', src, { exclude: gatedSubtrees(ctx) })
        await emitMcpJson(ctx)
    },

    async update(ctx, prev) {
        const tool = pickTool(prev?.state?.aiTool ?? ctx.state.aiTool)
        const src = templateLayers(ctx, import.meta.url, `ai-tool-config/${tool}`)
        const report = await updateFromTemplateDirs(ctx, 'shared:ai-tool-config', src, prev, [], { exclude: gatedSubtrees(ctx) })
        await emitMcpJson(ctx)
        report.written.push('.mcp.json')
        return report
    },
}

/**
 * Feature-gated parts of the tool template. The `battlestack-ui` skill instructs
 * agents to read `DESIGN_SYSTEM.md`/`brand.css` and treat `@battlestack/theme` as
 * installed: confidently wrong context in a project without the theme feature.
 */
function gatedSubtrees(ctx: RunContext): (rel: string) => boolean {
    const themed = isFeatureEnabled(ctx, 'nuxt4:battlestack-theme')
    return (rel) => !themed && rel.includes(`skills${path.sep}battlestack-ui${path.sep}`)
}

function pickTool(raw: unknown): AiTool {
    if (typeof raw === 'string' && (SUPPORTED as string[]).includes(raw)) {
        return raw as AiTool
    }
    return 'claude-code'
}

/** Project-root `.mcp.json` aggregating MCP entries from the enabled feature set. Always overwritten. */
async function emitMcpJson(ctx: RunContext): Promise<void> {
    const pinned = await mcpServerPins()
    const mcpServers: Record<string, McpEntry> = {}

    if (ctx.framework.id === 'nuxt4' || ctx.framework.id === 'nuxt5') {
        mcpServers.nuxt = {
            command: 'npx',
            args: [pinned('mcp-remote'), 'https://nuxt.com/mcp'],
        }
    }

    if (isFeatureEnabled(ctx, 'nuxt4:nuxt-ui')) {
        mcpServers['nuxt-ui'] = {
            command: 'npx',
            args: [pinned('mcp-remote'), 'https://ui.nuxt.com/mcp'],
        }
    }

    if (isFeatureEnabled(ctx, 'nuxt4:mastra')) {
        mcpServers.mastra = {
            type: 'stdio',
            command: 'npx',
            args: ['-y', pinned('@mastra/mcp-docs-server')],
            env: {},
        }
    }

    if (isFeatureEnabled(ctx, 'shared:playwright')) {
        mcpServers.playwright = {
            command: 'npx',
            args: ['-y', pinned('@playwright/mcp')],
            env: {
                PLAYWRIGHT_TEST_EMAIL: '${PLAYWRIGHT_TEST_EMAIL}',
                PLAYWRIGHT_TEST_PASSWORD: '${PLAYWRIGHT_TEST_PASSWORD}',
            },
        }
    }

    const target = path.join(ctx.projectDir, '.mcp.json')
    await writeFileEnsured(target, JSON.stringify({ mcpServers }, null, 4) + '\n')
    recordFile(ctx, 'shared:ai-tool-config', '.mcp.json', await hashFile(target))
}

/**
 * `name@version` lookup over the manifest Dependabot updates. Exact versions, because `npx`
 * runs these outside the project's lockfile and release-age policy.
 */
async function mcpServerPins(): Promise<(name: string) => string> {
    const manifest = templatesDir(import.meta.url, '..', '..', 'templates', 'ai-tool-config', 'mcp-servers', 'package.json')
    const { dependencies } = JSON.parse(await readFile(manifest, 'utf8')) as { dependencies: Record<string, string> }
    return (name) => {
        const version = dependencies[name]
        if (!version) throw new Error(`${manifest} has no version for ${name}`)
        return `${name}@${version}`
    }
}

interface McpEntry {
    type?: 'stdio' | 'http' | 'sse'
    command: string
    args: string[]
    env?: Record<string, string>
}
