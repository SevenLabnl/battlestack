import { timingSafeEqual } from 'node:crypto'
import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose'

// Asymmetric only: `none` and the HMAC family are refused.
const ALGS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA']
const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout'

export interface SsoJwtOptions {
    issuer: string
    audience: string
}

export function sameString(a: string, b: string): boolean {
    const x = Buffer.from(a)
    const y = Buffer.from(b)
    return x.length === y.length && timingSafeEqual(x, y)
}

/** Verify an ID token's signature, issuer, audience, expiry and nonce. */
export async function verifySsoIdToken(token: string, keys: JWTVerifyGetKey, opts: SsoJwtOptions & { nonce: string }): Promise<JWTPayload> {
    const { payload } = await jwtVerify(token, keys, { ...opts, algorithms: ALGS, clockTolerance: 60 })
    if (typeof payload.nonce !== 'string' || !sameString(payload.nonce, opts.nonce)) {
        throw new Error('ID token nonce mismatch')
    }
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('ID token without sub')
    return payload
}

/** Validate a back-channel `logout_token` per OIDC Back-Channel Logout 1.0, 2.6 (replay is checked by the caller). */
export async function verifySsoLogoutToken(token: string, keys: JWTVerifyGetKey, opts: SsoJwtOptions): Promise<{ sid: string | null, sub: string | null, jti: string }> {
    const { payload } = await jwtVerify(token, keys, { ...opts, algorithms: ALGS, clockTolerance: 60, maxTokenAge: '5m' })
    const events = payload.events as Record<string, unknown> | undefined
    if (!events || typeof events !== 'object' || !(BACKCHANNEL_EVENT in events)) {
        throw new Error('logout_token without the back-channel event')
    }
    if ('nonce' in payload) throw new Error('logout_token must not carry a nonce')
    const sid = typeof payload.sid === 'string' && payload.sid ? payload.sid : null
    const sub = typeof payload.sub === 'string' && payload.sub ? payload.sub : null
    if (!sid && !sub) throw new Error('logout_token without sid or sub')
    if (typeof payload.jti !== 'string' || !payload.jti) throw new Error('logout_token without jti')
    return { sid, sub, jti: payload.jti }
}
