import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashFile, updateLedger, type InstalledFeatureRecord, type RunContext } from '@battlestack/core'

import { nuxtUiFeature } from '../src/features/nuxt-ui.js'
import { landingShellFeature } from '../src/features/landing-shell.js'
import { applyAppLogoVariant } from '../src/utils/app-logo.js'
import { mockRunContext } from './test-utils.js'

const FEATURE_ID = 'nuxt4:landing-shell'

// The rels both templates ship: landing-shell overwrites nuxt-ui's copies on scaffold.
const SHARED_RELS = [
    'app/app.vue',
    'app/app.config.ts',
    'app/layouts/default.vue',
    'app/pages/index.vue',
]

const templatesRoot = fileURLToPath(new URL('../templates', import.meta.url))

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-landing-shell-test-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n', 'utf8')
    // The state `nuxt4:nuxt-ui` leaves behind, straight from its real template so this
    // suite breaks when that template drifts instead of silently testing a stale copy.
    for (const rel of SHARED_RELS) {
        const dest = path.join(projectDir, rel)
        await mkdir(path.dirname(dest), { recursive: true })
        const content = await readFile(path.join(templatesRoot, 'nuxt-ui', rel), 'utf8')
        await writeFile(dest, content, 'utf8')
    }
})

afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function ctx(): RunContext {
    return mockRunContext({
        projectDir,
        enabledFeatures: new Set([FEATURE_ID, 'nuxt4:nuxt-ui']),
        state: { packageManager: 'pnpm' },
    })
}

describe('landingShellFeature: overwritten files stay in baseline', () => {
    /**
     * Landing-shell's template deliberately overwrites four files `nuxt4:nuxt-ui`
     * emitted and recorded (and then string-patches `default.vue` again for the auth
     * variant). Without moving nuxt-ui's baselines to the new bytes, every fresh
     * scaffold gets four permanent "drifted" entries in `doctor` and staged
     * `.new`/`.patch` conflicts on every `pull` — verified here through
     * `nuxt4:nuxt-ui`'s real update path.
     */
    it('re-baselines nuxt-ui\'s recorded hashes for the shared app-shell files', async () => {
        const runCtx = ctx()
        // What `nuxt4:nuxt-ui` recorded at scaffold time, before landing-shell ran.
        // Platform-separated, exactly as the emit path records them (`app\...` on Windows).
        const nuxtUiFiles: Record<string, string> = {}
        for (const rel of SHARED_RELS) {
            nuxtUiFiles[path.join(rel)] = await hashFile(path.join(projectDir, rel))
        }
        runCtx.state['files:nuxt4:nuxt-ui'] = nuxtUiFiles

        await landingShellFeature.execute(runCtx)

        const recorded = runCtx.state['files:nuxt4:nuxt-ui'] as Record<string, string>
        for (const rel of SHARED_RELS) {
            expect(recorded[path.join(rel)], rel).toBe(await hashFile(path.join(projectDir, rel)))
        }

        // The proof that matters: nuxt-ui's own update sees no drift on the next pull.
        const prev: InstalledFeatureRecord = {
            id: 'nuxt4:nuxt-ui',
            version: nuxtUiFeature.version,
            files: { ...recorded },
        }
        const report = await nuxtUiFeature.update!(ctx(), prev)
        expect(report.skipped).toEqual([])
    })
})

describe('landingShellFeature: the header actions slot on an existing project', () => {
    const LAYOUT = 'app/layouts/default.vue'
    const OLD_LAYOUT = '<template>\n    <UHeader>\n        <UNavigationMenu :items="nav" />\n    </UHeader>\n</template>\n'

    async function pullFrom(version: string, layout: string): Promise<string[]> {
        await writeFile(path.join(projectDir, LAYOUT), layout, 'utf8')
        // Structural, so the project owns the layout and pull leaves it alone.
        const prev: InstalledFeatureRecord = { id: FEATURE_ID, version, files: {}, ownedByUser: [LAYOUT] }
        const c = ctx()
        await landingShellFeature.update!(c, prev)
        expect(await readFile(path.join(projectDir, LAYOUT), 'utf8')).toBe(layout)
        return updateLedger(c).suggestions
    }

    it('lists the step to add it, once, on the pull that brings it in', async () => {
        const actions = await pullFrom('1.4.2', OLD_LAYOUT)
        expect(actions).toHaveLength(1)
        expect(actions[0]).toContain('<div id="header-actions" class="contents" />')
    })

    it.each([
        ['the layout already has it', '1.4.2', OLD_LAYOUT.replace('</UHeader>', '<div id="header-actions" class="contents" />\n    </UHeader>')],
        ['the project is past that version', '1.4.3', OLD_LAYOUT],
    ])('lists nothing when %s', async (_, version, layout) => {
        expect(await pullFrom(version, layout)).toHaveLength(0)
    })
})

describe('landingShellFeature: AppLogo', () => {
    const APP_LOGO = 'app/components/AppLogo.vue'
    const THEME_ID = 'nuxt4:battlestack-theme'
    const read = (rel: string): Promise<string> => readFile(path.join(projectDir, rel), 'utf8')

    function themedCtx(): RunContext {
        const c = ctx()
        c.enabledFeatures.add(THEME_ID)
        return c
    }

    it('renders the app name without the theme', async () => {
        await landingShellFeature.execute(ctx())
        const logo = await read(APP_LOGO)
        expect(logo).toContain('$config.public.appName')
        expect(logo).not.toContain('BsLogo')
        expect(logo).not.toContain('battlestack:')
    })

    it('renders <BsLogo> with the theme', async () => {
        await landingShellFeature.execute(themedCtx())
        const logo = await read(APP_LOGO)
        expect(logo).toContain('<BsLogo ')
        expect(logo).not.toContain('$config')
        expect(logo).not.toContain('battlestack:')
    })

    it('records the written bytes, so the next update sees no drift', async () => {
        const runCtx = themedCtx()
        await landingShellFeature.execute(runCtx)
        const prev: InstalledFeatureRecord = {
            id: FEATURE_ID,
            version: landingShellFeature.version,
            files: { ...(runCtx.state[`files:${FEATURE_ID}`] as Record<string, string>) },
        }
        const report = await landingShellFeature.update!(themedCtx(), prev)
        expect(report.skipped).toEqual([])
        await expect(read(APP_LOGO)).resolves.toContain('<BsLogo ')
    })

    // `battlestack add` runs only the added feature, so the theme has to switch the logo itself.
    it('switches to <BsLogo> when the theme is added later', async () => {
        const runCtx = ctx()
        await landingShellFeature.execute(runCtx)
        runCtx.enabledFeatures.add(THEME_ID)
        await applyAppLogoVariant(runCtx)
        await expect(read(APP_LOGO)).resolves.toContain('<BsLogo ')
        const recorded = runCtx.state[`files:${FEATURE_ID}`] as Record<string, string>
        expect(recorded[path.join(APP_LOGO)]).toBe(await hashFile(path.join(projectDir, APP_LOGO)))
    })

    it('leaves a project-edited AppLogo alone', async () => {
        const runCtx = ctx()
        await landingShellFeature.execute(runCtx)
        await writeFile(path.join(projectDir, APP_LOGO), '<template><img src="/client.svg" alt="Client" /></template>\n', 'utf8')
        runCtx.enabledFeatures.add(THEME_ID)
        await applyAppLogoVariant(runCtx)
        await expect(read(APP_LOGO)).resolves.toContain('client.svg')
    })

    it('leaves the project\'s own AppLogo alone on the pull that first ships one', async () => {
        const own = '<template><span>Own logo</span></template>\n'
        await mkdir(path.join(projectDir, 'app/components'), { recursive: true })
        await writeFile(path.join(projectDir, APP_LOGO), own, 'utf8')
        const prev: InstalledFeatureRecord = { id: FEATURE_ID, version: '1.4.3', files: {} }
        const runCtx = themedCtx()
        await landingShellFeature.update!(runCtx, prev)
        await expect(read(APP_LOGO)).resolves.toBe(own)
        const recorded = (runCtx.state[`files:${FEATURE_ID}`] ?? {}) as Record<string, string>
        expect(recorded[path.join(APP_LOGO)]).toBeUndefined()
    })
})
