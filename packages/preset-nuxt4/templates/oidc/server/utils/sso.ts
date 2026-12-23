import { createHash, randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import { and, eq, inArray, lt, ne, sql } from 'drizzle-orm'
import { createRemoteJWKSet } from 'jose'
import { db } from '#server/database/client'
import { users, Role } from '#server/database/schema/users'
import { ssoIdentities, ssoLogins, ssoLogoutTokens } from '#server/database/schema/sso-identities'
import { sessions } from '#server/database/schema/sessions'
import { parseSsoRoleMap, resolveSsoRole, ssoGroupsClaim } from '#server/utils/sso-roles'
import { openSsoToken, sealSsoToken } from '#server/utils/sso-tokens'
import { sameString, SsoLogoutTokenError, verifySsoIdToken, verifySsoLogoutToken } from '#server/utils/sso-jwt'
import { failedCheckEndsSession, parseSsoConfig, refreshFailureEndsSession, ssoAccountDecision, ssoReturnPath, ssoSessionDecision, type SsoConfig } from '#server/utils/sso-policy'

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
const SSO_SILENT_COOKIE = 'sso_silent'
const SILENT_RETRY_SECONDS = 30
const STATE_COOKIE_PATH = '/api/auth/sso'
const DISCOVERY_TTL_MS = 10 * 60_000
// The re-check runs inside request middleware, so a stalled provider must not hold the request.
const PROVIDER_TIMEOUT_MS = 10_000

let warnedInvalidConfig = false

/** The SSO settings from `NUXT_SSO_*`, or null when SSO is not configured or a value is unusable. */
export function ssoConfig(event?: H3Event): SsoConfig | null {
    try {
        return parseSsoConfig(useRuntimeConfig(event).sso as Record<string, unknown> | undefined)
    } catch (err) {
        if (!warnedInvalidConfig) {
            warnedInvalidConfig = true
            console.warn(`[sso] SSO is off: ${(err as Error).message}`)
        }
        return null
    }
}

let discoveryCache: { issuer: string, at: number, doc: Discovery, jwks: ReturnType<typeof createRemoteJWKSet> } | null = null

async function discover(cfg: SsoConfig) {
    if (discoveryCache?.issuer === cfg.issuer && Date.now() - discoveryCache.at < DISCOVERY_TTL_MS) {
        return discoveryCache
    }
    const doc = await $fetch<Discovery>(`${cfg.issuer}.well-known/openid-configuration`, { timeout: PROVIDER_TIMEOUT_MS, retry: 0 })
    if (doc.issuer !== cfg.issuer && doc.issuer !== cfg.issuer.slice(0, -1)) {
        throw new Error(`SSO discovery issuer mismatch: ${doc.issuer}`)
    }
    discoveryCache = { issuer: cfg.issuer, at: Date.now(), doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)) }
    return discoveryCache
}

function base64url(buf: Buffer): string {
    return buf.toString('base64url')
}

/** Whether this browser started a silent sign-in moments ago; marks it as tried. Stops a redirect loop when no session sticks. */
export function markSsoSilentAttempt(event: H3Event, cfg: SsoConfig): boolean {
    const tried = getCookie(event, SSO_SILENT_COOKIE) !== undefined
    if (!tried) {
        setCookie(event, SSO_SILENT_COOKIE, '1', {
            httpOnly: true,
            secure: cfg.redirectUrl.startsWith('https://'),
            sameSite: 'lax',
            path: STATE_COOKIE_PATH,
            maxAge: SILENT_RETRY_SECONDS,
        })
    }
    return tried
}

export interface SsoAttempt {
    /** Ask the provider not to show anything (`prompt=none`). */
    silent: boolean
    /** Where to go after sign-in, already checked by `ssoReturnPath`. */
    returnTo: string
}

/** Start the authorization-code flow (state, nonce, PKCE S256) and return the provider URL to redirect to. */
export async function ssoAuthorizeUrl(event: H3Event, cfg: SsoConfig, attempt: SsoAttempt): Promise<string> {
    const { doc } = await discover(cfg)
    const state = base64url(randomBytes(32))
    const nonce = base64url(randomBytes(32))
    const verifier = base64url(randomBytes(48))
    const challenge = base64url(createHash('sha256').update(verifier).digest())
    const prompt = attempt.silent ? 'none' : cfg.prompt
    const saved = [state, nonce, verifier, attempt.silent ? '1' : '0', base64url(Buffer.from(attempt.returnTo))]
    setCookie(event, SSO_STATE_COOKIE, saved.join('.'), {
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
        ...(cfg.maxAgeSeconds ? { max_age: String(cfg.maxAgeSeconds) } : {}),
        ...(prompt ? { prompt } : {}),
    }).toString()
    return url.toString()
}

/** Read and drop the state cookie; return what the attempt saved when `state` matches, else null. */
export function consumeSsoState(event: H3Event, state: unknown): SsoAttempt & { nonce: string, verifier: string } | null {
    const raw = getCookie(event, SSO_STATE_COOKIE)
    deleteCookie(event, SSO_STATE_COOKIE, { path: STATE_COOKIE_PATH })
    if (!raw || typeof state !== 'string') return null
    const [saved, nonce, verifier, silent, returnTo = ''] = raw.split('.')
    if (!saved || !nonce || !verifier) return null
    if (!sameString(saved, state)) return null
    return { nonce, verifier, silent: silent === '1', returnTo: ssoReturnPath(Buffer.from(returnTo, 'base64url').toString()) }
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
        timeout: PROVIDER_TIMEOUT_MS,
        retry: 0,
    })
}

async function userinfo(cfg: SsoConfig, accessToken: string): Promise<SsoClaims> {
    const { doc } = await discover(cfg)
    const info = await $fetch<Record<string, unknown>>(doc.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        timeout: PROVIDER_TIMEOUT_MS,
        retry: 0,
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
    const id = await verifySsoIdToken(tokens.id_token, jwks, {
        issuer: doc.issuer,
        audience: cfg.clientId,
        nonce: saved.nonce,
        maxAge: cfg.maxAgeSeconds,
    })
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
    constructor(public readonly code: 'no_access' | 'unverified_email' | 'account_conflict' | 'email_in_use' | 'misconfigured') {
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
    try {
        return await upsertSsoUserOnce(cfg, claims, role)
    } catch (err) {
        // 23505 = unique_violation: a parallel first sign-in for the same identity won; this attempt now finds its row.
        const e = err as { code?: string, cause?: { code?: string } }
        if ((e.code ?? e.cause?.code) !== '23505') throw err
        return upsertSsoUserOnce(cfg, claims, role)
    }
}

async function upsertSsoUserOnce(cfg: SsoConfig, claims: SsoClaims, role: Role) {
    return db.transaction(async (tx) => {
        const [linked] = await tx
            .select({ user: users })
            .from(ssoIdentities)
            .innerJoin(users, eq(ssoIdentities.userId, users.id))
            .where(and(eq(ssoIdentities.issuer, cfg.issuer), eq(ssoIdentities.subject, claims.sub)))
            .limit(1)
        const [byEmail] = linked
            ? []
            : await tx.select().from(users).where(sql`lower(${users.email}) = ${claims.email}`).limit(1)
        const [emailIdentity] = byEmail
            ? await tx
                    .select({ id: ssoIdentities.id })
                    .from(ssoIdentities)
                    .where(and(eq(ssoIdentities.userId, byEmail.id), eq(ssoIdentities.issuer, cfg.issuer)))
                    .limit(1)
            : []

        const decision = ssoAccountDecision({
            linked: linked !== undefined,
            emailTaken: byEmail !== undefined,
            emailAccountHasIdentity: emailIdentity !== undefined,
            linkByEmail: cfg.linkByEmail,
        })
        if (decision === 'email_in_use' || decision === 'account_conflict') throw new SsoError(decision)

        let user: typeof users.$inferSelect
        if (decision === 'existing') {
            user = linked!.user
            await tx
                .update(ssoIdentities)
                .set({ email: claims.email, groups: claims.groups, lastLoginAt: new Date() })
                .where(and(eq(ssoIdentities.issuer, cfg.issuer), eq(ssoIdentities.subject, claims.sub)))
        } else {
            if (decision === 'link') {
                user = byEmail!
            } else {
                // An empty hash never verifies, so the account has no usable password.
                const [created] = await tx
                    .insert(users)
                    .values({ email: claims.email, passwordHash: '', name: claims.name, role })
                    .returning()
                if (!created) throw new Error('Failed to create SSO user')
                user = created
            }
            await tx.insert(ssoIdentities).values({
                userId: user.id,
                issuer: cfg.issuer,
                subject: claims.sub,
                email: claims.email,
                groups: claims.groups,
            })
        }

        const patch: Partial<typeof users.$inferInsert> = {}
        if (decision === 'link') {
            // A linked account signs in through the provider only: its password and earlier sessions end here.
            patch.passwordHash = ''
            await tx.delete(sessions).where(eq(sessions.userId, user.id))
        }
        if (decision === 'existing' && user.email.toLowerCase() !== claims.email) {
            const [taken] = await tx
                .select({ id: users.id })
                .from(users)
                .where(and(sql`lower(${users.email}) = ${claims.email}`, ne(users.id, user.id)))
                .limit(1)
            if (taken) console.warn('[sso] provider email belongs to another account, keeping the old one', { userId: user.id })
            else patch.email = claims.email
        }
        if (user.role !== role) patch.role = role
        if (!user.name && claims.name) patch.name = claims.name
        if (Object.keys(patch).length) {
            patch.updatedAt = new Date()
            await tx.update(users).set(patch).where(eq(users.id, user.id))
        }
        const outcome = decision === 'link' ? 'linked' : decision === 'create' ? 'created' : 'existing'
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

/**
 * Validate a back-channel `logout_token` (OIDC Back-Channel Logout 1.0, 2.6) and end the matching app sessions.
 * Returns the number of sessions ended. Throws `SsoLogoutTokenError` for a token to refuse, anything else on a
 * failure worth retrying; the `jti` is only kept once the sessions are gone.
 */
export async function ssoBackchannelLogout(cfg: SsoConfig, logoutToken: string): Promise<number> {
    const { doc, jwks } = await discover(cfg)
    const { sid, sub, jti } = await verifySsoLogoutToken(logoutToken, jwks, { issuer: doc.issuer, audience: cfg.clientId })
    const match = sid
        ? and(eq(ssoLogins.issuer, cfg.issuer), eq(ssoLogins.sid, sid), ...(sub ? [eq(ssoLogins.subject, sub)] : []))
        : and(eq(ssoLogins.issuer, cfg.issuer), eq(ssoLogins.subject, sub!))

    return db.transaction(async (tx) => {
        await tx.delete(ssoLogoutTokens).where(lt(ssoLogoutTokens.expiresAt, new Date()))
        const fresh = await tx
            .insert(ssoLogoutTokens)
            .values({ issuer: cfg.issuer, jti, expiresAt: new Date(Date.now() + 10 * 60_000) })
            .onConflictDoNothing()
            .returning({ jti: ssoLogoutTokens.jti })
        if (fresh.length === 0) throw new SsoLogoutTokenError('logout_token replayed')
        const rows = await tx.select({ sessionId: ssoLogins.sessionId }).from(ssoLogins).where(match)
        if (rows.length) await tx.delete(sessions).where(inArray(sessions.id, rows.map((r) => r.sessionId)))
        return rows.length
    })
}

type SsoLogin = typeof ssoLogins.$inferSelect

/**
 * The SSO sign-in behind an app session, re-checked with the provider every `revalidateMinutes` through the refresh
 * token: a person deactivated or removed from every mapped group loses the session, a changed role is written to
 * `users.role`. Returns the role the session must carry, or false when it must end. A re-check that reaches no
 * verdict (provider down, timeout) keeps `role` until `SSO_MAX_FAILED_CHECKS` of them in a row.
 */
async function ssoSessionStillValid(cfg: SsoConfig, login: SsoLogin, role: Role): Promise<Role | false> {
    const due = new Date(Date.now() - cfg.revalidateMinutes * 60_000)
    if (login.checkedAt > due) return role

    // Claim the check so concurrent requests do not each spend the (rotating) refresh token.
    const claimed = await db
        .update(ssoLogins)
        .set({ checkedAt: new Date() })
        .where(and(eq(ssoLogins.sessionId, login.sessionId), lt(ssoLogins.checkedAt, due)))
        .returning({ sessionId: ssoLogins.sessionId })
    if (claimed.length === 0) return role

    const refreshToken = login.refreshToken ? openSsoToken(login.refreshToken, cfg.clientSecret) : null
    if (!refreshToken) return endSsoSession(login.sessionId, 'no_refresh_token')

    let tokens: TokenResponse
    try {
        tokens = await tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken })
    } catch (err) {
        const status = (err as { statusCode?: number, response?: { status?: number } }).response?.status
            ?? (err as { statusCode?: number }).statusCode
        if (refreshFailureEndsSession(status)) return endSsoSession(login.sessionId, 'refresh_refused')
        return recheckFailed(login.sessionId, role, err)
    }
    if (!tokens.access_token) return endSsoSession(login.sessionId, 'refresh_refused')
    // A rotated refresh token is spent once used, so store the new one before anything else can fail.
    const rotated = {
        ...(tokens.refresh_token ? { refreshToken: sealSsoToken(tokens.refresh_token, cfg.clientSecret) } : {}),
        ...(tokens.id_token ? { idToken: sealSsoToken(tokens.id_token, cfg.clientSecret) } : {}),
    }
    if (Object.keys(rotated).length) {
        await db.update(ssoLogins).set(rotated).where(eq(ssoLogins.sessionId, login.sessionId))
    }

    let fresh: Role
    try {
        const claims = await userinfo(cfg, tokens.access_token)
        if (claims.sub !== login.subject) return endSsoSession(login.sessionId, 'subject_changed')
        fresh = ssoRoleFor(cfg, claims.groups)
        await db
            .update(ssoIdentities)
            .set({ groups: claims.groups })
            .where(and(eq(ssoIdentities.issuer, cfg.issuer), eq(ssoIdentities.subject, claims.sub)))
    } catch (err) {
        if (err instanceof SsoError) return endSsoSession(login.sessionId, err.code)
        return recheckFailed(login.sessionId, role, err)
    }
    if (login.failedChecks > 0) {
        await db.update(ssoLogins).set({ failedChecks: 0 }).where(eq(ssoLogins.sessionId, login.sessionId))
    }
    await db.update(users).set({ role: fresh, updatedAt: new Date() }).where(and(eq(users.id, login.userId), sql`${users.role} <> ${fresh}`))
    return fresh
}

async function recheckFailed(sessionId: string, role: Role, err: unknown): Promise<Role | false> {
    const [row] = await db
        .update(ssoLogins)
        .set({ failedChecks: sql`${ssoLogins.failedChecks} + 1` })
        .where(eq(ssoLogins.sessionId, sessionId))
        .returning({ failedChecks: ssoLogins.failedChecks })
    if (!row || failedCheckEndsSession(row.failedChecks)) {
        console.error('[sso] re-check failed, ending the session', { sessionId, failedChecks: row?.failedChecks }, err)
        return endSsoSession(sessionId, 'recheck_failed')
    }
    console.error('[sso] re-check failed, keeping the session for now', { sessionId, failedChecks: row.failedChecks }, err)
    return role
}

/**
 * Whether an app session may continue, and the role it must carry. The role is read from `users.role` on every
 * call, so a change made by a re-check elsewhere (another request, a WebSocket) reaches this session's cookie too.
 * `cfg` may be null: a linked account then loses its sessions instead of escaping the SSO-only rule.
 */
export async function ssoSessionAllowed(cfg: SsoConfig | null, userId: string, sessionId: string | null): Promise<false | { role: Role }> {
    const [row] = await db
        .select({
            role: users.role,
            linked: sql<boolean>`exists (select 1 from ${ssoIdentities} where ${ssoIdentities.userId} = ${users.id})`,
            login: ssoLogins,
        })
        .from(users)
        .leftJoin(ssoLogins, sessionId ? and(eq(ssoLogins.sessionId, sessionId), eq(ssoLogins.userId, users.id)) : sql`false`)
        .where(eq(users.id, userId))
        .limit(1)

    const decision = ssoSessionDecision(cfg !== null, {
        userExists: row !== undefined,
        linked: row?.linked === true,
        fromSso: row?.login != null,
    }, import.meta.dev)
    if (decision === 'end') {
        if (sessionId) await endSsoSession(sessionId, row?.login ? 'sso_not_configured' : 'sso_required')
        return false
    }
    if (decision === 'allow') return { role: row!.role as Role }
    const role = await ssoSessionStillValid(cfg!, row!.login!, row!.role as Role)
    return role ? { role } : false
}

async function endSsoSession(sessionId: string, reason: string): Promise<false> {
    console.info('[sso] ending session', { sessionId, reason })
    await db.delete(sessions).where(eq(sessions.id, sessionId))
    return false
}
