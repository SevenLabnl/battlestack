import type { Feature } from '@battlestack/core'

const NEEDS_ACCOUNTS = 'it works on the user accounts and sessions that auth provides'
const NEEDS_LOGIN = 'its pages and API routes are only for signed-in users'

/** Why each feature needs the ones in its `requires`, shown when one is missing. */
export const REQUIREMENT_REASONS: Record<string, Record<string, string>> = {
    'nuxt4:auth': { 'nuxt4:database': 'users and sessions are stored in Postgres tables; the templates ship no other session store' },
    'nuxt4:oidc': { 'nuxt4:auth': 'single sign-on ends in a normal session on a local user account, so it does not work as the only login module' },
    'nuxt4:oauth': { 'nuxt4:auth': 'a GitHub or Google sign-in ends in a normal session on a local user account' },
    'nuxt4:auth-2fa': { 'nuxt4:auth': NEEDS_ACCOUNTS },
    'nuxt4:auth-passkeys': { 'nuxt4:auth': NEEDS_ACCOUNTS },
    'nuxt4:auth-recovery': { 'nuxt4:auth': NEEDS_ACCOUNTS },
    'nuxt4:auth-verification': { 'nuxt4:auth': NEEDS_ACCOUNTS },
    'nuxt4:audit-log': { 'nuxt4:database': 'events are stored in a Postgres table' },
    'nuxt4:user-admin': {
        'nuxt4:auth': NEEDS_ACCOUNTS,
        'nuxt4:audit-log': 'role, email and password changes are recorded there',
    },
    'nuxt4:dashboard-shell': { 'nuxt4:auth': NEEDS_LOGIN, 'nuxt4:nuxt-ui': 'its layout is built from Nuxt UI components' },
    'nuxt4:battlestack-theme': { 'nuxt4:nuxt-ui': 'the theme styles Nuxt UI components' },
    'nuxt4:storage': { 'nuxt4:auth': NEEDS_LOGIN },
    'nuxt4:redis': { 'nuxt4:auth': 'it runs the rate limiter that auth ships' },
    'nuxt4:mastra': { 'nuxt4:database': 'agent threads and traces are stored in Postgres' },
    'nuxt4:chat': { 'nuxt4:mastra': 'the chat page talks to a Mastra agent', 'nuxt4:auth': NEEDS_LOGIN },
    'nuxt4:rag': { 'nuxt4:mastra': 'it builds on the Mastra AI setup and its model gateway', 'nuxt4:database': 'documents and embeddings are stored in Postgres' },
    'nuxt4:prompts': {
        'nuxt4:mastra': 'it manages the prompts of the Mastra agents',
        'nuxt4:user-admin': 'only administrators may edit prompts',
        'nuxt4:audit-log': 'prompt changes are recorded there',
    },
    'nuxt4:pwa': { 'nuxt4:essentials': 'the app manifest uses the favicon that essentials ships' },
    'shared:playwright': { 'shared:ai-tool-config': 'it adds its browser server to the AI tool config' },
}

export function withRequirementReasons(feature: Feature): Feature {
    const requiresReason = REQUIREMENT_REASONS[feature.id]
    return requiresReason ? { ...feature, requiresReason } : feature
}
