import { describe, expect, it } from 'vitest'
import { formatPromptExport, planPromptExport, promptFilePath } from '../../server/utils/prompts/export-plan.js'
import { parsePromptFile } from '../../server/utils/prompts/files.js'

const row = (key: string, content: string) => ({ key, name: `Name of ${key}`, description: 'Tuned in the admin', content })

describe('planPromptExport', () => {
    it('writes each edited row to server/prompts/<key>.md so the loader reads back its content exactly', () => {
        const rows = [row('agent.default.system', 'Tuned text\nwith two lines\n'), row('agent.support.system', 'Other')]
        const plan = planPromptExport(rows, () => null)
        expect(plan.map((e) => [e.file, e.status])).toEqual([
            ['server/prompts/agent.default.system.md', 'create'],
            ['server/prompts/agent.support.system.md', 'create'],
        ])
        for (const [i, entry] of plan.entries()) {
            const parsed = parsePromptFile(`${entry.key}.md`, entry.text)
            expect(parsed.defaultContent).toBe(rows[i]!.content)
            expect(parsed.name).toBe(rows[i]!.name)
            expect(parsed.description).toBe('Tuned in the admin')
        }
    })

    it('marks a file that already holds the text as unchanged and counts changed lines otherwise', () => {
        const [first] = planPromptExport([row('k', 'a\nb')], () => null)
        const files: Record<string, string> = { 'server/prompts/k.md': first!.text }
        const [same] = planPromptExport([row('k', 'a\nb')], (f) => files[f] ?? null)
        expect(same!.status).toBe('unchanged')
        const [changed] = planPromptExport([row('k', 'a\nc\nd')], (f) => files[f] ?? null)
        expect(changed).toMatchObject({ status: 'update', added: 2, removed: 1 })
    })

    it('falls back to the key when the row has no name, since the loader requires one', () => {
        const [entry] = planPromptExport([{ ...row('k', 'x'), name: ' ' }], () => null)
        expect(parsePromptFile('k.md', entry!.text).name).toBe('k')
    })
})

describe('promptFilePath', () => {
    it('keeps dots and refuses keys that would leave server/prompts', () => {
        expect(promptFilePath('agent.default.system')).toBe('server/prompts/agent.default.system.md')
        for (const key of ['', '../x', 'a/b', 'a\\b', '.hidden']) expect(() => promptFilePath(key)).toThrow()
    })
})

describe('formatPromptExport', () => {
    const plan = planPromptExport([row('new', 'x'), row('same', 'y')], (f) => (f.endsWith('same.md')
        ? planPromptExport([row('same', 'y')], () => null)[0]!.text
        : null))

    it('says what a dry run would write', () => {
        expect(formatPromptExport(plan, true)).toEqual([
            'would create server/prompts/new.md (+6 -0)',
            'up to date server/prompts/same.md',
        ])
    })

    it('says what it wrote, and when nothing was edited', () => {
        expect(formatPromptExport(plan, false)[0]).toBe('created server/prompts/new.md (+6 -0)')
        expect(formatPromptExport([], false)).toEqual(['No prompt in the database differs from its default.'])
    })
})
