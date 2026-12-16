import { serializePromptFile } from './files.js'

/** A `prompts` row whose `content` differs from its `default_content`. */
export interface EditedPromptRow {
    key: string
    name: string
    description: string
    content: string
}

export interface PromptExportEntry {
    key: string
    /** Project-relative, e.g. `server/prompts/agent.default.system.md`. */
    file: string
    text: string
    status: 'create' | 'update' | 'unchanged'
    added: number
    removed: number
}

export function promptFilePath(key: string): string {
    if (!key || key.startsWith('.') || /[/\\\0]/.test(key)) {
        throw new Error(`prompt key "${key}" cannot be used as a file name`)
    }
    return `server/prompts/${key}.md`
}

/** What exporting `rows` would write, given the current text of each file (null when absent). */
export function planPromptExport(
    rows: EditedPromptRow[],
    readCurrent: (file: string) => string | null,
): PromptExportEntry[] {
    return rows.map((row) => {
        const file = promptFilePath(row.key)
        // The loader rejects a file without a name.
        const name = row.name.trim() || row.key
        const text = serializePromptFile({ name, description: row.description, defaultContent: row.content })
        const current = readCurrent(file)
        if (current === null) return { key: row.key, file, text, status: 'create', ...lineChanges('', text) }
        if (current === text) return { key: row.key, file, text, status: 'unchanged', added: 0, removed: 0 }
        return { key: row.key, file, text, status: 'update', ...lineChanges(current, text) }
    })
}

export function formatPromptExport(entries: PromptExportEntry[], dryRun: boolean): string[] {
    if (entries.length === 0) return ['No prompt in the database differs from its default.']
    const verbs = dryRun
        ? { create: 'would create', update: 'would update', unchanged: 'up to date' }
        : { create: 'created', update: 'updated', unchanged: 'up to date' }
    return entries.map((e) => {
        const counts = e.status === 'unchanged' ? '' : ` (+${e.added} -${e.removed})`
        return `${verbs[e.status]} ${e.file}${counts}`
    })
}

// Line counts from a longest-common-subsequence diff; prompt files are small enough for O(n*m).
function lineChanges(before: string, after: string): { added: number, removed: number } {
    const a = before ? before.split('\n') : []
    const b = after.split('\n')
    let prev = Array.from({ length: b.length + 1 }, () => 0)
    for (const line of a) {
        const row = [0]
        for (let j = 0; j < b.length; j++) {
            row.push(line === b[j] ? prev[j]! + 1 : Math.max(prev[j + 1]!, row[j]!))
        }
        prev = row
    }
    const common = prev[b.length]!
    return { added: b.length - common, removed: a.length - common }
}
