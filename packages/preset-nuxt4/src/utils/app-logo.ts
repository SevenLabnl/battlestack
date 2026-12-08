import path from 'node:path'
import { access, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { hashFile, isFeatureEnabled, ownedAnywhere, rebaselineRecordedFile, recordFile, type RunContext } from '@battlestack/core'
import { applyMarkerBlock } from './marker-block.js'

const LANDING_SHELL_ID = 'nuxt4:landing-shell'
const REL = 'app/components/AppLogo.vue'
const TEMPLATE = fileURLToPath(new URL(`../../templates/landing-shell/${REL}`, import.meta.url))

/**
 * Writes `nuxt4:landing-shell`'s `<AppLogo>`: `<BsLogo>` with the theme, the app name without it.
 *
 * Also called by `nuxt4:battlestack-theme`, because `battlestack add` runs only the added
 * feature. A copy it never recorded, or one that drifted from its recorded hash, belongs to the
 * project and is left alone.
 */
export async function applyAppLogoVariant(ctx: RunContext): Promise<void> {
    if (!isFeatureEnabled(ctx, LANDING_SHELL_ID)) return
    if (ctx.state.overwrite !== true && ownedAnywhere(ctx).has(REL)) return
    const file = path.join(ctx.projectDir, REL)
    // Not emitted yet: on a scaffold the theme can run before the shell.
    if (!(await access(file).then(() => true, () => false))) return
    const recorded = (ctx.state[`files:${LANDING_SHELL_ID}`] as Record<string, string> | undefined) ?? {}
    const prevHash = recorded[path.join(REL)]
    if (prevHash === undefined || (await hashFile(file)) !== prevHash) return

    const themed = isFeatureEnabled(ctx, 'nuxt4:battlestack-theme')
    let content = await readFile(TEMPLATE, 'utf8')
    content = applyMarkerBlock(content, 'theme-logo', themed)
    content = applyMarkerBlock(content, 'app-name-logo', !themed)
    await writeFile(file, content, 'utf8')

    const hash = await hashFile(file)
    recordFile(ctx, LANDING_SHELL_ID, path.join(REL), hash)
    rebaselineRecordedFile(ctx, REL, hash)
}
