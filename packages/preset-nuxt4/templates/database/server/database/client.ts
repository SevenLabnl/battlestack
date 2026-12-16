import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

// `process.env`, not `useRuntimeConfig()`, because this module also runs outside Nitro (the `db:seed` runner via tsx),
// where `useRuntimeConfig` is undefined. Safe here: server bundles never substitute `process.env.*` at build time.
const url = process.env.NUXT_DATABASE_URL
if (!url) {
    throw new Error('NUXT_DATABASE_URL is not set in `.env`.')
}

/** `0` is kept rather than defaulted: it disables the timeout. */
function envInt(name: string, fallback: number): number {
    const raw = process.env[name]?.trim()
    if (!raw) return fallback
    const n = Number(raw)
    return Number.isInteger(n) && n >= 0 ? n : fallback
}

const statementTimeoutMs = envInt('NUXT_DATABASE_STATEMENT_TIMEOUT_MS', 30_000)

// Per replica, so the database sees replicas x this, plus one LISTEN connection each.
const client = postgres(url, {
    max: Number(process.env.NUXT_DATABASE_POOL_MAX) || 10,
    connect_timeout: envInt('NUXT_DATABASE_CONNECT_TIMEOUT_SECONDS', 10),
    idle_timeout: envInt('NUXT_DATABASE_IDLE_TIMEOUT_SECONDS', 60),
    // Sent as a startup parameter, which PgBouncer refuses by default; `0` leaves it out.
    ...(statementTimeoutMs > 0 ? { connection: { statement_timeout: statementTimeoutMs } } : {}),
})
export const db = drizzle(client)

/** Raw postgres-js client, for LISTEN/NOTIFY and other statements drizzle doesn't model. */
export { client as sql }

export async function closeDb(): Promise<void> {
    await client.end({ timeout: 5 })
}
