import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** One prompt default read from `server/prompts/<key>.md`. */
export interface PromptFile {
    key: string
    name: string
    description: string
    defaultContent: string
}

// Set by `modules/prompt-files` in the Nitro bundle, where `server/prompts` is not on disk.
declare const __PROMPT_FILES__: Record<string, string> | undefined

const FENCE = '---'
const FIELDS = new Set(['name', 'description'])

/** `server/prompts/*.md` as filename to raw text: inlined in a Nitro build, read from disk elsewhere. */
export function readPromptSources(): Record<string, string> {
    if (typeof __PROMPT_FILES__ !== 'undefined') return __PROMPT_FILES__
    const dir = findPromptsDir()
    return dir ? readPromptDir(dir) : {}
}

export function readPromptDir(dir: string): Record<string, string> {
    if (!existsSync(dir)) return {}
    const out: Record<string, string> = {}
    for (const file of readdirSync(dir).sort()) {
        if (file.endsWith('.md')) out[file] = readFileSync(join(dir, file), 'utf8')
    }
    return out
}

// Mastra Studio runs from `.mastra/output`, so look in every directory above the cwd too.
function findPromptsDir(): string | null {
    for (let dir = process.cwd(); ; dir = dirname(dir)) {
        const candidate = join(dir, 'server', 'prompts')
        if (existsSync(candidate)) return candidate
        if (dirname(dir) === dir) break
    }
    const besideModule = fileURLToPath(new URL('../../prompts', import.meta.url))
    return existsSync(besideModule) ? besideModule : null
}

export function parsePromptSources(sources: Record<string, string>): PromptFile[] {
    return Object.entries(sources).map(([file, raw]) => parsePromptFile(file, raw))
}

/**
 * Parses `---` frontmatter (`name`, `description`) and a body. The body is the text after the
 * closing fence minus the one newline that ends the file, so `serializePromptFile` round-trips.
 */
export function parsePromptFile(file: string, raw: string): PromptFile {
    const where = `server/prompts/${file}`
    const key = file.replace(/\.md$/, '')
    if (!key || key === file) throw new Error(`${where}: a prompt file is named <key>.md`)

    const lines = raw.replaceAll('\r\n', '\n').split('\n')
    if (lines[0] !== FENCE) throw new Error(`${where}: missing frontmatter, the file must start with a "---" line`)
    const close = lines.indexOf(FENCE, 1)
    if (close === -1) throw new Error(`${where}: frontmatter has no closing "---" line`)

    const fields: Record<string, string> = {}
    for (const line of lines.slice(1, close)) {
        if (!line.trim()) continue
        const match = /^([A-Za-z]+):(.*)$/.exec(line)
        if (!match) throw new Error(`${where}: cannot read frontmatter line "${line}"`)
        const [, field, value] = match as unknown as [string, string, string]
        if (!FIELDS.has(field)) throw new Error(`${where}: unknown frontmatter field "${field}" (use name, description)`)
        fields[field] = parseValue(value.trim(), where)
    }
    if (!fields.name) throw new Error(`${where}: frontmatter needs a name`)

    const body = lines.slice(close + 1).join('\n')
    return {
        key,
        name: fields.name,
        description: fields.description ?? '',
        defaultContent: body.endsWith('\n') ? body.slice(0, -1) : body,
    }
}

function parseValue(value: string, where: string): string {
    if (value.startsWith('"')) {
        try {
            return String(JSON.parse(value))
        } catch {
            throw new Error(`${where}: invalid quoted value ${value}`)
        }
    }
    if (value.startsWith('\'') && value.endsWith('\'') && value.length >= 2) {
        return value.slice(1, -1).replaceAll('\'\'', '\'')
    }
    return value
}

/** The file text `parsePromptFile` reads back as exactly this prompt. Line endings become LF. */
export function serializePromptFile(prompt: Omit<PromptFile, 'key'>): string {
    const lf = (s: string): string => s.replaceAll('\r\n', '\n')
    return [
        FENCE,
        `name: ${JSON.stringify(lf(prompt.name))}`,
        `description: ${JSON.stringify(lf(prompt.description))}`,
        FENCE,
        `${lf(prompt.defaultContent)}\n`,
    ].join('\n')
}
