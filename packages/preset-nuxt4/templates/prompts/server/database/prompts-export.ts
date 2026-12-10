import 'dotenv/config'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import postgres from 'postgres'
import { getDefaultPrompts } from '../utils/prompts/defaults'
import { formatPromptExport, planPromptExport, type EditedPromptRow } from '../utils/prompts/export-plan'

const USAGE = `Usage: pnpm prompts:export [--database-url <url>] [--dry-run]

Writes every prompt whose content was edited in the admin to server/prompts/<key>.md.
Reads the database only. Defaults to NUXT_DATABASE_URL from the environment or .env.`

const { values } = parseArgs({
    options: {
        'database-url': { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        'help': { type: 'boolean', short: 'h', default: false },
    },
})

if (values.help) {
    console.log(USAGE)
    process.exit(0)
}

const url = values['database-url'] ?? process.env.NUXT_DATABASE_URL
if (!url) {
    console.error('No database: pass --database-url or set NUXT_DATABASE_URL.\n')
    console.error(USAGE)
    process.exit(1)
}

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dryRun = values['dry-run']

const sql = postgres(url, { max: 1 })
let rows: EditedPromptRow[]
try {
    rows = await sql.begin('read only', (tx) => tx<EditedPromptRow[]>`
        select key, name, description, content
        from prompts
        where content <> default_content
        order by key
    `)
} finally {
    await sql.end({ timeout: 5 })
}

const entries = planPromptExport(rows, (file) => {
    const abs = path.join(projectDir, file)
    return existsSync(abs) ? readFileSync(abs, 'utf8') : null
})

if (!dryRun) {
    for (const entry of entries) {
        if (entry.status === 'unchanged') continue
        const abs = path.join(projectDir, entry.file)
        mkdirSync(path.dirname(abs), { recursive: true })
        writeFileSync(abs, entry.text)
    }
}
for (const line of formatPromptExport(entries, dryRun)) console.log(line)

if (!dryRun) {
    // A defaults.ts that predates server/prompts (an unmerged pull) would leave the export unread.
    const defaults = new Map(getDefaultPrompts().map((p) => [p.key, p.defaultContent]))
    const unread = rows.filter((row) => defaults.get(row.key) !== row.content.replaceAll('\r\n', '\n'))
    if (unread.length > 0) {
        console.warn(
            `\ngetDefaultPrompts() does not return the exported text for: ${unread.map((r) => r.key).join(', ')}.`
            + '\nCheck that server/utils/prompts/defaults.ts reads server/prompts (see the prompts section in AGENTS.md).',
        )
        process.exitCode = 1
    }
}
