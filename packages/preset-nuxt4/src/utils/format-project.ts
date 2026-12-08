import { type RunContext } from '@battlestack/core/types/run-context.js'
import { type PackageManager } from '@battlestack/core/types/package-manager.js'
import { run } from '@battlestack/core/utils/run.js'
import * as ui from '@battlestack/tui/ui.js'

/** Runs `eslint . --fix` from the orchestrator's `PostRunFormatter` and from `pull`. */
export async function formatProject(ctx: RunContext): Promise<void> {
    if (ctx.state.skipInstall) return
    if (ctx.dryRun) return
    const pm = String(ctx.state.packageManager ?? 'pnpm') as PackageManager
    try {
        await run(pm, eslintFixArgs(pm), { cwd: ctx.projectDir, inherit: ctx.debug })
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        ui.warn(`eslint --fix failed (non-fatal): ${msg}`)
        ctx.state['format:error'] = msg
    }
}

function eslintFixArgs(pm: PackageManager): string[] {
    switch (pm) {
        case 'pnpm':
            return ['exec', 'eslint', '.', '--fix', '--no-warn-ignored']
        case 'bun':
            return ['x', 'eslint', '.', '--fix', '--no-warn-ignored']
        case 'npm':
            return ['exec', '--', 'eslint', '.', '--fix', '--no-warn-ignored']
    }
}
