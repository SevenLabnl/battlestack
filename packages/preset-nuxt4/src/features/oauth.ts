import { CLIError, ErrorCode, readManifest, STAGE, type EnvVar, type Feature, type RunContext } from '@battlestack/core'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig } from '../utils/nuxt-config.js'
import { versionBelow } from './auth.js'

const ID = 'nuxt4:oauth'
/** First `nuxt4:auth` version with the hooks the OpenID Connect sign-in listens to. */
export const AUTH_HOOKS_VERSION = '1.12.0'

/** Social sign-in (GitHub, Google) and single sign-on through an OpenID Connect provider. */
export const oauthFeature: Feature = {
    id: ID,
    version: '1.1.0',
    label: 'OAuth & SSO (GitHub, Google, OpenID Connect)',
    description: 'Sign-in via GitHub, Google or an OpenID Connect provider such as Authentik, with roles from provider groups.',
    frameworks: ['nuxt4'],
    stage: STAGE.AUTH_EXTRAS,
    requires: ['nuxt4:auth'],
    failureIsNonFatal: true,

    collectDeps() {
        return { prod: ['jose@^6.2.0'] }
    },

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
                description: 'Link a first sign-in to an existing local account with the same email. Only when no provider lets users change their email.',
            },
            {
                key: 'NUXT_SSO_ISSUER',
                example: 'https://auth.example.com/application/o/my-app/',
                group: 'OpenID Connect SSO',
                description: 'Issuer URL of the OpenID Connect provider (its discovery document lives below it).',
            },
            { key: 'NUXT_SSO_CLIENT_ID', example: 'replace-me', group: 'OpenID Connect SSO' },
            { key: 'NUXT_SSO_CLIENT_SECRET', example: 'replace-me', group: 'OpenID Connect SSO', secret: true },
            {
                key: 'NUXT_SSO_REDIRECT_URL',
                example: 'http://localhost:3000/api/auth/sso/callback',
                group: 'OpenID Connect SSO',
                description: 'Registered at the provider as an authorization redirect URI.',
            },
            {
                key: 'NUXT_SSO_ROLE_MAP',
                example: 'my-app-admins=admin,my-app-users=user',
                group: 'OpenID Connect SSO',
                description: 'Ordered group=role rules; the first group the user has decides the role, no match means no access.',
            },
            {
                key: 'NUXT_PUBLIC_SSO_ENABLED',
                value: 'false',
                group: 'OpenID Connect SSO',
                description: 'Shows the SSO button on /login. Set to true once the values above are filled in.',
            },
        ]
    },

    collectDocs() {
        return [
            {
                heading: 'OAuth & SSO',
                body: [
                    'Sign-in via GitHub or Google. Set the four `OAUTH_<provider>_CLIENT_{ID,SECRET}` vars in `.env` after creating OAuth apps in each provider\'s console. The redirect URI is `<NUXT_PUBLIC_APP_URL>/api/auth/oauth/<provider>`. Disable a provider button without removing the feature: set `runtimeConfig.public.oauthProviders.<provider> = false` in `nuxt.config.ts`.',
                    '',
                    'Accounts: a first sign-in creates a local `users` row with `passwordHash: \'\'` (no password login possible); later sign-ins find it through the provider link. If a local account with the same email already exists, sign-in is refused (`email_in_use`) unless `NUXT_OAUTH_LINK_BY_EMAIL=true`. Turn that on only if no provider lets users set an email they do not own: Authentik\'s default email mapping, for one, always sends `email_verified: true` and users can change their email there.',
                    '',
                    '### Single sign-on (OpenID Connect)',
                    '',
                    'Sign-in through an OpenID Connect provider such as Authentik, Keycloak or Zitadel: authorization code flow with PKCE (S256), `state` and `nonce`, ID token verified against the provider\'s keys. Off until `NUXT_SSO_ISSUER`, `NUXT_SSO_CLIENT_ID`, `NUXT_SSO_CLIENT_SECRET` and `NUXT_SSO_REDIRECT_URL` are set; `NUXT_PUBLIC_SSO_ENABLED=true` shows the button, `NUXT_PUBLIC_SSO_LABEL` names it.',
                    '',
                    'Provider setup (Authentik as example), one OAuth2/OpenID provider and application per environment (a provider has one back-channel logout URI):',
                    '- Client type confidential, with a signing key (asymmetric ID tokens).',
                    '- Redirect URIs, strict: `<app url>/api/auth/sso/callback` (authorization) and `<app url>/login` (logout).',
                    '- Logout URI `<app url>/api/auth/sso/backchannel-logout`, method back-channel.',
                    '- Scopes `openid`, `email`, `profile` (carries `groups`) and `offline_access` (refresh token for the re-check).',
                    '- Bind the groups named in `NUXT_SSO_ROLE_MAP` to the application.',
                    '',
                    'Behaviour:',
                    '- Roles come from `NUXT_SSO_ROLE_MAP` at every sign-in and every re-check (`NUXT_SSO_REVALIDATE_MINUTES`, default 15) through the refresh token. A user without a mapped group is refused or signed out.',
                    '- An account with an SSO identity is SSO-only: its password is cleared, its other sessions end, and every other way to sign in is refused.',
                    '- Logging out in the app ends the provider session too (end-session endpoint, back to `NUXT_SSO_POST_LOGOUT_REDIRECT_URL`, default `/login`). Logging out at the provider ends the app session through back-channel logout.',
                    '- The provider tokens are stored sealed with a key derived from `NUXT_SSO_CLIENT_SECRET`; rotating the secret signs SSO users out at their next re-check.',
                    '- The app\'s own two-factor step is skipped after SSO; enforce MFA at the provider.',
                    '',
                    'Tables `oauth_accounts`, `sso_identities`, `sso_logins` and `sso_logout_tokens`: run `battlestack db:generate` after adding or updating the feature and commit the migration.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await assertAuthHooks(ctx)
        await emitTemplate(ctx, ID, import.meta.url, 'oauth')
        await configure(ctx.projectDir)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, ID, import.meta.url, 'oauth', prev)
        await configure(ctx.projectDir)
        return result
    },
}

/** `battlestack add` does not update `nuxt4:auth`; without its hooks SSO accounts would not be SSO-only. */
async function assertAuthHooks(ctx: RunContext): Promise<void> {
    const manifest = await readManifest(ctx.projectDir, ctx.registries)
    if (!manifest) return
    const authId = ctx.registries.features.get('nuxt4:auth').fqid
    const auth = manifest.features.find((f) => f.id === authId)
    if (auth && versionBelow(auth.version, AUTH_HOOKS_VERSION)) {
        throw new CLIError(
            ErrorCode.UNSUPPORTED_FEATURE,
            `${ID} needs nuxt4:auth ${AUTH_HOOKS_VERSION} or later (this project has ${auth.version}). Run \`battlestack pull\` first, then add it again.`,
        )
    }
}

async function configure(projectDir: string): Promise<void> {
    await patchNuxtConfig(projectDir, (c) => {
        c.mergeRuntimeConfig({
            oauth: { linkByEmail: false },
            sso: {
                issuer: '',
                clientId: '',
                clientSecret: '',
                redirectUrl: '',
                postLogoutRedirectUrl: '',
                scopes: 'openid email profile offline_access',
                roleMap: '',
                revalidateMinutes: 15,
            },
        })
        c.mergeRuntimePublic({
            oauthProviders: { github: true, google: true },
            sso: { enabled: false, label: '' },
        })
    })
}
