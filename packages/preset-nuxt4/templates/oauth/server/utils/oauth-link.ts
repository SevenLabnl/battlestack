import type { H3Event } from 'h3'

/** Whether a first sign-in may link to an existing local account with the same email (`NUXT_OAUTH_LINK_BY_EMAIL`). */
export function oauthLinkByEmail(event?: H3Event): boolean {
    const value = (useRuntimeConfig(event).oauth as { linkByEmail?: unknown } | undefined)?.linkByEmail
    return value === true || value === 'true'
}
