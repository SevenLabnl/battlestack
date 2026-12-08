import path from 'node:path'
import { hashFile, recordFile } from '@battlestack/core/manifest.js'
import { isFeatureEnabled } from '@battlestack/core/run-context.js'
import { type Feature } from '@battlestack/core/types/feature.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { type AiTool } from '@battlestack/core/types/ai-tool.js'
import { copyTemplateDirRecorded, templatesDir, updateFromTemplateDir } from '@battlestack/core/utils/templates.js'
import { writeFileEnsured } from '@battlestack/core/utils/fs.js'
import { STAGE } from '@battlestack/core/constants/stages.js'

const SUPPORTED: AiTool[] = ['claude-code', 'gemini-cli', 'cursor', 'codex']

/** AI coding tool rules + MCP server scaffolding. Selection via `state.aiTool` (default: `claude-code`). */
export const aiToolConfigFeature: Feature = {
    id: 'shared:ai-tool-config',
    version: '1.3.1',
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
                    'MCP servers live in `.mcp.json` at the project root (Claude Code picks them up automatically). Entries are gated by the enabled feature set: `nuxt` (always for Nuxt projects), `nuxt-ui` (when `nuxt:nuxt-ui` is on), `mastra` (when `nuxt:mastra` is on), `playwright` (when `shared:playwright` is on).',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        const tool = pickTool(ctx.state.aiTool)
        ctx.state.aiTool = tool
        const src = templatesDir(import.meta.url, '..', '..', 'templates', 'ai-tool-config', tool)
        await copyTemplateDirRecorded(ctx, 'shared:ai-tool-config', src, { exclude: gatedSubtrees(ctx) })
        await emitMcpJson(ctx)
    },

    async update(ctx, prev) {
        const tool = pickTool(prev?.state?.aiTool ?? ctx.state.aiTool)
        const src = templatesDir(import.meta.url, '..', '..', 'templates', 'ai-tool-config', tool)
        const report = await updateFromTemplateDir(ctx, 'shared:ai-tool-config', src, prev, { exclude: gatedSubtrees(ctx) })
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
    const mcpServers: Record<string, McpEntry> = {}

    if (ctx.framework.id === 'nuxt4') {
        mcpServers.nuxt = {
            command: 'npx',
            args: ['mcp-remote', 'https://nuxt.com/mcp'],
        }
    }

    if (isFeatureEnabled(ctx, 'nuxt4:nuxt-ui')) {
        mcpServers['nuxt-ui'] = {
            command: 'npx',
            args: ['mcp-remote', 'https://ui.nuxt.com/mcp'],
        }
    }

    if (isFeatureEnabled(ctx, 'nuxt4:mastra')) {
        mcpServers.mastra = {
            type: 'stdio',
            command: 'npx',
            args: ['-y', '@mastra/mcp-docs-server@latest'],
            env: {},
        }
    }

    if (isFeatureEnabled(ctx, 'shared:playwright')) {
        mcpServers.playwright = {
            command: 'npx',
            args: ['-y', '@playwright/mcp@latest'],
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

interface McpEntry {
    type?: 'stdio' | 'http' | 'sse'
    command: string
    args: string[]
    env?: Record<string, string>
}
