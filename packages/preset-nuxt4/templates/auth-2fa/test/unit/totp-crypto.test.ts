import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { openTotpSecret, sealTotpSecret } from '../../server/utils/totp-crypto.js'

const KEY = randomBytes(32)

describe('sealTotpSecret', () => {
    it('opens with the key it was sealed with', () => {
        expect(openTotpSecret(sealTotpSecret('JBSWY3DPEHPK3PXP', KEY), KEY)).toBe('JBSWY3DPEHPK3PXP')
    })

    it('refuses another key or a changed ciphertext', () => {
        const sealed = sealTotpSecret('JBSWY3DPEHPK3PXP', KEY)
        expect(() => openTotpSecret(sealed, randomBytes(32))).toThrow()
        const last = sealed.slice(-2)
        const flipped = (Number.parseInt(last, 16) ^ 1).toString(16).padStart(2, '0')
        expect(() => openTotpSecret(`${sealed.slice(0, -2)}${flipped}`, KEY)).toThrow()
    })

    it('refuses a tag shorter than 16 bytes', () => {
        const [iv, tag, ct] = sealTotpSecret('JBSWY3DPEHPK3PXP', KEY).split(':')
        expect(() => openTotpSecret([iv, tag!.slice(0, 8), ct].join(':'), KEY))
            .toThrow('Invalid encrypted TOTP secret format')
    })
})
