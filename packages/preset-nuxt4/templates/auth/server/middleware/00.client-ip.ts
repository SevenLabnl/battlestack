import { getClientIP } from '#server/utils/request-ip'

// h3's `getRequestIP` returns this before any header, so the audit log records the same address.
export default defineEventHandler((event) => {
    const ip = getClientIP(event)
    if (ip !== 'unknown') event.context.clientAddress = ip
})
