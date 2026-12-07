import { CLIError, ErrorCode, readManifest, STAGE, type EnvVar, type Feature, type RunContext } from '@battlestack/core'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig } from '../utils/nuxt-config.js'
import { versionBelow } from './auth.js'

const ID = 'nuxt4:authentik'
/** First `nuxt4:auth` version with the `auth:password-login` and `auth:logout` hooks and the login button. */
export const AUTH_HOOKS_VERSION = '1.12.0'

/** Single sign-on through Authentik (OpenID Connect), next to password login. Off until the `NUXT_SSO_*` vars are set. */
export const authentikFeature: Feature = {
    id: ID,
    version: '1.0.0',
    label: 'Authentik SSO (OpenID Connect)',
    description: 'Sign-in through an Authentik instance, with roles from Authentik groups and logout in both directions.',
    frameworks: ['nuxt4'],
    stage: STAGE.AUTH_EXTRAS,
    requires: ['nuxt4:auth'],

    collectDeps() {
        return { prod: ['jose@^6.2.0'] }
    },

    collectEnv(): EnvVar[] {
        return [
            {
                key: 'NUXT_SSO_ISSUER',
                example: 'https://auth.example.com/application/o/my-app/',
                group: 'Authentik SSO',
                description: 'Issuer URL of the Authentik provider (its OpenID configuration lives below it).',
            },
            { key: 'NUXT_SSO_CLIENT_ID', example: 'replace-me', group: 'Authentik SSO' },
            { key: 'NUXT_SSO_CLIENT_SECRET', example: 'replace-me', group: 'Authentik SSO', secret: true },
            {
                key: 'NUXT_SSO_REDIRECT_URL',
                example: 'http://localhost:3000/api/auth/sso/callback',
                group: 'Authentik SSO',
                description: 'Registered at the provider as an authorization redirect URI.',
            },
            {
                key: 'NUXT_SSO_ROLE_MAP',
                example: 'my-app-admins=admin,my-app-users=user',
                group: 'Authentik SSO',
                description: 'Ordered group=role rules; the first group the user has decides the role, no match means no access.',
            },
            {
                key: 'NUXT_SSO_LINK_BY_EMAIL',
                value: 'false',
                group: 'Authentik SSO',
                description: 'Link a first SSO sign-in to an existing local account with the same email. Only when users cannot change their email in Authentik.',
            },
            {
                key: 'NUXT_PUBLIC_SSO_ENABLED',
                value: 'false',
                group: 'Authentik SSO',
                description: 'Shows the sign-in button on /login. Set to true once the values above are filled in.',
            },
        ]
    },

    collectDocs() {
        return [
            {
                heading: 'Authentik SSO',
                body: [
                    'Sign-in through Authentik with OpenID Connect: authorization code flow with PKCE (S256), `state` and `nonce`, ID token verified against the provider\'s keys. Off until `NUXT_SSO_ISSUER`, `NUXT_SSO_CLIENT_ID`, `NUXT_SSO_CLIENT_SECRET` and `NUXT_SSO_REDIRECT_URL` are set; `NUXT_PUBLIC_SSO_ENABLED=true` shows the button, `NUXT_PUBLIC_SSO_LABEL` names it.',
                    '',
                    'Authentik setup, one OAuth2/OpenID provider and application per environment (a provider has one back-channel logout URI):',
                    '- Client type confidential, with a signing key (asymmetric ID tokens).',
                    '- Redirect URIs, strict: `<app url>/api/auth/sso/callback` (authorization) and `<app url>/login` (logout).',
                    '- Logout URI `<app url>/api/auth/sso/backchannel-logout`, method back-channel.',
                    '- Scopes `openid`, `email`, `profile` (carries `groups`) and `offline_access` (refresh token for the re-check).',
                    '- Bind the groups named in `NUXT_SSO_ROLE_MAP` to the application.',
                    '',
                    'Behaviour:',
                    '- Roles come from `NUXT_SSO_ROLE_MAP` at every sign-in and every re-check (`NUXT_SSO_REVALIDATE_MINUTES`, default 15) through the refresh token. A user without a mapped group is refused or signed out.',
                    '- The first sign-in creates a passwordless account. If a local account with the same email exists, sign-in is refused (`account_conflict`) unless `NUXT_SSO_LINK_BY_EMAIL=true`; then it links to that account. Turn that on only if users cannot change their own email in Authentik (remove the email field from the user settings flow): Authentik\'s default email mapping always sends `email_verified: true`, so otherwise anyone can claim a local account.',
                    '- A linked account is SSO-only: its password is cleared, its other sessions end, and password login is refused.',
                    '- Logging out in the app ends the Authentik session too (end-session endpoint, back to `NUXT_SSO_POST_LOGOUT_REDIRECT_URL`, default `/login`). Logging out in Authentik ends the app session through back-channel logout.',
                    '- The provider tokens are stored sealed with a key derived from `NUXT_SSO_CLIENT_SECRET`; rotating the secret signs SSO users out at their next re-check.',
                    '- The app\'s own two-factor step is skipped after SSO; enforce MFA in Authentik.',
                    '',
                    'Tables `sso_identities`, `sso_logins` and `sso_logout_tokens`: run `battlestack db:generate` after adding the feature and commit the migration.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await assertAuthHooks(ctx)
        await emitTemplate(ctx, ID, import.meta.url, 'authentik')
        await configure(ctx.projectDir)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, ID, import.meta.url, 'authentik', prev)
        await configure(ctx.projectDir)
        return result
    },
}

/** `battlestack add` does not update `nuxt4:auth`; without its hooks the button and the logout redirect never appear. */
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
            sso: {
                issuer: '',
                clientId: '',
                clientSecret: '',
                redirectUrl: '',
                postLogoutRedirectUrl: '',
                scopes: 'openid email profile offline_access',
                roleMap: '',
                revalidateMinutes: 15,
                    linkByEmail: false,
            },
        })
        c.mergeRuntimePublic({ sso: { enabled: false, label: '' } })
    })
}
