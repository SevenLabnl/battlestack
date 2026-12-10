import { parsePromptSources, readPromptSources } from './files.js'

export interface DefaultPrompt {
    key: string
    name: string
    description: string
    defaultContent: string
}

/** Prompt defaults: one `server/prompts/<key>.md` file per prompt, plus any listed in `inCode`. */
export function getDefaultPrompts(): DefaultPrompt[] {
    // A file with the same key wins over an entry here.
    const inCode: DefaultPrompt[] = []
    return mergeDefaultPrompts(inCode, parsePromptSources(readPromptSources()))
}

const warnedShadowed = new Set<string>()

export function mergeDefaultPrompts(inCode: DefaultPrompt[], fromFiles: DefaultPrompt[]): DefaultPrompt[] {
    const merged = new Map(inCode.map((p) => [p.key, p]))
    for (const p of fromFiles) {
        if (merged.has(p.key) && !warnedShadowed.has(p.key)) {
            warnedShadowed.add(p.key)
            console.warn(`[prompts] server/prompts/${p.key}.md overrides the "${p.key}" entry in server/utils/prompts/defaults.ts`)
        }
        merged.set(p.key, p)
    }
    return [...merged.values()]
}
