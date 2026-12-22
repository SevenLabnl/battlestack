import path from 'node:path'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig, unsetRuntimePublicFlags } from '../utils/nuxt-config.js'
import { STAGE, readJson, writeJson } from '@battlestack/core'
import type { Feature } from '@battlestack/core'

/** Admin-editable AI agent prompts. */
export const promptsFeature: Feature = {
    id: 'nuxt4:prompts',
    version: '1.4.0',
    label: 'AI prompt management',
    description: 'Admin-editable agent prompts with shipped registry defaults.',
    frameworks: ['nuxt4'],
    stage: STAGE.AI_CORE,
    requires: ['nuxt4:mastra', 'nuxt4:user-admin', 'nuxt4:audit-log'],
    failureIsNonFatal: true,

    collectDocs() {
        return [
            {
                heading: 'Prompt management',
                body: [
                    'Admin-editable AI agent prompts. Each prompt default is a file, `server/prompts/<key>.md` (shipped by `nuxt4:mastra`), with `name` and `description` in frontmatter and the prompt text as the body. The file name is the key plus `.md`, dots included (`agent.default.system.md`). `getDefaultPrompts()` in `server/utils/prompts/defaults.ts` returns these files plus any entries in its `inCode` list; a file wins over an entry with the same key. A production build inlines the files into the server bundle (`modules/prompt-files`), and fails on a malformed file.',
                    '',
                    'The `prompts` table is populated from those defaults both on `battlestack db:seed` AND on every boot via `server/plugins/11-sync-prompts-on-boot.ts` (insert-if-missing; a prompt nobody edited follows a changed default, an edited prompt keeps its `content` and only gets the new `default_content`; both go through `server/utils/prompts/sync.ts`). So staging/prod deploys get prompts without the dev-only seed.',
                    '',
                    'Admins edit live content at `/dashboard/prompts`. Reset restores a row\'s `defaultContent`. When the default of an edited prompt changes, the page flags it and shows both versions: "Use new default" resets it, "Keep my version" (`POST /api/prompts/:id/keep`) hides the notice until the default changes again. Agents look up prompts via `getPromptByKey(key)` (or, when linked through the `agents` table, `getAgentInstructions(agentKey)`), both falling back to the registry default when the table is empty.',
                    '',
                    '**A prompt edited in the admin leads; the code is the source for new deploys.** To bring tuned prompts back into code:',
                    '',
                    '1. Write the prompt in `server/prompts/<key>.md` and deploy.',
                    '2. Tune it in the admin of a running app.',
                    '3. Run `pnpm prompts:export --database-url <url>` (without the flag it uses `NUXT_DATABASE_URL`, so the local dev database). It writes every prompt whose `content` differs from `default_content` to its file, with name and description from the row. `--dry-run` only lists what would change; run it first. It never writes to the database. A row that looks edited may still hold an older default from before unedited prompts followed the code, so check the diff before committing.',
                    '4. Review the diff, commit and deploy. The boot sync then sets `default_content` to the exported text, so the row\'s content equals its default again.',
                    '',
                    'The shipped `agent.default.system.md` is a tracked template file: once exported, `battlestack pull` merges later upstream changes into your edited copy instead of replacing it.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await emitTemplate(ctx, 'nuxt4:prompts', import.meta.url, 'prompts')
        await flagPromptMgmt(ctx.projectDir)
        await addExportScript(ctx.projectDir)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, 'nuxt4:prompts', import.meta.url, 'prompts', prev)
        await flagPromptMgmt(ctx.projectDir)
        await addExportScript(ctx.projectDir)
        return result
    },

    async remove(ctx) {
        await unsetRuntimePublicFlags(ctx.projectDir, ['promptMgmt'])
    },
}

async function flagPromptMgmt(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => c.mergeRuntimePublic({ promptMgmt: true }))
}

async function addExportScript(projectDir: string): Promise<void> {
    const pkgPath = path.join(projectDir, 'package.json')
    const pkg = await readJson<Record<string, unknown>>(pkgPath)
    const scripts = (pkg.scripts as Record<string, string> | undefined) ?? {}
    scripts['prompts:export'] = 'tsx server/database/prompts-export.ts'
    pkg.scripts = scripts
    await writeJson(pkgPath, pkg)
}
