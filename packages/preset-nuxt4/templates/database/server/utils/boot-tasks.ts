/**
 * Boot work this replica must finish before it takes traffic. Nitro calls plugins without
 * awaiting them and starts listening at once, so `/api/health/ready` reads this instead.
 */

interface BootTaskOptions {
    /** A failure is retried with backoff until it succeeds, and readiness fails meanwhile, instead of only being logged. */
    fatal?: boolean
}

const RETRY_BASE_MS = 1_000
const RETRY_MAX_MS = 30_000

const pending = new Set<string>()
const failed = new Map<string, string>()
const settled = new Map<string, Promise<void>>()

/**
 * Runs `work` as a named boot task. Call it synchronously from a plugin body, so a later plugin's
 * `afterBootTask` finds it. Never rejects: a failure is logged and, if `fatal`, recorded and retried,
 * so a database that is briefly unreachable at boot does not leave the pod unready for good.
 */
export function runBootTask(
    name: string,
    work: () => Promise<void>,
    options: BootTaskOptions = {},
): Promise<void> {
    pending.add(name)
    const done = (async () => {
        for (let attempt = 0; ; attempt++) {
            try {
                await work()
                failed.delete(name)
                break
            } catch (err) {
                if (!options.fatal) {
                    console.error(`[boot] ${name} failed:`, err)
                    break
                }
                const delayMs = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS)
                console.error(`[boot] ${name} failed, retrying in ${delayMs}ms:`, err)
                // Health endpoints return this map publicly; the error itself is only logged above.
                failed.set(name, 'failed')
                await sleep(delayMs)
            }
        }
        pending.delete(name)
    })()
    settled.set(name, done)
    return done
}

/** Resolves once the named task has settled, or immediately if it was never started. */
export function afterBootTask(name: string): Promise<void> {
    return settled.get(name) ?? Promise.resolve()
}

export interface BootState {
    ready: boolean
    pending: string[]
    failed: Record<string, string>
}

export function bootState(): BootState {
    return {
        ready: pending.size === 0 && failed.size === 0,
        pending: [...pending],
        failed: Object.fromEntries(failed),
    }
}

function sleep(ms: number): Promise<void> {
    // Unref'd so a pending retry never holds up shutdown.
    return new Promise((resolve) => setTimeout(resolve, ms).unref())
}
