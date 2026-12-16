import type { BlockList } from 'node:net'
import type { H3Event } from 'h3'
import { parseTrustedProxies, resolveClientIp } from '#server/utils/client-ip'

let parsed: { list: string, trusted: BlockList } | undefined
let warnedUntrustedHeader = false

/** The client address: the socket peer, or the forwarded header when that peer is listed in `NUXT_TRUSTED_PROXY_ADDRESSES`. */
export function getClientIP(event: H3Event): string {
    const config = useRuntimeConfig(event)
    const list = String(config.trustedProxyAddresses ?? '')
    if (!parsed || parsed.list !== list) parsed = { list, trusted: parseTrustedProxies(list) }
    const { trusted } = parsed

    const peer = event.node.req.socket?.remoteAddress
    if (!peer) return 'unknown'
    const header = String(config.clientIpHeader || 'x-forwarded-for').toLowerCase()
    const forwarded = getRequestHeader(event, header)

    if (forwarded && !list && !import.meta.dev && !warnedUntrustedHeader) {
        warnedUntrustedHeader = true
        console.warn(
            `[auth] Requests carry ${header} but NUXT_TRUSTED_PROXY_ADDRESSES is empty, so the header is ignored and every `
            + 'client behind the proxy shares one rate-limit bucket. List the proxy addresses to fix this.',
        )
    }
    return resolveClientIp(peer, forwarded, trusted)
}
