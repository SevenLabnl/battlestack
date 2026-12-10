import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultPrompts, mergeDefaultPrompts } from '../../server/utils/prompts/defaults.js'
import { parsePromptFile, parsePromptSources, readPromptDir, serializePromptFile } from '../../server/utils/prompts/files.js'

const FILE = [
    '---',
    'name: "Support agent"',
    'description: "Answers: billing and \\"plans\\""',
    '---',
    'You help customers.',
    'Be brief.',
    '',
].join('\n')

describe('parsePromptFile', () => {
    it('takes the key from the file name and the body without its final newline', () => {
        expect(parsePromptFile('agent.support.system.md', FILE)).toEqual({
            key: 'agent.support.system',
            name: 'Support agent',
            description: 'Answers: billing and "plans"',
            defaultContent: 'You help customers.\nBe brief.',
        })
    })

    it('reads unquoted and single-quoted values and defaults the description to empty', () => {
        const parsed = parsePromptFile('k.md', '---\nname: It\'s plain: yes\n---\nbody\n')
        expect(parsed.name).toBe('It\'s plain: yes')
        expect(parsed.description).toBe('')
        expect(parsePromptFile('k.md', '---\nname: \'It\'\'s quoted\'\n---\nx').name).toBe('It\'s quoted')
    })

    it('reads a CRLF file as LF', () => {
        expect(parsePromptFile('k.md', FILE.replaceAll('\n', '\r\n')).defaultContent).toBe('You help customers.\nBe brief.')
    })

    it('rejects a file without frontmatter, a name, or with an unknown field', () => {
        expect(() => parsePromptFile('k.md', 'just text\n')).toThrow(/server\/prompts\/k\.md: missing frontmatter/)
        expect(() => parsePromptFile('k.md', '---\nname: "x"\nbody')).toThrow(/no closing/)
        expect(() => parsePromptFile('k.md', '---\ndescription: "x"\n---\nbody')).toThrow(/needs a name/)
        expect(() => parsePromptFile('k.md', '---\nname: "x"\ntitle: "y"\n---\nbody')).toThrow(/unknown frontmatter field "title"/)
    })
})

describe('serializePromptFile', () => {
    const bodies = ['plain', 'ends with a newline\n', '\n\nleading blank lines', '', '---\nstarts with a fence', 'two\n\n']

    it.each(bodies)('round-trips the body %j byte for byte', (body) => {
        const prompt = { name: 'N: "quoted"', description: 'line one\nline two', defaultContent: body }
        expect(parsePromptFile('k.md', serializePromptFile(prompt))).toEqual({ key: 'k', ...prompt })
    })
})

describe('readPromptDir', () => {
    let dir: string | undefined
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true })
    })

    it('reads only .md files and returns nothing for a missing directory', () => {
        dir = mkdtempSync(join(tmpdir(), 'prompts-'))
        writeFileSync(join(dir, 'a.b.md'), FILE)
        writeFileSync(join(dir, 'notes.txt'), 'ignored')
        expect(Object.keys(readPromptDir(dir))).toEqual(['a.b.md'])
        expect(readPromptDir(join(dir, 'missing'))).toEqual({})
    })
})

describe('mergeDefaultPrompts', () => {
    const entry = (key: string, defaultContent: string) => ({ key, name: key, description: '', defaultContent })

    it('keeps entries from code and lets a file with the same key win, with one warning', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const merged = mergeDefaultPrompts(
            [entry('code.only', 'a'), entry('both', 'from code')],
            [entry('both', 'from file'), entry('file.only', 'b')],
        )
        expect(merged.map((p) => [p.key, p.defaultContent])).toEqual([
            ['code.only', 'a'],
            ['both', 'from file'],
            ['file.only', 'b'],
        ])
        mergeDefaultPrompts([entry('both', 'x')], [entry('both', 'y')])
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0]?.[0]).toMatch(/server\/prompts\/both\.md overrides/)
        warn.mockRestore()
    })
})

describe('server/prompts', () => {
    it('every file parses and getDefaultPrompts returns each of them', () => {
        const fromFiles = parsePromptSources(readPromptDir(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'server', 'prompts')))
        const keys = getDefaultPrompts().map((p) => p.key)
        for (const p of fromFiles) expect(keys).toContain(p.key)
    })
})
