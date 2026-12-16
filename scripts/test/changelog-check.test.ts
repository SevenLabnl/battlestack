import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs release tooling, no declaration file
import { hasUnreleased, isShipped } from '../changelog-check.mjs'
// @ts-expect-error plain .mjs release tooling, no declaration file
import { changesetProblems, isChangesetFile, parseChangeset, renderNotes } from '../changesets.mjs'

const PACKAGES = new Set(['battlestack', '@battlestack/cli', '@battlestack/preset-nuxt4'])

describe('isShipped', () => {
    it.each([
        ['packages/core/src/utils/templates.ts', true],
        ['packages/preset-nuxt4/templates/auth/test/e2e/api/auth.test.ts', true],
        ['packages/preset-nuxt4/templates/ai-tool-config/claude-code/.claude/rules/vue.md', true],
        ['packages/theme/package.json', true],
        ['packages/cli/test/pull.test.ts', false],
        ['packages/cli/README.md', false],
        ['scripts/bump-check.ts', false],
        ['.github/workflows/ci.yml', false],
        ['CHANGELOG.md', false],
        ['pnpm-lock.yaml', false],
    ])('%s -> %s', (file, expected) => {
        expect(isShipped(file)).toBe(expected)
    })
})

describe('isChangesetFile', () => {
    it.each([
        ['.changeset/oidc-timeouts.md', true],
        ['.changeset/README.md', false],
        ['.changeset/config.json', false],
        ['.changeset/nested/x.md', false],
        ['docs/x.md', false],
    ])('%s -> %s', (file, expected) => {
        expect(isChangesetFile(file)).toBe(expected)
    })
})

describe('hasUnreleased', () => {
    it('finds a leftover Unreleased section', () => {
        expect(hasUnreleased('# Changelog\n\n## Unreleased\n\n- x\n')).toBe(true)
        expect(hasUnreleased('# Changelog\n\n## v1.6.0 (2026-12-08)\n\n- x\n')).toBe(false)
    })
})

describe('changesetProblems', () => {
    it('accepts what `pnpm changeset` writes and the hand-written form', () => {
        expect(changesetProblems('a.md', '---\n"@battlestack/cli": patch\n---\n\n- Fixed a thing.\n', PACKAGES)).toEqual([])
        expect(changesetProblems('b.md', "---\n'battlestack': minor\n---\n- Added a thing.\n", PACKAGES)).toEqual([])
    })

    it('names a missing front matter, an unknown package, a bad bump and an empty body', () => {
        expect(changesetProblems('a.md', '- no front matter\n', PACKAGES)[0]).toContain('front matter')
        const problems = changesetProblems('b.md', '---\n"@battlestack/nope": huge\n---\n\nText without a bullet.\n', PACKAGES)
        expect(problems.join('\n')).toMatch(/not a publishable package[\s\S]*patch, minor or major[\s\S]*no `- ` entry/)
    })
})

describe('renderNotes', () => {
    const cs = (body: string) => ({ text: `---\n"battlestack": patch\n---\n\n${body}\n` })

    it('joins the entries in order when none is breaking', () => {
        expect(renderNotes([cs('- One.'), cs('- Two,\n  continued.')])).toBe('- One.\n- Two,\n  continued.')
    })

    it('opens with the breaking entries and lists the rest under All changes', () => {
        const notes = renderNotes([
            cs('- Plain.'),
            cs('### Breaking changes\n\n- Read this first.\n\n### All changes\n\n- Detail of the breaking change.'),
        ])
        expect(notes).toBe(
            '### Breaking changes: read before upgrading\n\n- Read this first.\n\n### All changes\n\n- Plain.\n- Detail of the breaking change.',
        )
    })

    it('parses a body with CRLF line endings', () => {
        expect(parseChangeset('---\r\n"battlestack": patch\r\n---\r\n- x\r\n')?.releases).toEqual({ battlestack: 'patch' })
    })
})
