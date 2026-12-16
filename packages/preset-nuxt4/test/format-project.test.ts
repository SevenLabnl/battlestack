import { describe, expect, it } from 'vitest'
import { describeEslintFailure, escapeGlob } from '../src/features/install.js'

describe('escapeGlob', () => {
    it('makes a Nuxt dynamic route match itself as an eslint ignore pattern', () => {
        expect(escapeGlob('app/pages/[id].vue')).toBe(String.raw`app/pages/\[id\].vue`)
        expect(escapeGlob('app/pages/[...slug].vue')).toBe(String.raw`app/pages/\[...slug\].vue`)
        expect(escapeGlob('app/(group)/a.vue')).toBe(String.raw`app/\(group\)/a.vue`)
    })
})

describe('describeEslintFailure', () => {
    it('does not pass on the count of fixable problems as the reason eslint failed', () => {
        const msg = describeEslintFailure('pnpm exec eslint . --fix --no-warn-ignored exited with code 1: 0 errors and 3 warnings potentially fixable with the `--fix` option.')
        expect(msg).not.toContain('0 errors')
        expect(msg).toContain('exited with code 1 with problems it could not fix')
    })

    it('matches the summary line as eslint prints it, indented', () => {
        const msg = describeEslintFailure('pnpm exec eslint . --fix --no-warn-ignored exited with code 1:   1 error and 0 warnings potentially fixable with the `--fix` option.')
        expect(msg).toContain('exited with code 1 with problems it could not fix')
    })

    it('keeps the summary of every problem', () => {
        const msg = 'pnpm exec eslint . --fix --no-warn-ignored exited with code 1: ✖ 15 problems (13 errors, 2 warnings).'
        expect(describeEslintFailure(msg)).toBe(msg)
    })
})
