import { createHash, randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import { and, eq, lt, sql } from 'drizzle-orm'
import { createRemoteJWKSet } from 'jose'
import { db } from '#server/database/client'
import { users, Role } from '#server/database/schema/users'
import { ssoIdentities, ssoLogins, ssoLogoutTokens } from '#server/database/schema/sso-identities'
import { sessions } from '#server/database/schema/sessions'
import { parseSsoRoleMap, resolveSsoRole, ssoGroupsClaim } from '#server/utils/sso-roles'
import { openSsoToken, sealSsoToken } from '#server/utils/sso-tokens'
import { sameString, verifySsoIdToken, verifySsoLogoutToken } from '#server/utils/sso-jwt'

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
}

interface Discovery {
    issuer: string
    authorization_endpoint: string
    token_endpoint: string
    userinfo_endpoint: string
    jwks_uri: string
    end_session_endpoint?: string
}

interface TokenResponse {
    access_token?: string
    id_token?: string
    refresh_token?: string
}

export interface SsoClaims {
    sub: string
    email: string
    name: string
    groups: string[]
}

export interface SsoSignIn {
    claims: SsoClaims
    idToken: string
    sid: string | null
    refreshToken: string | null
}

export const SSO_STATE_COOKIE = 'sso_state'
const STATE_COOKIE_PATH = '/api/auth/sso'
const DISCOVERY_TTL_MS = 10 * 60_000

/** The SSO settings from `NUXT_SSO_*`, or null when SSO is not configured. */
export function ssoConfig(event?: H3Event): SsoConfig | null {
    const c = useRuntimeConfig(event).sso as Partial<Record<keyof SsoConfig, string | number | boolean>> | undefined
    const s = (v: unknown) => (typeof v === 'string' ? v : '')
    if (!s(c?.issuer) || !s(c?.clientId) || !s(c?.clientSecret) || !s(c?.redirectUrl)) return null
    const issuer = s(c!.issuer)
    const redirectUrl = s(c!.redirectUrl)
    const minutes = Number(c!.revalidateMinutes)
    return {
        issuer: issuer.endsWith('/') ? issuer : `${issuer}/`,
        clientId: s(c!.clientId),
        clientSecret: s(c!.clientSecret),
        redirectUrl,
        postLogoutRedirectUrl: s(c!.postLogoutRedirectUrl) || new URL('/login', redirectUrl).toString(),
        scopes: s(c!.scopes) || 'openid email profile offline_access',
        roleMap: s(c!.roleMap),
        revalidateMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 15,
        linkByEmail: c!.linkByEmail === true || c!.linkByEmail === 'true',
    }
}

let discoveryCache: { issuer: string, at: number, doc: Discovery, jwks: ReturnType<typeof createRemoteJWKSet> } | null = null

async function discover(cfg: SsoConfig) {
    if (discoveryCache?.issuer === cfg.issuer && Date.now() - discoveryCache.at < DISCOVERY_TTL_MS) {
        return discoveryCache
    }
    const doc = await $fetch<Discovery>(`${cfg.issuer}.well-known/openid-configuration`)
    if (doc.issuer !== cfg.issuer && doc.issuer !== cfg.issuer.slice(0, -1)) {
        throw new Error(`SSO discovery issuer mismatch: ${doc.issuer}`)
    }
    discoveryCache = { issuer: cfg.issuer, at: Date.now(), doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)) }
    return discoveryCache
}

function base64url(buf: Buffer): string {
    return buf.toString('base64url')
}

/** Start the authorization-code flow (state, nonce, PKCE S256) and return the provider URL to redirect to. */
export async function ssoAuthorizeUrl(event: H3Event, cfg: SsoConfig): Promise<string> {
    const { doc } = await discover(cfg)
    const state = base64url(randomBytes(32))
    const nonce = base64url(randomBytes(32))
    const verifier = base64url(randomBytes(48))
    const challenge = base64url(createHash('sha256').update(verifier).digest())
    setCookie(event, SSO_STATE_COOKIE, [state, nonce, verifier].join('.'), {
        httpOnly: true,
        secure: cfg.redirectUrl.startsWith('https://'),
        sameSite: 'lax',
        path: STATE_COOKIE_PATH,
        maxAge: 600,
    })
    const url = new URL(doc.authorization_endpoint)
    url.search = new URLSearchParams({
        response_type: 'code',
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUrl,
        scope: cfg.scopes,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
    }).toString()
    return url.toString()
}

/** Read and drop the state cookie; return the nonce and PKCE verifier when `state` matches, else null. */
export function consumeSsoState(event: H3Event, state: unknown): { nonce: string, verifier: string } | null {
    const raw = getCookie(event, SSO_STATE_COOKIE)
    deleteCookie(event, SSO_STATE_COOKIE, { path: STATE_COOKIE_PATH })
    if (!raw || typeof state !== 'string') return null
    const [saved, nonce, verifier] = raw.split('.')
    if (!saved || !nonce || !verifier) return null
    return sameString(saved, state) ? { nonce, verifier } : null
}

function basicAuth(cfg: SsoConfig): string {
    return `Basic ${Buffer.from(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`).toString('base64')}`
}

async function tokenRequest(cfg: SsoConfig, body: Record<string, string>): Promise<TokenResponse> {
    const { doc } = await discover(cfg)
    return $fetch<TokenResponse>(doc.token_endpoint, {
        method: 'POST',
        headers: { 'Authorization': basicAuth(cfg), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body).toString(),
    })
}

async function userinfo(cfg: SsoConfig, accessToken: string): Promise<SsoClaims> {
    const { doc } = await discover(cfg)
    const info = await $fetch<Record<string, unknown>>(doc.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    })
    const sub = typeof info.sub === 'string' ? info.sub : ''
    const email = typeof info.email === 'string' ? info.email.trim().toLowerCase() : ''
    // An address the provider does not vouch for must never link to an existing account.
    if (!sub || !email || info.email_verified !== true) throw new SsoError('unverified_email')
    const name = typeof info.name === 'string' ? info.name : ''
    return { sub, email, name, groups: ssoGroupsClaim(info.groups) }
}

/** Exchange the code (confidential client + PKCE), verify the ID token and read the user's claims. */
export async function ssoCompleteSignIn(cfg: SsoConfig, code: string, saved: { nonce: string, verifier: string }): Promise<SsoSignIn> {
    const tokens = await tokenRequest(cfg, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: cfg.redirectUrl,
        code_verifier: saved.verifier,
    })
    if (!tokens.access_token || !tokens.id_token) throw new Error('SSO token response without access_token or id_token')
    const { doc, jwks } = await discover(cfg)
    const id = await verifySsoIdToken(tokens.id_token, jwks, { issuer: doc.issuer, audience: cfg.clientId, nonce: saved.nonce })
    const claims = await userinfo(cfg, tokens.access_token)
    if (claims.sub !== id.sub) throw new Error('SSO userinfo sub differs from the ID token')
    return {
        claims,
        idToken: tokens.id_token,
        sid: typeof id.sid === 'string' ? id.sid : null,
        refreshToken: tokens.refresh_token ?? null,
    }
}

/** A refusal shown to the user as `/login?sso_error=<code>`. */
export class SsoError extends Error {
    constructor(public readonly code: 'no_access' | 'unverified_email' | 'account_conflict' | 'misconfigured') {
        super(code)
    }
}

/** The app role for these groups per `NUXT_SSO_ROLE_MAP`; throws `no_access` when nothing matches. */
export function ssoRoleFor(cfg: SsoConfig, groups: string[]): Role {
    let rules
    try {
        rules = parseSsoRoleMap(cfg.roleMap, Object.values(Role))
    } catch (err) {
        console.error('[sso] invalid NUXT_SSO_ROLE_MAP', err)
        throw new SsoError('misconfigured')
    }
    const role = resolveSsoRole(rules, groups)
    if (!role) throw new SsoError('no_access')
    return role as Role
}

/**
 * Find the account for this identity: by (issuer, sub), else by email when `linkByEmail` is on, else a new
 * passwordless account. The role is re-synced from the provider on every login.
 */
export async function upsertSsoUser(cfg: SsoConfig, claims: SsoClaims, role: Role) {
    return db.transaction(async (tx) => {
        const [linked] = await tx
            .select({ user: users })
            .from(ssoIdentities)
            .innerJoin(users, eq(ssoIdentities.userId, users.id))
            .where(and(eq(ssoIdentities.issuer, cfg.issuer), eq(ssoIdentities.subject, claims.sub)))
            .limit(1)

        let user = linked?.user
        let outcome: 'existing' | 'linked' | 'created' = 'existing'
        if (!user) {
            const [byEmail] = await tx
                .select()
                .from(users)
                .where(sql`lower(${users.email}) = ${claims.email}`)
                .limit(1)
            if (byEmail) {
                // Off by default: Authentik's default mappings mark every email verified and let users change it.
                if (!cfg.linkByEmail) throw new SsoError('account_conflict')
                const [other] = await tx
                    .select({ id: ssoIdentities.id })
                    .from(ssoIdentities)
                    .where(and(eq(ssoIdentities.userId, byEmail.id), eq(ssoIdentities.issuer, cfg.issuer)))
                    .limit(1)
                if (other) throw new SsoError('account_conflict')
                user = byEmail
                outcome = 'linked'
            } else {
                // An empty hash never verifies, so the account has no usable password.
                const [created] = await tx
                    .insert(users)
                    .values({ email: claims.email, passwordHash: '', name: claims.name, role })
                    .returning()
                if (!created) throw new Error('Failed to create SSO user')
                user = created
                outcome = 'created'
            }
            await tx.insert(ssoIdentities).values({
                userId: user.id,
                issuer: cfg.issuer,
                subject: claims.sub,
                email: claims.email,
                groups: claims.groups,
            })
        } else {
            await tx
                .update(ssoIdentities)
                .set({ email: claims.email, groups: claims.groups, lastLoginAt: new Date() })
                .where(and(eq(ssoIdentities.issuer, cfg.issuer), eq(ssoIdentities.subject, claims.sub)))
        }

        const patch: Partial<typeof users.$inferInsert> = {}
        if (outcome === 'linked') {
            // A linked account signs in through the provider only: its password and earlier sessions end here.
            patch.passwordHash = ''
            await tx.delete(sessions).where(eq(sessions.userId, user.id))
        }
        if (user.role !== role) patch.role = role
        if (!user.name && claims.name) patch.name = claims.name
        if (Object.keys(patch).length) {
            patch.updatedAt = new Date()
            await tx.update(users).set(patch).where(eq(users.id, user.id))
        }
        return { user: { ...user, ...patch }, outcome, previousRole: user.role }
    })
}

/** Bind the sign-in to the app session it created. */
export async function recordSsoLogin(cfg: SsoConfig, sessionId: string, userId: string, signIn: SsoSignIn): Promise<void> {
    await db.insert(ssoLogins).values({
        sessionId,
        userId,
        issuer: cfg.issuer,
        subject: signIn.claims.sub,
        sid: signIn.sid,
        idToken: sealSsoToken(signIn.idToken, cfg.clientSecret),
        refreshToken: signIn.refreshToken ? sealSsoToken(signIn.refreshToken, cfg.clientSecret) : null,
    })
}

/** Whether the account is linked to an SSO identity (and so may only sign in through SSO). */
export async function isSsoLinked(userId: string): Promise<boolean> {
    const [row] = await db
        .select({ id: ssoIdentities.id })
        .from(ssoIdentities)
        .where(eq(ssoIdentities.userId, userId))
        .limit(1)
    return row !== undefined
}

/**
 * The provider's end-session URL for this app session (RP-initiated logout), or null for a session that did not
 * come from SSO or a provider without `end_session_endpoint`. Call before the session row is deleted.
 */
export async function ssoEndSessionUrl(cfg: SsoConfig, sessionId: string): Promise<string | null> {
    const [login] = await db.select().from(ssoLogins).where(eq(ssoLogins.sessionId, sessionId)).limit(1)
    if (!login) return null
    let doc: Discovery
    try {
        doc = (await discover(cfg)).doc
    } catch (err) {
        console.error('[sso] discovery failed during logout', err)
        return null
    }
    if (!doc.end_session_endpoint) return null
    const url = new URL(doc.end_session_endpoint)
    const idToken = openSsoToken(login.idToken, cfg.clientSecret)
    url.search = new URLSearchParams({
        client_id: cfg.clientId,
        post_logout_redirect_uri: cfg.postLogoutRedirectUrl,
        ...(idToken ? { id_token_hint: idToken } : {}),
    }).toString()
    return url.toString()
}

/** Records a logout token's `jti`; false when it was already used. Kept in the database so every replica sees it. */
async function rememberJti(issuer: string, jti: string): Promise<boolean> {
    await db.delete(ssoLogoutTokens).where(lt(ssoLogoutTokens.expiresAt, new Date()))
    const inserted = await db
        .insert(ssoLogoutTokens)
        .values({ issuer, jti, expiresAt: new Date(Date.now() + 10 * 60_000) })
        .onConflictDoNothing()
        .returning({ jti: ssoLogoutTokens.jti })
    return inserted.length > 0
}

/**
 * Validate a back-channel `logout_token` (OIDC Back-Channel Logout 1.0, 2.6) and end the matching app sessions.
 * Returns the number of sessions ended; throws on an invalid token.
 */
export async function ssoBackchannelLogout(cfg: SsoConfig, logoutToken: string): Promise<number> {
    const { doc, jwks } = await discover(cfg)
    const { sid, sub, jti } = await verifySsoLogoutToken(logoutToken, jwks, { issuer: doc.issuer, audience: cfg.clientId })
    if (!(await rememberJti(cfg.issuer, jti))) throw new Error('logout_token replayed')

    const match = sid
        ? and(eq(ssoLogins.issuer, cfg.issuer), eq(ssoLogins.sid, sid), ...(sub ? [eq(ssoLogins.subject, sub)] : []))
        : and(eq(ssoLogins.issuer, cfg.issuer), eq(ssoLogins.subject, sub!))
    const rows = await db.select({ sessionId: ssoLogins.sessionId }).from(ssoLogins).where(match)
    for (const { sessionId } of rows) {
        await db.delete(sessions).where(eq(sessions.id, sessionId))
    }
    return rows.length
}

/**
 * The SSO sign-in behind an app session, re-checked with the provider every `revalidateMinutes` through the refresh
 * token: a person deactivated or removed from every mapped group loses the session, a changed role is applied.
 * Returns false when the session must end, else the role to keep (null = unchanged). A provider that cannot be
 * reached does not end the session.
 */
export async function ssoSessionStillValid(cfg: SsoConfig, sessionId: string): Promise<false | { role: Role | null }> {
    const [login] = await db.select().from(ssoLogins).where(eq(ssoLogins.sessionId, sessionId)).limit(1)
    if (!login) return false
    const keep: { role: Role | null } = { role: null }
    const due = new Date(Date.now() - cfg.revalidateMinutes * 60_000)
    if (login.checkedAt > due) return keep

    // Claim the check so concurrent requests do not each spend the (rotating) refresh token.
    const claimed = await db
        .update(ssoLogins)
        .set({ checkedAt: new Date() })
        .where(and(eq(ssoLogins.sessionId, sessionId), lt(ssoLogins.checkedAt, due)))
        .returning({ sessionId: ssoLogins.sessionId })
    if (claimed.length === 0) return keep

    const refreshToken = login.refreshToken ? openSsoToken(login.refreshToken, cfg.clientSecret) : null
    if (!refreshToken) return endSsoSession(sessionId, 'no_refresh_token')

    let tokens: TokenResponse
    try {
        tokens = await tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken })
    } catch (err) {
        const status = (err as { statusCode?: number, response?: { status?: number } }).response?.status
            ?? (err as { statusCode?: number }).statusCode
        if (status === 400 || status === 401 || status === 403) return endSsoSession(sessionId, 'refresh_refused')
        console.error('[sso] re-check failed, keeping the session', err)
        return keep
    }
    if (!tokens.access_token) return endSsoSession(sessionId, 'refresh_refused')
    // A rotated refresh token is spent once used, so store the new one before anything else can fail.
    const rotated = {
        ...(tokens.refresh_token ? { refreshToken: sealSsoToken(tokens.refresh_token, cfg.clientSecret) } : {}),
        ...(tokens.id_token ? { idToken: sealSsoToken(tokens.id_token, cfg.clientSecret) } : {}),
    }
    if (Object.keys(rotated).length) {
        await db.update(ssoLogins).set(rotated).where(eq(ssoLogins.sessionId, sessionId))
    }

    let role: Role
    try {
        const claims = await userinfo(cfg, tokens.access_token)
        if (claims.sub !== login.subject) return endSsoSession(sessionId, 'subject_changed')
        role = ssoRoleFor(cfg, claims.groups)
        await db
            .update(ssoIdentities)
            .set({ groups: claims.groups })
            .where(and(eq(ssoIdentities.issuer, cfg.issuer), eq(ssoIdentities.subject, claims.sub)))
    } catch (err) {
        if (err instanceof SsoError) return endSsoSession(sessionId, err.code)
        console.error('[sso] re-check failed, keeping the session', err)
        return keep
    }
    await db.update(users).set({ role, updatedAt: new Date() }).where(and(eq(users.id, login.userId), sql`${users.role} <> ${role}`))
    return { role }
}

/**
 * Whether an app session may continue. A session from the SSO callback must pass the periodic re-check; any other
 * session must belong to an account without an SSO link. Returns false to end it, else the role to apply (null = keep).
 */
export async function ssoSessionAllowed(cfg: SsoConfig, userId: string, sessionId: string | null): Promise<false | { role: Role | null }> {
    if (sessionId) {
        const [login] = await db.select({ sessionId: ssoLogins.sessionId }).from(ssoLogins).where(eq(ssoLogins.sessionId, sessionId)).limit(1)
        if (login) return ssoSessionStillValid(cfg, sessionId)
    }
    return (await isSsoLinked(userId)) ? false : { role: null }
}

async function endSsoSession(sessionId: string, reason: string): Promise<false> {
    console.info('[sso] ending session after re-check', { sessionId, reason })
    await db.delete(sessions).where(eq(sessions.id, sessionId))
    return false
}
