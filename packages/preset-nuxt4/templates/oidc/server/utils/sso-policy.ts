// No `#server` imports or Nitro auto-imports: the unit tests load this file directly.

export interface SsoConfig {
    issuer: string
    clientId: string
    clientSecret: string
    redirectUrl: string
    postLogoutRedirectUrl: string
    scopes: string
    roleMap: string
    revalidateMinutes: number
    linkByEmail: boolean
    /** Sent as `max_age`; the ID token's `auth_time` must then be at most this old. Null: not sent. */
    maxAgeSeconds: number | null
    /** Sent as `prompt` when not empty. */
    prompt: string
}

const PROMPT_VALUES = new Set(['login', 'consent', 'select_account'])

/** Consecutive failed re-checks (provider unreachable or erroring) after which the session ends. */
export const SSO_MAX_FAILED_CHECKS = 3

/** Nitro passes env values through `destr`, so an all-digit client id arrives as a number. */
function str(v: unknown): string {
    if (typeof v === 'string') return v.trim()
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
    return ''
}

/** Returns the value unchanged: the provider compares redirect URIs and the issuer as exact strings. */
function absoluteUrl(name: string, value: string): string {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new Error(`${name} must be an absolute URL, got "${value}"`)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`${name} must be an http(s) URL`)
    return value
}

/**
 * `runtimeConfig.sso` as an `SsoConfig`; null while the four required values are not all set.
 * Throws on a value that is set but unusable, such as a relative redirect URL.
 */
export function parseSsoConfig(raw: Record<string, unknown> | undefined): SsoConfig | null {
    const issuer = str(raw?.issuer)
    const clientId = str(raw?.clientId)
    const clientSecret = str(raw?.clientSecret)
    const redirectUrl = str(raw?.redirectUrl)
    if (!issuer || !clientId || !clientSecret || !redirectUrl) return null

    const issuerUrl = absoluteUrl('NUXT_SSO_ISSUER', issuer)
    const redirect = absoluteUrl('NUXT_SSO_REDIRECT_URL', redirectUrl)
    const postLogout = str(raw?.postLogoutRedirectUrl)
    const minutes = Number(raw?.revalidateMinutes)
    const maxAge = str(raw?.maxAgeSeconds)
    if (maxAge && !/^\d+$/.test(maxAge)) throw new Error(`NUXT_SSO_MAX_AGE_SECONDS must be a whole number of seconds, got "${maxAge}"`)
    const prompt = str(raw?.prompt).split(/\s+/).filter(Boolean)
    const badPrompt = prompt.find((p) => !PROMPT_VALUES.has(p))
    if (badPrompt) throw new Error(`NUXT_SSO_PROMPT may only contain ${[...PROMPT_VALUES].join(', ')}, got "${badPrompt}"`)
    return {
        issuer: issuerUrl.endsWith('/') ? issuerUrl : `${issuerUrl}/`,
        clientId,
        clientSecret,
        redirectUrl: redirect,
        postLogoutRedirectUrl: postLogout
            ? absoluteUrl('NUXT_SSO_POST_LOGOUT_REDIRECT_URL', postLogout)
            : new URL('/login', redirect).toString(),
        scopes: str(raw?.scopes) || 'openid email profile offline_access',
        roleMap: str(raw?.roleMap),
        revalidateMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 15,
        linkByEmail: raw?.linkByEmail === true || raw?.linkByEmail === 'true',
        maxAgeSeconds: Number(maxAge) > 0 ? Number(maxAge) : null,
        prompt: prompt.join(' '),
    }
}

export interface SsoSessionFacts {
    /** The session's user still exists. */
    userExists: boolean
    /** The account has an SSO identity, so it may only hold sessions from the SSO callback. */
    linked: boolean
    /** The session was created by the SSO callback. */
    fromSso: boolean
}

/**
 * What to do with an app session. Without a usable SSO config a linked account cannot be re-checked or sign in
 * again, so its sessions end rather than outlive a provider-side revocation.
 *
 * `dev`: in `nuxt dev` a linked account may keep a session `battlestack login` made. Linking deletes the
 * account's older sessions and every other way in is refused at creation, so no other non-SSO session reaches here.
 */
export function ssoSessionDecision(configured: boolean, facts: SsoSessionFacts, dev = false): 'allow' | 'recheck' | 'end' {
    if (!facts.userExists) return 'end'
    if (facts.fromSso) return configured ? 'recheck' : 'end'
    return facts.linked && !dev ? 'end' : 'allow'
}

/** A refused refresh ends the session at once; other failures count towards `SSO_MAX_FAILED_CHECKS`. */
export function refreshFailureEndsSession(status: number | undefined): boolean {
    return status === 400 || status === 401 || status === 403
}

/** Whether a re-check that could not reach a verdict ends the session, given the failures in a row including this one. */
export function failedCheckEndsSession(failedChecks: number): boolean {
    return failedChecks >= SSO_MAX_FAILED_CHECKS
}

export type SsoAccountDecision = 'existing' | 'link' | 'create' | 'email_in_use' | 'account_conflict'

export function ssoAccountDecision(facts: {
    /** An identity for this issuer and `sub` already points at an account. */
    linked: boolean
    /** A local account has the same email. */
    emailTaken: boolean
    /** That account already has an identity at this issuer (another `sub`). */
    emailAccountHasIdentity: boolean
    linkByEmail: boolean
}): SsoAccountDecision {
    if (facts.linked) return 'existing'
    if (!facts.emailTaken) return 'create'
    if (!facts.linkByEmail) return 'email_in_use'
    return facts.emailAccountHasIdentity ? 'account_conflict' : 'link'
}

export const SSO_DEFAULT_RETURN_PATH = '/dashboard'
const MAX_RETURN_PATH_LENGTH = 1024

/** The in-app path to open after sign-in; anything that could leave the app, or is not a page, gives the default. */
export function ssoReturnPath(raw: unknown): string {
    if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > MAX_RETURN_PATH_LENGTH) return SSO_DEFAULT_RETURN_PATH
    const base = 'http://app.invalid'
    let url: URL
    try {
        url = new URL(raw, base)
    } catch {
        return SSO_DEFAULT_RETURN_PATH
    }
    // The parser turns `/..//host` into `//host`, so check its output and not only the input.
    if (url.origin !== base || url.pathname.startsWith('//')) return SSO_DEFAULT_RETURN_PATH
    if (url.pathname === '/' || /^\/(?:api|login)(?:\/|$)/i.test(url.pathname)) return SSO_DEFAULT_RETURN_PATH
    return `${url.pathname}${url.search}${url.hash}`
}

/** Whether to try a sign-in without user interaction. A configured `prompt` requires interaction, so it rules that out. */
export function ssoSilentAllowed(cfg: Pick<SsoConfig, 'prompt'>, triedRecently: boolean): boolean {
    return !cfg.prompt && !triedRecently
}

const INTERACTION_ERRORS = new Set(['login_required', 'consent_required', 'interaction_required', 'account_selection_required'])

/** The provider's answer to `prompt=none` when the user has to do something first (OpenID Connect Core 3.1.2.6). */
export function ssoNeedsInteraction(error: unknown): boolean {
    return typeof error === 'string' && INTERACTION_ERRORS.has(error)
}
