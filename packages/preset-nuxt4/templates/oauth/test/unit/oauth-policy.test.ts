import { describe, expect, it } from 'vitest'
import { normalizeEmail, oauthAccountDecision, oauthRefusalPath } from '../../server/utils/oauth-policy.js'

describe('oauthAccountDecision', () => {
    const facts = { linked: false, emailTaken: false, emailVerified: true, syntheticEmail: false, linkByEmail: false }

    it('uses the linked account whatever the email', () => {
        expect(oauthAccountDecision({ ...facts, linked: true, emailTaken: true, emailVerified: false })).toBe('existing')
    })

    it('creates an account for a new, verified email', () => {
        expect(oauthAccountDecision(facts)).toBe('create')
    })

    it('refuses to create an account from an unverified email', () => {
        expect(oauthAccountDecision({ ...facts, emailVerified: false })).toBe('email_unverified')
    })

    it('creates an account from GitHub\'s noreply stand-in', () => {
        expect(oauthAccountDecision({ ...facts, emailVerified: false, syntheticEmail: true })).toBe('create')
    })

    it('links a taken email only when linking is on and the email is verified', () => {
        expect(oauthAccountDecision({ ...facts, emailTaken: true })).toBe('email_in_use')
        expect(oauthAccountDecision({ ...facts, emailTaken: true, linkByEmail: true })).toBe('link')
        expect(oauthAccountDecision({ ...facts, emailTaken: true, linkByEmail: true, emailVerified: false })).toBe('email_in_use')
        expect(oauthAccountDecision({ ...facts, emailTaken: true, linkByEmail: true, syntheticEmail: true })).toBe('email_in_use')
    })
})

describe('oauthRefusalPath', () => {
    it('sends an SSO-only account to the SSO message', () => {
        expect(oauthRefusalPath('sso_required')).toBe('/login?sso_error=SSO_REQUIRED')
        expect(oauthRefusalPath('email_unverified')).toBe('/login?oauth_error=email_unverified')
    })
})

describe('normalizeEmail', () => {
    it('lowercases and trims, matching how signup stores emails', () => {
        expect(normalizeEmail(' Alice@Example.com ')).toBe('alice@example.com')
    })
})
