import { beforeEach, describe, expect, it, vi } from 'vitest'

const argon = vi.hoisted(() => ({
    hash: vi.fn(async (plain: string) => `hashed:${plain}`),
    verify: vi.fn(async (stored: string, plain: string) => stored === `hashed:${plain}`),
}))
vi.mock('@node-rs/argon2', () => argon)

const { verifyUserPassword } = await import('../../server/utils/password.js')

describe('verifyUserPassword', () => {
    beforeEach(() => {
        argon.verify.mockClear()
    })

    it('checks a stored hash', async () => {
        expect(await verifyUserPassword('hashed:right', 'right')).toBe(true)
        expect(await verifyUserPassword('hashed:right', 'wrong')).toBe(false)
    })

    it.each([undefined, null, ''])('still runs argon2 when there is no hash (%s), so an unknown account costs the same time', async (stored) => {
        expect(await verifyUserPassword(stored, 'anything')).toBe(false)
        expect(argon.verify).toHaveBeenCalledTimes(1)
    })
})
