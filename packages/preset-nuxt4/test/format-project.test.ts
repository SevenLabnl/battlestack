import { afterEach, describe, expect, it, vi } from 'vitest'
import { run } from '@battlestack/core/utils/run.js'
import { describeEslintFailure, escapeGlob, formatProject } from '../src/features/install.js'
import { mockRunContext } from './test-utils.js'

vi.mock('@battlestack/core/utils/run.js', () => ({ run: vi.fn() }))

afterEach(() => {
    vi.mocked(run).mockReset()
    vi.restoreAllMocks()
})

async function formatFailingWith(message: string): Promise<unknown> {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.mocked(run).mockRejectedValue(new Error(message))
    const ctx = mockRunContext({ state: { packageManager: 'pnpm' } })
    await formatProject(ctx)
    return ctx.state['format:error']
}

it('reports problems eslint could not fix, not the fixable count it printed last', async () => {
    const error = await formatFailingWith(
        'pnpm exec eslint . --fix --no-warn-ignored exited with code 1: 0 errors and 3 warnings potentially fixable with the `--fix` option.',
    )
    expect(error).toBe('eslint exited with code 1 with problems it could not fix. Run eslint in the project to see them')
})

it('keeps other failures but drops their trailing period, so the report adds the only one', async () => {
    const error = await formatFailingWith('pnpm exec eslint . --fix exited with code 2: Oops! Something went wrong.')
    expect(error).toBe('pnpm exec eslint . --fix exited with code 2: Oops! Something went wrong')
})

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
        expect(describeEslintFailure(msg)).toBe(msg.slice(0, -1))
    })
})
