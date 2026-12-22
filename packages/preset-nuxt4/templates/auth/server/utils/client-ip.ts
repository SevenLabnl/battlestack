import { BlockList, isIP } from 'node:net'

const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i

/** Trims an address and unwraps an IPv4-mapped IPv6 address (`::ffff:10.0.0.1`). */
export function normalizeIp(raw: string): string {
    const trimmed = raw.trim()
    return IPV4_MAPPED.exec(trimmed)?.[1] ?? trimmed
}

function familyOf(ip: string): 'ipv4' | 'ipv6' | null {
    const family = isIP(ip)
    return family === 4 ? 'ipv4' : family === 6 ? 'ipv6' : null
}

/** Parses a comma-separated list of addresses and CIDR ranges. Throws on an invalid entry. */
export function parseTrustedProxies(list: string): BlockList {
    const blocks = new BlockList()
    for (const entry of list.split(',').map((s) => s.trim()).filter(Boolean)) {
        const [rawAddress = '', prefix, extra] = entry.split('/')
        const address = normalizeIp(rawAddress)
        const family = familyOf(address)
        const bits = Number(prefix)
        const maxBits = family === 'ipv4' ? 32 : 128
        if (!family || extra !== undefined || (prefix !== undefined && !(Number.isInteger(bits) && bits >= 0 && bits <= maxBits))) {
            throw new Error(`Invalid entry "${entry}" in NUXT_TRUSTED_PROXY_ADDRESSES: expected an IP address or CIDR range.`)
        }
        if (prefix === undefined) blocks.addAddress(address, family)
        else blocks.addSubnet(address, bits, family)
    }
    return blocks
}

function isTrusted(trusted: BlockList, ip: string): boolean {
    const family = familyOf(ip)
    return family !== null && trusted.check(ip, family)
}

/**
 * The forwarded header counts only when the socket peer is a trusted proxy. Its entries are read right to left,
 * because only the right-most ones were appended by proxies we trust; everything to their left is client input.
 */
export function resolveClientIp(peer: string, forwarded: string | undefined, trusted: BlockList): string {
    let client = normalizeIp(peer)
    if (!forwarded || !isTrusted(trusted, client)) return client
    const hops = forwarded.split(',').map(normalizeIp)
    for (let i = hops.length - 1; i >= 0; i--) {
        const hop = hops[i]!
        if (!familyOf(hop)) return client
        client = hop
        if (!isTrusted(trusted, hop)) return hop
    }
    return client
}
