import { describe, expect, it } from 'vitest'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { SsoLogoutTokenError, verifySsoIdToken, verifySsoLogoutToken } from '../../server/utils/sso-jwt.js'
import { openSsoToken, sealSsoToken } from '../../server/utils/sso-tokens.js'

const ISS = 'https://auth.example.test/application/o/app/'
const AUD = 'client-1'
const EVENT = { 'http://schemas.openid.net/event/backchannel-logout': {} }

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }
const keys = createLocalJWKSet({ keys: [jwk] })
const other = await generateKeyPair('RS256')

function sign(claims: JWTPayload, opts: { key?: CryptoKey, iss?: string, aud?: string, iat?: number } = {}) {
    return new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(opts.iss ?? ISS)
        .setAudience(opts.aud ?? AUD)
        .setIssuedAt(opts.iat)
        .setExpirationTime('5m')
        .sign(opts.key ?? privateKey)
}

describe('verifySsoLogoutToken', () => {
    const opts = { issuer: ISS, audience: AUD }

    it('accepts a valid token with sid', async () => {
        const t = await sign({ sub: 'u1', sid: 's1', jti: 'j1', events: EVENT })
        await expect(verifySsoLogoutToken(t, keys, opts)).resolves.toEqual({ sid: 's1', sub: 'u1', jti: 'j1' })
    })

    it('accepts sub without sid', async () => {
        const t = await sign({ sub: 'u1', jti: 'j2', events: EVENT })
        await expect(verifySsoLogoutToken(t, keys, opts)).resolves.toEqual({ sid: null, sub: 'u1', jti: 'j2' })
    })

    it('rejects a bad signature, wrong issuer and wrong audience', async () => {
        await expect(verifySsoLogoutToken(await sign({ sid: 's', jti: 'j', events: EVENT }, { key: other.privateKey }), keys, opts)).rejects.toThrow()
        await expect(verifySsoLogoutToken(await sign({ sid: 's', jti: 'j', events: EVENT }, { iss: 'https://evil.test/' }), keys, opts)).rejects.toThrow()
        await expect(verifySsoLogoutToken(await sign({ sid: 's', jti: 'j', events: EVENT }, { aud: 'other' }), keys, opts)).rejects.toThrow()
    })

    it('rejects a missing event, a nonce, no sid/sub, no jti and an old iat', async () => {
        await expect(verifySsoLogoutToken(await sign({ sid: 's', jti: 'j' }), keys, opts)).rejects.toThrow(/event/)
        await expect(verifySsoLogoutToken(await sign({ sid: 's', jti: 'j', nonce: 'n', events: EVENT }), keys, opts)).rejects.toThrow(/nonce/)
        await expect(verifySsoLogoutToken(await sign({ jti: 'j', events: EVENT }), keys, opts)).rejects.toThrow(/sid or sub/)
        await expect(verifySsoLogoutToken(await sign({ sid: 's', events: EVENT }), keys, opts)).rejects.toThrow(/jti/)
        const old = Math.floor(Date.now() / 1000) - 3600
        await expect(verifySsoLogoutToken(await sign({ sid: 's', jti: 'j', events: EVENT }, { iat: old }), keys, opts)).rejects.toThrow()
    })

    it('throws the refusal type for a token to reject, so the route answers 400', async () => {
        const bad = await sign({ sid: 's', jti: 'j', events: EVENT }, { key: other.privateKey })
        await expect(verifySsoLogoutToken(bad, keys, opts)).rejects.toBeInstanceOf(SsoLogoutTokenError)
        await expect(verifySsoLogoutToken(await sign({ sid: 's', events: EVENT }), keys, opts)).rejects.toBeInstanceOf(SsoLogoutTokenError)
    })

    it('does not blame the token when the key set cannot be fetched', async () => {
        const unreachable = async () => {
            throw Object.assign(new Error('timed out'), { code: 'ERR_JWKS_TIMEOUT' })
        }
        const t = await sign({ sid: 's', jti: 'j', events: EVENT })
        const err = await verifySsoLogoutToken(t, unreachable, opts).catch((e: unknown) => e)
        expect(err).not.toBeInstanceOf(SsoLogoutTokenError)
    })

    it('rejects an unsigned token', async () => {
        const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')
        const body = Buffer.from(JSON.stringify({ iss: ISS, aud: AUD, sid: 's', jti: 'j', events: EVENT, iat: Math.floor(Date.now() / 1000) })).toString('base64url')
        await expect(verifySsoLogoutToken(`${header}.${body}.`, keys, opts)).rejects.toThrow()
    })
})

describe('verifySsoIdToken', () => {
    it('checks the nonce', async () => {
        const t = await sign({ sub: 'u1', nonce: 'n1', sid: 's1' })
        await expect(verifySsoIdToken(t, keys, { issuer: ISS, audience: AUD, nonce: 'n1' })).resolves.toMatchObject({ sub: 'u1', sid: 's1' })
        await expect(verifySsoIdToken(t, keys, { issuer: ISS, audience: AUD, nonce: 'n2' })).rejects.toThrow(/nonce/)
    })

    const idOpts = { issuer: ISS, audience: AUD, nonce: 'n1' }
    function idToken(claims: JWTPayload, aud: string | string[], withIat = true) {
        const jwt = new SignJWT({ nonce: 'n1', sub: 'u1', ...claims })
            .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
            .setIssuer(ISS)
            .setAudience(aud)
            .setExpirationTime('5m')
        return (withIat ? jwt.setIssuedAt() : jwt).sign(privateKey)
    }

    it('requires iat', async () => {
        await expect(verifySsoIdToken(await idToken({}, AUD, false), keys, idOpts)).rejects.toThrow(/iat/)
    })

    it('requires azp naming this client when there are several audiences', async () => {
        await expect(verifySsoIdToken(await idToken({}, [AUD, 'other']), keys, idOpts)).rejects.toThrow(/azp/)
        await expect(verifySsoIdToken(await idToken({ azp: 'other' }, [AUD, 'other']), keys, idOpts)).rejects.toThrow(/azp/)
        await expect(verifySsoIdToken(await idToken({ azp: AUD }, [AUD, 'other']), keys, idOpts)).resolves.toMatchObject({ sub: 'u1' })
    })

    it('with maxAge, requires an auth_time no older than maxAge', async () => {
        const now = Math.floor(Date.now() / 1000)
        const opts = { ...idOpts, maxAge: 300 }
        await expect(verifySsoIdToken(await idToken({ auth_time: now - 60 }, AUD), keys, opts)).resolves.toMatchObject({ sub: 'u1' })
        await expect(verifySsoIdToken(await idToken({ auth_time: now - 3600 }, AUD), keys, opts)).rejects.toThrow(/auth_time/)
        await expect(verifySsoIdToken(await idToken({}, AUD), keys, opts)).rejects.toThrow(/auth_time/)
        await expect(verifySsoIdToken(await idToken({ auth_time: String(now) }, AUD), keys, opts)).rejects.toThrow(/auth_time/)
        await expect(verifySsoIdToken(await idToken({ auth_time: now - 3600 }, AUD), keys, { ...idOpts, maxAge: null })).resolves.toMatchObject({ sub: 'u1' })
    })

    it('rejects an azp for another client even with one audience', async () => {
        await expect(verifySsoIdToken(await idToken({ azp: 'other' }, AUD), keys, idOpts)).rejects.toThrow(/azp/)
        await expect(verifySsoIdToken(await idToken({}, AUD), keys, idOpts)).resolves.toMatchObject({ sub: 'u1' })
    })
})

describe('sealSsoToken', () => {
    it('round-trips and fails closed with another secret or tampering', () => {
        const sealed = sealSsoToken('token-value', 'secret-a')
        expect(sealed).not.toContain('token-value')
        expect(openSsoToken(sealed, 'secret-a')).toBe('token-value')
        expect(openSsoToken(sealed, 'secret-b')).toBeNull()
        expect(openSsoToken(`${sealed.slice(0, -2)}xx`, 'secret-a')).toBeNull()
        expect(openSsoToken('garbage', 'secret-a')).toBeNull()
        // A truncated GCM tag is refused, never checked on its first bytes only.
        const [iv, tag, data] = sealed.split('.')
        const shortTag = Buffer.from(tag!, 'base64url').subarray(0, 4).toString('base64url')
        expect(openSsoToken([iv, shortTag, data].join('.'), 'secret-a')).toBeNull()
    })
})
