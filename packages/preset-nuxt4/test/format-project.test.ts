import { afterEach, expect, it, vi } from 'vitest'
import { run } from '@battlestack/core/utils/run.js'
import { formatProject } from '../src/features/install.js'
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

it('says lint errors remain when eslint exits 1, not the fixable count it printed last', async () => {
    const error = await formatFailingWith(
        'pnpm exec eslint . --fix --no-warn-ignored exited with code 1: 0 errors and 3 warnings potentially fixable with the `--fix` option.',
    )
    expect(error).toBe('lint errors remain that it cannot fix automatically')
})

it('keeps other failures but drops their trailing period, so the report adds the only one', async () => {
    const error = await formatFailingWith('pnpm exec eslint . --fix exited with code 2: Oops! Something went wrong.')
    expect(error).toBe('pnpm exec eslint . --fix exited with code 2: Oops! Something went wrong')
})
