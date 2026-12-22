import { afterEach, describe, expect, it, vi } from 'vitest'

async function freshModule() {
    vi.resetModules()
    return import('../../server/utils/boot-tasks.js')
}

function deferred(): { promise: Promise<void>, resolve: () => void } {
    let resolve!: () => void
    const promise = new Promise<void>((r) => {
        resolve = r
    })
    return { promise, resolve }
}

async function fail(): Promise<void> {
    throw new Error('boom')
}

describe('boot tasks', () => {
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    it('is not ready while a task is pending, and ready once it settles', async () => {
        const { runBootTask, bootState } = await freshModule()
        const gate = deferred()
        const done = runBootTask('slow', () => gate.promise)
        expect(bootState()).toMatchObject({ ready: false, pending: ['slow'] })
        gate.resolve()
        await done
        expect(bootState()).toEqual({ ready: true, pending: [], failed: {} })
    })

    it('retries a failed fatal task with backoff, keeping readiness failing until it succeeds', async () => {
        vi.useFakeTimers()
        const { runBootTask, bootState } = await freshModule()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        let calls = 0
        let settled = false
        const done = runBootTask('migrate', async () => {
            calls++
            if (calls < 3) throw new Error('boom')
        }, { fatal: true })
        void done.then(() => {
            settled = true
        })

        await vi.advanceTimersByTimeAsync(0)
        expect(calls).toBe(1)
        expect(bootState()).toEqual({ ready: false, pending: ['migrate'], failed: { migrate: 'failed' } })

        await vi.advanceTimersByTimeAsync(1_000)
        expect(calls).toBe(2)
        await vi.advanceTimersByTimeAsync(1_999)
        expect(calls).toBe(2)
        expect(settled).toBe(false)

        await vi.advanceTimersByTimeAsync(1)
        await done
        expect(calls).toBe(3)
        expect(bootState()).toEqual({ ready: true, pending: [], failed: {} })
    })

    it('caps the retry delay', async () => {
        vi.useFakeTimers()
        const { runBootTask } = await freshModule()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        let calls = 0
        void runBootTask('migrate', async () => {
            calls++
            throw new Error('boom')
        }, { fatal: true })
        // 1 + 2 + 4 + 8 + 16 seconds, then every 30 seconds.
        await vi.advanceTimersByTimeAsync(31_000)
        expect(calls).toBe(6)
        await vi.advanceTimersByTimeAsync(29_999)
        expect(calls).toBe(6)
        await vi.advanceTimersByTimeAsync(1)
        expect(calls).toBe(7)
    })

    it('only logs a non-fatal failure', async () => {
        const { runBootTask, bootState } = await freshModule()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await runBootTask('sync', fail)
        expect(bootState().ready).toBe(true)
    })

    it('afterBootTask waits for the named task and resolves at once for an unknown one', async () => {
        const { runBootTask, afterBootTask } = await freshModule()
        const order: string[] = []
        const gate = deferred()
        void runBootTask('migrate', async () => {
            await gate.promise
            order.push('migrate')
        })
        const dependent = afterBootTask('migrate').then(() => {
            order.push('sync')
        })
        await afterBootTask('never-started')
        expect(order).toEqual([])
        gate.resolve()
        await dependent
        expect(order).toEqual(['migrate', 'sync'])
    })
})
