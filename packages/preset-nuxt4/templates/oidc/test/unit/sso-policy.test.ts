import { describe, expect, it } from 'vitest'
import { failedCheckEndsSession, parseSsoConfig, refreshFailureEndsSession, SSO_MAX_FAILED_CHECKS, ssoAccountDecision, ssoNeedsInteraction, ssoReturnPath, ssoSessionDecision, ssoSilentAllowed } from '../../server/utils/sso-policy.js'

const BASE = {
    issuer: 'https://auth.example.test/application/o/app/',
    clientId: 'client-1',
    clientSecret: 'secret',
    redirectUrl: 'https://app.example.test/api/auth/sso/callback',
}

describe('parseSsoConfig', () => {
    it('is null until the four required values are set', () => {
        expect(parseSsoConfig(undefined)).toBeNull()
        expect(parseSsoConfig({ ...BASE, clientSecret: '' })).toBeNull()
    })

    it('fills the defaults', () => {
        expect(parseSsoConfig(BASE)).toEqual({
            ...BASE,
            postLogoutRedirectUrl: 'https://app.example.test/login',
            scopes: 'openid email profile offline_access',
            roleMap: '',
            revalidateMinutes: 15,
            linkByEmail: false,
            maxAgeSeconds: null,
            prompt: '',
        })
    })

    it('reads max_age and prompt, treating empty and 0 as off', () => {
        expect(parseSsoConfig({ ...BASE, maxAgeSeconds: '3600', prompt: ' login ' })).toMatchObject({ maxAgeSeconds: 3600, prompt: 'login' })
        expect(parseSsoConfig({ ...BASE, maxAgeSeconds: 600 })?.maxAgeSeconds).toBe(600)
        expect(parseSsoConfig({ ...BASE, maxAgeSeconds: 0 })?.maxAgeSeconds).toBeNull()
        expect(parseSsoConfig({ ...BASE, maxAgeSeconds: '' })?.maxAgeSeconds).toBeNull()
        expect(parseSsoConfig({ ...BASE, prompt: 'login  consent' })?.prompt).toBe('login consent')
    })

    it('throws on an unusable max_age or prompt instead of silently not sending it', () => {
        expect(() => parseSsoConfig({ ...BASE, maxAgeSeconds: '1h' })).toThrow(/NUXT_SSO_MAX_AGE_SECONDS/)
        expect(() => parseSsoConfig({ ...BASE, maxAgeSeconds: -5 })).toThrow(/NUXT_SSO_MAX_AGE_SECONDS/)
        expect(() => parseSsoConfig({ ...BASE, prompt: 'none' })).toThrow(/NUXT_SSO_PROMPT/)
        expect(() => parseSsoConfig({ ...BASE, prompt: 'Login' })).toThrow(/NUXT_SSO_PROMPT/)
    })

    it('keeps the issuer and redirect URL as written, adding only the issuer\'s trailing slash', () => {
        const cfg = parseSsoConfig({ ...BASE, issuer: 'https://Auth.example.test/o/app' })
        expect(cfg?.issuer).toBe('https://Auth.example.test/o/app/')
        expect(cfg?.redirectUrl).toBe(BASE.redirectUrl)
    })

    it('reads an all-digit client id that destr turned into a number', () => {
        expect(parseSsoConfig({ ...BASE, clientId: 123456 })?.clientId).toBe('123456')
    })

    it('throws on a relative or non-http URL instead of returning a config that breaks later', () => {
        expect(() => parseSsoConfig({ ...BASE, redirectUrl: '/api/auth/sso/callback' })).toThrow(/NUXT_SSO_REDIRECT_URL/)
        expect(() => parseSsoConfig({ ...BASE, issuer: 'auth.example.test' })).toThrow(/NUXT_SSO_ISSUER/)
        expect(() => parseSsoConfig({ ...BASE, postLogoutRedirectUrl: 'login' })).toThrow(/POST_LOGOUT/)
        expect(() => parseSsoConfig({ ...BASE, redirectUrl: 'javascript:alert(1)' })).toThrow(/http/)
    })

    it('reads linkByEmail and revalidateMinutes from env strings', () => {
        const cfg = parseSsoConfig({ ...BASE, linkByEmail: 'true', revalidateMinutes: '5' })
        expect(cfg).toMatchObject({ linkByEmail: true, revalidateMinutes: 5 })
        expect(parseSsoConfig({ ...BASE, revalidateMinutes: '' })?.revalidateMinutes).toBe(15)
    })
})

describe('ssoSessionDecision', () => {
    const plain = { userExists: true, linked: false, fromSso: false }

    it('allows a session of an account without SSO', () => {
        expect(ssoSessionDecision(true, plain)).toBe('allow')
        expect(ssoSessionDecision(false, plain)).toBe('allow')
    })

    it('re-checks an SSO session, and ends it when SSO is not configured', () => {
        const sso = { userExists: true, linked: true, fromSso: true }
        expect(ssoSessionDecision(true, sso)).toBe('recheck')
        expect(ssoSessionDecision(false, sso)).toBe('end')
    })

    it('ends a non-SSO session of a linked account, configured or not', () => {
        const linked = { userExists: true, linked: true, fromSso: false }
        expect(ssoSessionDecision(true, linked)).toBe('end')
        expect(ssoSessionDecision(false, linked)).toBe('end')
    })

    it('lets a linked account keep a battlestack login session in dev only', () => {
        const linked = { userExists: true, linked: true, fromSso: false }
        expect(ssoSessionDecision(true, linked, true)).toBe('allow')
        expect(ssoSessionDecision(false, linked, true)).toBe('allow')
        expect(ssoSessionDecision(false, { ...linked, fromSso: true }, true)).toBe('end')
    })

    it('ends the session of a deleted user', () => {
        expect(ssoSessionDecision(true, { ...plain, userExists: false })).toBe('end')
    })
})

describe('refreshFailureEndsSession', () => {
    it('ends at once on a refusal only; other failures count as failed re-checks', () => {
        for (const status of [400, 401, 403]) expect(refreshFailureEndsSession(status)).toBe(true)
        for (const status of [undefined, 429, 500, 503]) expect(refreshFailureEndsSession(status)).toBe(false)
    })
})

describe('failedCheckEndsSession', () => {
    it('keeps the session through a short outage and ends it after a bounded number of failed re-checks in a row', () => {
        expect(SSO_MAX_FAILED_CHECKS).toBeGreaterThan(1)
        for (let n = 1; n < SSO_MAX_FAILED_CHECKS; n++) expect(failedCheckEndsSession(n)).toBe(false)
        expect(failedCheckEndsSession(SSO_MAX_FAILED_CHECKS)).toBe(true)
        expect(failedCheckEndsSession(SSO_MAX_FAILED_CHECKS + 1)).toBe(true)
    })
})

describe('ssoAccountDecision', () => {
    const facts = { linked: false, emailTaken: false, emailAccountHasIdentity: false, linkByEmail: false }

    it('uses the linked account', () => {
        expect(ssoAccountDecision({ ...facts, linked: true, emailTaken: true })).toBe('existing')
    })

    it('creates an account for a new email', () => {
        expect(ssoAccountDecision(facts)).toBe('create')
    })

    it('refuses a taken email unless linking is on', () => {
        expect(ssoAccountDecision({ ...facts, emailTaken: true })).toBe('email_in_use')
        expect(ssoAccountDecision({ ...facts, emailTaken: true, linkByEmail: true })).toBe('link')
    })

    it('never links an account that already has another identity at this provider', () => {
        expect(ssoAccountDecision({ ...facts, emailTaken: true, linkByEmail: true, emailAccountHasIdentity: true })).toBe('account_conflict')
    })
})

describe('ssoReturnPath', () => {
    it('keeps a page in the app, with its query and hash', () => {
        expect(ssoReturnPath('/orders/12?tab=notes#last')).toBe('/orders/12?tab=notes#last')
        expect(ssoReturnPath('/apiary')).toBe('/apiary')
    })

    it.each([
        'https://evil.test/',
        '//evil.test',
        '/\\evil.test',
        '/\t/evil.test',
        '/..//evil.test',
        '/%2e%2e//evil.test',
        'javascript:alert(1)',
    ])('never leaves the app: %j', (raw) => {
        expect(ssoReturnPath(raw)).toBe('/dashboard')
    })

    it.each([undefined, ['/a', '/b'], '', '/', '/login', '/x/../login?a=1', '/api/auth/logout', `/${'a'.repeat(2000)}`])(
        'uses the default for what is not a page to return to',
        (raw) => {
            expect(ssoReturnPath(raw)).toBe('/dashboard')
        },
    )
})

describe('silent sign-in', () => {
    it('is skipped right after an attempt, and when a prompt is configured', () => {
        expect(ssoSilentAllowed({ prompt: '' }, false)).toBe(true)
        expect(ssoSilentAllowed({ prompt: '' }, true)).toBe(false)
        expect(ssoSilentAllowed({ prompt: 'login' }, false)).toBe(false)
    })

    it('tells a missing provider session from a real failure', () => {
        expect(ssoNeedsInteraction('login_required')).toBe(true)
        expect(ssoNeedsInteraction('consent_required')).toBe(true)
        expect(ssoNeedsInteraction('access_denied')).toBe(false)
        expect(ssoNeedsInteraction(undefined)).toBe(false)
    })
})
