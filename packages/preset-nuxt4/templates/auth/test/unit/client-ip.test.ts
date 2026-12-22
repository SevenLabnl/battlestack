import { describe, expect, it } from 'vitest'
import { normalizeIp, parseTrustedProxies, resolveClientIp } from '../../server/utils/client-ip.js'

const NONE = parseTrustedProxies('')
const PROXIES = parseTrustedProxies('10.0.0.0/8, 192.0.2.7, 2001:db8::/32')

describe('resolveClientIp', () => {
    it('ignores the forwarded header when no proxy is trusted', () => {
        expect(resolveClientIp('203.0.113.9', '198.51.100.1', NONE)).toBe('203.0.113.9')
    })

    it('ignores the forwarded header from a peer that is not a trusted proxy', () => {
        expect(resolveClientIp('203.0.113.9', '198.51.100.1', PROXIES)).toBe('203.0.113.9')
    })

    it('takes the right-most untrusted entry, not the client-supplied left-most one', () => {
        expect(resolveClientIp('10.1.2.3', '1.1.1.1, 198.51.100.1', PROXIES)).toBe('198.51.100.1')
        expect(resolveClientIp('10.1.2.3', '1.1.1.1, 198.51.100.1, 192.0.2.7, 10.9.9.9', PROXIES)).toBe('198.51.100.1')
    })

    it('returns the left-most entry when every hop is trusted', () => {
        expect(resolveClientIp('10.1.2.3', '10.0.0.5, 10.0.0.6', PROXIES)).toBe('10.0.0.5')
    })

    it('stops at a malformed entry and keeps the last trusted hop', () => {
        expect(resolveClientIp('10.1.2.3', 'not-an-ip, 10.0.0.5', PROXIES)).toBe('10.0.0.5')
        expect(resolveClientIp('10.1.2.3', 'garbage', PROXIES)).toBe('10.1.2.3')
    })

    it('matches an IPv4-mapped IPv6 peer against an IPv4 range', () => {
        expect(resolveClientIp('::ffff:10.1.2.3', '198.51.100.1', PROXIES)).toBe('198.51.100.1')
        expect(resolveClientIp('::ffff:203.0.113.9', '198.51.100.1', PROXIES)).toBe('203.0.113.9')
    })

    it('handles IPv6 proxies and clients', () => {
        expect(resolveClientIp('2001:db8::1', '2001:db9::42', PROXIES)).toBe('2001:db9::42')
    })

    it('works with a single-value header such as cf-connecting-ip', () => {
        expect(resolveClientIp('192.0.2.7', '198.51.100.1', PROXIES)).toBe('198.51.100.1')
    })
})

describe('parseTrustedProxies', () => {
    it('rejects entries that are not an address or CIDR range', () => {
        expect(() => parseTrustedProxies('proxy.example.com')).toThrow(/NUXT_TRUSTED_PROXY_ADDRESSES/)
        expect(() => parseTrustedProxies('10.0.0.0/33')).toThrow()
        expect(() => parseTrustedProxies('10.0.0.0/x')).toThrow()
        expect(() => parseTrustedProxies('10.0.0.0/8/8')).toThrow()
    })
})

describe('normalizeIp', () => {
    it('unwraps IPv4-mapped addresses and leaves others alone', () => {
        expect(normalizeIp(' ::ffff:127.0.0.1 ')).toBe('127.0.0.1')
        expect(normalizeIp('::1')).toBe('::1')
    })
})
