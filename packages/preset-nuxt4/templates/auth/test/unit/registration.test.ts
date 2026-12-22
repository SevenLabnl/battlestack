import { describe, expect, it } from 'vitest'
import { isRegistrationBlockedByVerification, isRegistrationOpen } from '../../shared/utils/registration.js'

const VERIFIED = { authVerification: true, requireEmailVerification: true }

describe('isRegistrationOpen', () => {
    it('is closed while allowRegistration is off, whatever else is set', () => {
        expect(isRegistrationOpen({})).toBe(false)
        expect(isRegistrationOpen({ ...VERIFIED, allowUnverifiedRegistration: true })).toBe(false)
    })

    it('stays closed without enforced verification', () => {
        expect(isRegistrationOpen({ allowRegistration: true })).toBe(false)
        expect(isRegistrationOpen({ allowRegistration: true, authVerification: true, requireEmailVerification: false })).toBe(false)
    })

    it('ignores requireEmailVerification when the verification feature is not installed', () => {
        expect(isRegistrationOpen({ allowRegistration: true, requireEmailVerification: true })).toBe(false)
    })

    it('opens with enforced verification', () => {
        expect(isRegistrationOpen({ allowRegistration: true, ...VERIFIED })).toBe(true)
    })

    it('opens without verification only on the explicit opt-out', () => {
        expect(isRegistrationOpen({ allowRegistration: true, allowUnverifiedRegistration: true })).toBe(true)
        expect(isRegistrationOpen({ allowRegistration: true, allowUnverifiedRegistration: 'true' })).toBe(false)
    })
})

describe('isRegistrationBlockedByVerification', () => {
    it('flags only the case where the registration flag is on but signup stays closed', () => {
        expect(isRegistrationBlockedByVerification({})).toBe(false)
        expect(isRegistrationBlockedByVerification({ allowRegistration: true })).toBe(true)
        expect(isRegistrationBlockedByVerification({ allowRegistration: true, ...VERIFIED })).toBe(false)
    })
})
