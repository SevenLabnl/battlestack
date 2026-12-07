import { describe, expect, it } from 'vitest'
import { parseSsoRoleMap, resolveSsoRole, ssoGroupsClaim } from '../../server/utils/sso-roles.js'

const ROLES = ['admin', 'user'] as const

describe('parseSsoRoleMap', () => {
    it('parses ordered group=role rules and ignores blanks', () => {
        expect(parseSsoRoleMap(' app-admin=admin, ,acme-staff=user ', ROLES)).toEqual([
            { group: 'app-admin', role: 'admin' },
            { group: 'acme-staff', role: 'user' },
        ])
    })

    it('splits at the last = so a group may contain one', () => {
        expect(parseSsoRoleMap('a=b=admin', ROLES)).toEqual([{ group: 'a=b', role: 'admin' }])
    })

    it('rejects unknown roles and malformed entries', () => {
        expect(() => parseSsoRoleMap('x=owner', ROLES)).toThrow(/Unknown role/)
        expect(() => parseSsoRoleMap('no-equals', ROLES)).toThrow(/Invalid/)
        expect(() => parseSsoRoleMap('=admin', ROLES)).toThrow(/Invalid/)
    })

    it('treats an empty map as no rules', () => {
        expect(parseSsoRoleMap('', ROLES)).toEqual([])
    })
})

describe('resolveSsoRole', () => {
    const rules = parseSsoRoleMap('app-admin=admin,acme-staff-admin=admin,app-user=user,acme-staff=user', ROLES)

    it('takes the first matching rule', () => {
        expect(resolveSsoRole(rules, ['acme-staff', 'acme-staff-admin'])).toBe('admin')
        expect(resolveSsoRole(rules, ['app-user'])).toBe('user')
    })

    it('returns null without a matching group', () => {
        expect(resolveSsoRole(rules, ['other'])).toBeNull()
        expect(resolveSsoRole([], ['app-admin'])).toBeNull()
    })
})

describe('ssoGroupsClaim', () => {
    it('keeps strings only', () => {
        expect(ssoGroupsClaim(['a', 1, null, 'b'])).toEqual(['a', 'b'])
        expect(ssoGroupsClaim('a')).toEqual([])
        expect(ssoGroupsClaim(undefined)).toEqual([])
    })
})
