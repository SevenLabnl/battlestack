import { STAGE } from '@battlestack/core/constants/stages.js'
import { isFeatureEnabled } from '@battlestack/core/run-context.js'
import { type Feature } from '@battlestack/core/types/feature.js'
import { templatesDir, updateFromTemplateDirs } from '@battlestack/core/utils/templates.js'
import { emitTemplate } from '../utils/emit-template.js'
import { patchNuxtConfig } from '../utils/nuxt-config.js'

/** @nuxtjs/i18n with per-locale namespace JSONs under `i18n/locales/<lang>/<ns>.json`. */
export const i18nFeature: Feature = {
    id: 'nuxt4:i18n',
    version: '1.1.3',
    label: 'i18n (Dutch + English)',
    frameworks: ['nuxt4'],
    stage: STAGE.I18N,

    collectModules() {
        return ['@nuxtjs/i18n']
    },

    collectDocs() {
        return [
            {
                heading: 'i18n namespaces',
                body: [
                    'Every `i18n/locales/<code>/<name>.json` is a namespace, registered automatically by',
                    '`modules/i18n-auto-namespaces/index.ts`. Adding a namespace means adding the file; there',
                    'is no list to update, and none of it is declared in `nuxt.config.ts`.',
                    '',
                    'Registration goes through the `i18n:registerModule` hook, which is not wired into',
                    '@nuxtjs/i18n\'s Vite HMR. Editing a namespace JSON therefore **restarts** the dev server',
                    'instead of hot-reloading; until it comes back the page shows raw keys.',
                ].join('\n'),
                targets: ['agents'],
            },
        ]
    },

    async execute(ctx) {
        await emitTemplate(ctx, 'nuxt4:i18n', import.meta.url, 'i18n')
        if (isFeatureEnabled(ctx, 'nuxt4:auth')) {
            await emitTemplate(ctx, 'nuxt4:i18n', import.meta.url, 'i18n-auth')
        }
        await registerI18nConfig(ctx.projectDir)
    },

    async update(ctx, prev) {
        const subtrees = isFeatureEnabled(ctx, 'nuxt4:auth')
            ? ['i18n', 'i18n-auth']
            : ['i18n']
        // Two levels up, mirroring ../utils/emit-template.js.
        const srcDirs = subtrees.map((name) =>
            templatesDir(import.meta.url, '..', '..', 'templates', name),
        )
        const report = await updateFromTemplateDirs(ctx, 'nuxt4:i18n', srcDirs, prev)
        await registerI18nConfig(ctx.projectDir)
        return report
    },
}

/** Wires @nuxtjs/i18n into nuxt.config. Idempotent. */
async function registerI18nConfig(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => {
        c.mutate((config) => {
            config.i18n ||= {}
            config.i18n.defaultLocale = 'nl'
            config.i18n.strategy = 'no_prefix'
            // langDir is left unset, which skips the per-locale `file`/`files` checks.
            config.i18n.detectBrowserLanguage = {
                useCookie: true,
                cookieKey: 'i18n_locale',
                redirectOn: 'root',
                fallbackLocale: 'en',
            }
            config.i18n.locales ||= []
            const locales = config.i18n.locales as Array<Record<string, unknown>>
            for (const { code, language } of [
                { code: 'en', language: 'en-US' },
                { code: 'nl', language: 'nl-NL' },
            ]) {
                const entry = locales.find((l) => l.code === code)
                if (!entry) {
                    // The complete object is pushed at once: magicast snapshots plain objects.
                    locales.push({ code, language })
                    continue
                }
                entry.language = language
                if ('file' in entry) delete entry.file
                if ('files' in entry) delete entry.files
            }
            if ('langDir' in config.i18n) delete config.i18n.langDir
        })
    })
}
