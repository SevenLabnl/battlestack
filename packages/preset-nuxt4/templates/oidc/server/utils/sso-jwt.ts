import { timingSafeEqual } from 'node:crypto'
import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose'

// Asymmetric only: `none` and the HMAC family are refused.
const ALGS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA']
const CLOCK_TOLERANCE = 60
const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout'

export interface SsoJwtOptions {
    issuer: string
    audience: string
}

/** A logout token to refuse with 400. Anything else thrown while handling one is a failure worth retrying. */
export class SsoLogoutTokenError extends Error {}

export function sameString(a: string, b: string): boolean {
    const x = Buffer.from(a)
    const y = Buffer.from(b)
    return x.length === y.length && timingSafeEqual(x, y)
}

/** Verify an ID token's signature, issuer, audience, `azp`, expiry, nonce and, with `maxAge`, `auth_time`. */
export async function verifySsoIdToken(token: string, keys: JWTVerifyGetKey, opts: SsoJwtOptions & { nonce: string, maxAge?: number | null }): Promise<JWTPayload> {
    const { payload } = await jwtVerify(token, keys, {
        issuer: opts.issuer,
        audience: opts.audience,
        algorithms: ALGS,
        clockTolerance: CLOCK_TOLERANCE,
        requiredClaims: ['exp', 'iat'],
    })
    // OIDC Core 3.1.3.7: with several audiences the token must name this client as its authorized party.
    const multiAudience = Array.isArray(payload.aud) && payload.aud.length > 1
    if ((multiAudience || payload.azp !== undefined) && payload.azp !== opts.audience) {
        throw new Error('ID token azp is not this client')
    }
    if (typeof payload.nonce !== 'string' || !sameString(payload.nonce, opts.nonce)) {
        throw new Error('ID token nonce mismatch')
    }
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('ID token without sub')
    if (opts.maxAge) {
        // OIDC Core 3.1.2.1: with max_age the provider must send auth_time; an older sign-in is not a fresh one.
        const authTime = payload.auth_time
        if (typeof authTime !== 'number') throw new Error('ID token without auth_time although max_age was sent')
        if (Date.now() / 1000 - authTime > opts.maxAge + CLOCK_TOLERANCE) throw new Error('ID token auth_time is older than max_age')
    }
    return payload
}

/** Validate a back-channel `logout_token` per OIDC Back-Channel Logout 1.0, 2.6 (replay is checked by the caller). */
export async function verifySsoLogoutToken(token: string, keys: JWTVerifyGetKey, opts: SsoJwtOptions): Promise<{ sid: string | null, sub: string | null, jti: string }> {
    let payload: JWTPayload
    try {
        ;({ payload } = await jwtVerify(token, keys, { ...opts, algorithms: ALGS, clockTolerance: CLOCK_TOLERANCE, maxTokenAge: '5m' }))
    } catch (err) {
        // A key set that cannot be fetched is the app's problem; a token jose rejects is the sender's.
        const code = (err as { code?: string }).code ?? ''
        if (code.startsWith('ERR_JWKS_') && code !== 'ERR_JWKS_NO_MATCHING_KEY') throw err
        if (code.startsWith('ERR_J')) throw new SsoLogoutTokenError((err as Error).message)
        throw err
    }
    const events = payload.events as Record<string, unknown> | undefined
    if (!events || typeof events !== 'object' || !(BACKCHANNEL_EVENT in events)) {
        throw new SsoLogoutTokenError('logout_token without the back-channel event')
    }
    if ('nonce' in payload) throw new SsoLogoutTokenError('logout_token must not carry a nonce')
    const sid = typeof payload.sid === 'string' && payload.sid ? payload.sid : null
    const sub = typeof payload.sub === 'string' && payload.sub ? payload.sub : null
    if (!sid && !sub) throw new SsoLogoutTokenError('logout_token without sid or sub')
    if (typeof payload.jti !== 'string' || !payload.jti) throw new SsoLogoutTokenError('logout_token without jti')
    return { sid, sub, jti: payload.jti }
}
