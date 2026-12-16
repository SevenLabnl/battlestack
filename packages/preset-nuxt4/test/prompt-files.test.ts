// Run the prompt-file suites shipped to generated projects.
import '../templates/mastra/test/unit/prompt-files.test.js'
import '../templates/mastra/test/unit/prompts-export-plan.test.js'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getDefaultPrompts } from '../templates/mastra/server/utils/prompts/defaults.js'
import { promptsFeature } from '../src/features/prompts.js'
import { mastraFeature, PROMPT_FILES_SINCE } from '../src/features/mastra.js'
import { versionBelow } from '../src/features/auth.js'

const templates = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates')
const read = (...parts: string[]): Promise<string> => readFile(path.join(templates, ...parts), 'utf8')

describe('shipped prompt defaults', () => {
    it('the default agent prompt comes from its .md file, not from defaults.ts', async () => {
        const def = getDefaultPrompts().find((p) => p.key === 'agent.default.system')
        expect(def?.name).toBe('Default agent system prompt')
        expect(def?.defaultContent).toBe([
            'You are a helpful, honest assistant. Keep replies focused and concise.',
            'When uncertain, say so rather than guessing.',
            'Cite sources or context when relevant.',
        ].join('\n'))
        expect(await read('mastra', 'server', 'utils', 'prompts', 'defaults.ts')).not.toContain('helpful, honest assistant')
    })

    it('the build module inlines the files under the name the loader reads', async () => {
        const loader = await read('mastra', 'server', 'utils', 'prompts', 'files.ts')
        const mod = await read('mastra', 'modules', 'prompt-files', 'index.ts')
        expect(loader).toMatch(/declare const __PROMPT_FILES__/)
        expect(mod).toMatch(/__PROMPT_FILES__: JSON\.stringify\(sources\)/)
    })

    it('nuxt4:prompts adds the export script to package.json', async () => {
        expect(String(promptsFeature.execute)).toContain('addExportScript')
        expect(String(promptsFeature.update)).toContain('addExportScript')
        expect(await read('prompts', 'server', 'database', 'prompts-export.ts')).toMatch(/sql\.begin\('read only'/)
    })

    it('the pull note threshold is a version nuxt4:mastra ships', () => {
        // Above the shipped version, every later pull would repeat the note.
        expect(versionBelow(mastraFeature.version, PROMPT_FILES_SINCE)).toBe(false)
    })
})
