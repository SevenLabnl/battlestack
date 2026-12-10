import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig, unsetRuntimePublicFlags } from '../utils/nuxt-config.js'
import type { EnvVar } from '@battlestack/core'
import type { Feature } from '@battlestack/core'
import { STAGE, updateLedger } from '@battlestack/core'
import { versionBelow } from './auth.js'

/** First version that no longer links a GitHub or Google sign-in to an existing account by email. */
export const OAUTH_NO_EMAIL_LINK_SINCE = '1.1.0'

/** GitHub + Google OAuth via `nuxt-auth-utils`. */
export const oauthFeature: Feature = {
    id: 'nuxt4:oauth',
    version: '1.1.1',
    label: 'OAuth (GitHub + Google)',
    description: 'Social sign-in via GitHub and Google OAuth apps.',
    frameworks: ['nuxt4'],
    stage: STAGE.AUTH_EXTRAS,
    requires: ['nuxt4:auth'],
    failureIsNonFatal: true,

    collectEnv(): EnvVar[] {
        return [
            {
                key: 'OAUTH_GITHUB_CLIENT_ID',
                example: 'replace-me',
                group: 'OAuth',
                description: 'GitHub OAuth App client id (https://github.com/settings/developers).',
            },
            {
                key: 'OAUTH_GITHUB_CLIENT_SECRET',
                example: 'replace-me',
                group: 'OAuth',
                secret: true,
            },
            {
                key: 'OAUTH_GOOGLE_CLIENT_ID',
                example: 'replace-me',
                group: 'OAuth',
                description: 'Google OAuth client id (https://console.cloud.google.com/apis/credentials).',
            },
            {
                key: 'OAUTH_GOOGLE_CLIENT_SECRET',
                example: 'replace-me',
                group: 'OAuth',
                secret: true,
            },
            {
                key: 'NUXT_OAUTH_LINK_BY_EMAIL',
                value: 'false',
                group: 'OAuth',
                description: 'Link a first GitHub or Google sign-in to an existing local account with the same verified email.',
            },
        ]
    },

    collectDocs() {
        return [
            {
                heading: 'OAuth (GitHub + Google)',
                body: [
                    'Sign-in via GitHub or Google. Set the four `OAUTH_<provider>_CLIENT_{ID,SECRET}` vars in `.env` after creating OAuth apps in each provider\'s console. The redirect URI is `<NUXT_PUBLIC_APP_URL>/api/auth/oauth/<provider>`.',
                    '',
                    'First sign-in creates a local `users` row with `passwordHash: \'\'` (a sentinel: no password login possible). Subsequent OAuth sign-ins from the same account hit the existing row via the `(provider, providerUserId)` link. If a local account with the same email already exists, sign-in is refused (`email_in_use`) unless `NUXT_OAUTH_LINK_BY_EMAIL=true`; even then only a verified provider email links. A first sign-in with an email the provider has not verified is refused (`email_unverified`), except GitHub\'s noreply address for an account without a public email. Emails are stored lowercased.',
                    '',
                    'Disable a provider button without removing the feature: edit `nuxt.config.ts` and set `runtimeConfig.public.oauthProviders.<provider> = false`.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await emitTemplate(ctx, 'nuxt4:oauth', import.meta.url, 'oauth')
        await flagOauthEnabled(ctx.projectDir)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, 'nuxt4:oauth', import.meta.url, 'oauth', prev)
        await flagOauthEnabled(ctx.projectDir)
        if (prev && versionBelow(prev.version, OAUTH_NO_EMAIL_LINK_SINCE)) {
            updateLedger(ctx).suggestions.push(
                'GitHub and Google sign-in no longer link to an existing local account with the same email, and no longer '
                + 'create an account from an email the provider has not verified. A first sign-in with the email of a local '
                + 'account now ends on `/login?oauth_error=email_in_use`. To keep linking, set `NUXT_OAUTH_LINK_BY_EMAIL=true` '
                + 'in `.env` and in every deployed environment; only a verified provider email links.',
            )
        }
        return result
    },

    async remove(ctx) {
        await unsetRuntimePublicFlags(ctx.projectDir, ['oauthProviders'])
    },
}

async function flagOauthEnabled(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) =>
        c
            .mergeRuntimeConfig({ oauth: { linkByEmail: false } })
            .mergeRuntimePublic({ oauthProviders: { github: true, google: true } }),
    )
}
