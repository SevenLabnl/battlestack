import { STAGE } from '@battlestack/core/constants/stages.js'
import { isFeatureEnabled } from '@battlestack/core/run-context.js'
import { ownedAnywhere } from '@battlestack/core/utils/templates.js'
import { type Feature } from '@battlestack/core/types/feature.js'
import { type RunContext } from '@battlestack/core/types/run-context.js'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { importThemeCss } from './battlestack-theme.js'
import { patchNuxtConfig } from '../utils/nuxt-config.js'

/** Nuxt UI v4 + Tailwind v4. Registers `@nuxt/ui` module and wires `assets/css/main.css`. */
export const nuxtUiFeature: Feature = {
    id: 'nuxt4:nuxt-ui',
    version: '1.2.5',
    label: 'Nuxt UI v4 + Tailwind v4',
    frameworks: ['nuxt4'],
    stage: STAGE.STYLING,

    collectModules() {
        return ['@nuxt/ui']
    },

    collectDocs() {
        return [
            {
                heading: 'Nuxt UI design tokens',
                body: [
                    'Component color aliases (`primary`, `secondary`, `neutral`, etc.) live in `app/app.config.ts` under `ui.colors`. This is the runtime-overridable variant: change a value and every component using that alias updates without rebuild.',
                    '',
                    'Tailwind utilities + design CSS variables come from `app/assets/css/main.css` (`@import "tailwindcss"` + `@import "@nuxt/ui"`). Token overrides (`@theme` ramps, `--ui-*` re-values) are imported after `@nuxt/ui`, so the later declaration wins. This is where `nuxt4:battlestack-theme` splices its `tokens.css` and `brand.css` imports.',
                    '',
                    'Root layout wraps `<UApp>` in `app/app.vue`, which is required for `useToast()`, `<UTooltip>`, and other components that need a portal target.',
                    '',
                    'Document title: `app/app.vue` defines a `titleTemplate` that renders `"<page title> - <app name>"`. Set a per-page title with `useHead({ title: () => t(\'...\') })` (function form keeps it reactive on locale switch); pages without a title fall back to just the app name. The app name comes from `runtimeConfig.public.appName` (defaults to the project name; override with `NUXT_PUBLIC_APP_NAME` or in `nuxt.config.ts`).',
                    '',
                    'Datepicker stays on `@vuepic/vue-datepicker` (`nuxt4:essentials`): the Nuxt UI `<UCalendar>` keyboard semantics + locale support are too thin for our forms.',
                    '',
                    'The 17 `@tiptap/*` entries in `dependencies` look unused because nothing in `app/` imports them, but they are `@nuxt/ui`\'s **required** (non-optional) peer dependencies, written into `package.json` by the `nuxi module add` step at scaffold. Do not prune them: dropping them does not fall back to an auto-installed peer, it leaves `@tiptap/*` uninstalled and the Nuxt UI components built on it unresolvable.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await emitTemplate(ctx, 'nuxt4:nuxt-ui', import.meta.url, 'nuxt-ui')
        await configureNuxtConfig(ctx)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, 'nuxt4:nuxt-ui', import.meta.url, 'nuxt-ui', prev)
        await configureNuxtConfig(ctx)
        // Re-emitting `main.css` drops `nuxt4:battlestack-theme`'s spliced imports; the
        // theme's own update() only runs when the theme itself is bumped, so restore
        // them here (idempotent, and it re-baselines every tracking feature).
        const owned = ctx.state.overwrite === true ? new Set<string>() : ownedAnywhere(ctx)
        if (isFeatureEnabled(ctx, 'nuxt4:battlestack-theme') && !owned.has('app/assets/css/main.css')) await importThemeCss(ctx)
        return result
    },
}

async function configureNuxtConfig(ctx: RunContext): Promise<void> {
    await patchNuxtConfig(ctx.projectDir, (c) => {
        c.addCss('~/assets/css/main.css')
        // Seeds the app name, writing only when absent.
        c.setRuntimePublicDefault('appName', ctx.projectName)
    })
}
