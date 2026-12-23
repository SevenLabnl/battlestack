import { CLIError, ErrorCode, readManifest, STAGE, type EnvVar, type Feature, type RunContext } from '@battlestack/core'
import { emitTemplate, emitTemplateUpdate } from '../utils/emit-template.js'
import { patchNuxtConfig, unsetRuntimePublicFlags } from '../utils/nuxt-config.js'
import { versionBelow } from './auth.js'

const ID = 'nuxt4:oidc'
/** First `nuxt4:auth` version with the hooks the OpenID Connect sign-in listens to. */
export const AUTH_HOOKS_VERSION = '1.12.0'

/** Single sign-on through an OpenID Connect provider such as Authentik, next to password login. */
export const oidcFeature: Feature = {
    id: ID,
    version: '1.2.0',
    label: 'SSO (OpenID Connect)',
    description: 'Single sign-on through an OpenID Connect provider such as Authentik, with roles from provider groups and logout in both directions.',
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
                key: 'NUXT_SSO_LINK_BY_EMAIL',
                value: 'false',
                group: 'OpenID Connect SSO',
                description: 'Link a first SSO sign-in to an existing local account with the same email. Only when users cannot change their own email at the provider.',
            },
            {
                key: 'NUXT_PUBLIC_SSO_ENABLED',
                value: 'false',
                group: 'OpenID Connect SSO',
                description: 'Shows the SSO button on /login. Set to true once the values above are filled in.',
            },
            {
                key: 'NUXT_PUBLIC_SSO_LABEL',
                value: '',
                example: 'Authentik',
                group: 'OpenID Connect SSO',
                description: 'Name on the button ("Sign in with <label>"). Empty shows "SSO".',
            },
            {
                key: 'NUXT_PUBLIC_SSO_AUTO_LOGIN',
                value: 'false',
                group: 'OpenID Connect SSO',
                description: 'Sign visitors in automatically when they are already signed in at the provider. Others still get /login. Needs NUXT_PUBLIC_SSO_ENABLED=true.',
            },
            {
                key: 'NUXT_SSO_POST_LOGOUT_REDIRECT_URL',
                value: '',
                example: 'http://localhost:3000/login',
                group: 'OpenID Connect SSO',
                description: 'Where the provider sends the browser after logout. Empty means `<redirect url origin>/login`.',
            },
            {
                key: 'NUXT_SSO_SCOPES',
                value: '',
                example: 'openid email profile offline_access',
                group: 'OpenID Connect SSO',
                description: 'Empty means `openid email profile offline_access`; `offline_access` gives the refresh token the re-check needs.',
            },
            {
                key: 'NUXT_SSO_REVALIDATE_MINUTES',
                value: '',
                example: '15',
                group: 'OpenID Connect SSO',
                description: 'How often a session is re-checked with the provider. Empty means 15.',
            },
            {
                key: 'NUXT_SSO_MAX_AGE_SECONDS',
                value: '',
                example: '3600',
                group: 'OpenID Connect SSO',
                description: 'Sent as `max_age`: the provider asks for credentials again when its own sign-in is older. Empty or 0 means not sent.',
            },
            {
                key: 'NUXT_SSO_PROMPT',
                value: '',
                example: 'login',
                group: 'OpenID Connect SSO',
                description: 'Sent as `prompt` (`login`, `consent`, `select_account`). `login` asks for credentials on every sign-in. Empty means not sent.',
            },
        ]
    },

    collectDocs() {
        return [
            {
                heading: 'Single sign-on (OpenID Connect)',
                body: [
                    'Sign-in through an OpenID Connect provider such as Authentik, Keycloak or Zitadel: authorization code flow with PKCE (S256), `state` and `nonce`, ID token verified against the provider\'s keys. Off until `NUXT_SSO_ISSUER`, `NUXT_SSO_CLIENT_ID`, `NUXT_SSO_CLIENT_SECRET` and `NUXT_SSO_REDIRECT_URL` are set; `NUXT_PUBLIC_SSO_ENABLED=true` shows the button, `NUXT_PUBLIC_SSO_LABEL` names it.',
                    '',
                    'Provider setup (Authentik as example), one OAuth2/OpenID provider and application per environment (a provider has one back-channel logout URI):',
                    '- Client type confidential, with a signing key (asymmetric ID tokens).',
                    '- Redirect URIs, strict: `<app url>/api/auth/sso/callback` (authorization) and `<app url>/login` (logout).',
                    '- Logout URI `<app url>/api/auth/sso/backchannel-logout`, method back-channel.',
                    '- Scopes `openid`, `email`, `profile` (carries `groups`) and `offline_access` (refresh token for the re-check).',
                    '- The provider must send `email_verified: true`. Authentik\'s default email mapping sends `false`, so sign-in is refused until you use a mapping that confirms addresses; only confirm addresses users cannot change themselves (in Authentik, remove the email field from the user settings flow).',
                    '- Bind the groups named in `NUXT_SSO_ROLE_MAP` to the application.',
                    '',
                    'Behaviour:',
                    '- Accounts: a first sign-in creates a passwordless account. If a local account with the same email exists, sign-in is refused (`email_in_use`) unless `NUXT_SSO_LINK_BY_EMAIL=true`; then it links to that account. Turn that on only if users cannot set an email they do not own at the provider, or anyone could claim a local account.',
                    '- An account with an SSO identity is SSO-only: its password is cleared, its other sessions end, and every other way to sign in is refused.',
                    '- This also holds when the SSO settings are missing or invalid (a relative URL, for example): SSO-linked accounts are then signed out and cannot sign in at all until the settings are fixed, and the server logs `[sso] SSO is off: ...` once. Keep at least one local admin that is not linked to SSO, so a bad deploy cannot lock everyone out.',
                    '- `battlestack login <email>` also works for an SSO-linked account, in `nuxt dev` only.',
                    '- Roles come from `NUXT_SSO_ROLE_MAP` at every sign-in and every re-check (`NUXT_SSO_REVALIDATE_MINUTES`, default 15) through the refresh token. A user without a mapped group is refused or signed out.',
                    '- A re-check the provider refuses ends the session at once. One that gets no answer (provider down, error, no reply within 10 seconds) keeps the session, but the third such re-check in a row ends it, so an active user is signed out within three re-check intervals of an outage (45 minutes by default).',
                    '- Signing out of the app ends the provider session, but an app session that expires does not. On a shared computer the next click on the SSO button can then sign in without credentials. `NUXT_SSO_PROMPT=login` asks for credentials on every sign-in; `NUXT_SSO_MAX_AGE_SECONDS` only when the provider sign-in is older than that, and the sign-in is refused when the ID token\'s `auth_time` shows it is. An invalid value for either turns SSO off like any other invalid setting.',
                    '- `NUXT_PUBLIC_SSO_AUTO_LOGIN=true` skips the login page for visitors who are already signed in at the provider: a signed-out visit to a protected page goes to the provider with `prompt=none` and comes back signed in, on the page they asked for. Without a provider session, or when the provider cannot be reached, `/login` shows as usual. `/login` itself never redirects, so logging out and local accounts keep working. It does nothing while `NUXT_SSO_PROMPT` is set, and it makes signing in without credentials on a shared computer automatic. In Authentik, give the provider an implicit-consent authorization flow; with explicit consent the visitor can end up on `/login`.',
                    '- To open the app signed in from a portal, link to `<app url>/api/auth/sso/login` (in Authentik: the application\'s launch URL). Add `?to=/some/page` to open a specific page. This also works without automatic sign-in, and asks for credentials at the provider when needed.',
                    '- Logging out in the app ends the provider session too (end-session endpoint, back to `NUXT_SSO_POST_LOGOUT_REDIRECT_URL`, default `/login`). Logging out at the provider ends the app session through back-channel logout, but Authentik only sends it while the app holds a valid access token for that session (default 1 hour). Set the provider\'s access token validity at least as long as an app session if that matters.',
                    '- The provider tokens are stored sealed with a key derived from `NUXT_SSO_CLIENT_SECRET`; rotating the secret signs SSO users out at their next re-check.',
                    '- The app\'s own two-factor step is skipped after SSO; enforce MFA at the provider.',
                    '',
                    'Tables `sso_identities`, `sso_logins` and `sso_logout_tokens`: run `battlestack db:generate` after adding the feature and commit the migration.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await assertAuthHooks(ctx)
        await emitTemplate(ctx, ID, import.meta.url, 'oidc')
        await configure(ctx.projectDir)
    },

    async update(ctx, prev) {
        const result = await emitTemplateUpdate(ctx, ID, import.meta.url, 'oidc', prev)
        await configure(ctx.projectDir)
        return result
    },

    async remove(ctx) {
        await unsetRuntimePublicFlags(ctx.projectDir, ['sso'])
    },
}

/** `battlestack add` does not update `nuxt4:auth`; without its hooks SSO accounts would not be SSO-only and the button would not appear. */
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
                maxAgeSeconds: 0,
                prompt: '',
            },
        })
        c.mergeRuntimePublic({ sso: { enabled: false, label: '', autoLogin: false } })
    })
}
