import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const SSO = path.resolve(here, '../templates/oidc/server/utils/sso.ts')
const SCHEMA = path.resolve(here, '../templates/oidc/server/database/schema/sso-identities.ts')

describe('nuxt4:oidc provider calls', () => {
    it('bounds every provider request with a timeout and no retry', async () => {
        const src = await readFile(SSO, 'utf8')
        const calls = src.split('$fetch<').slice(1)
        expect(calls).toHaveLength(3)
        for (const call of calls) {
            const options = call.slice(0, call.indexOf('})') + 2)
            expect(options).toMatch(/timeout: PROVIDER_TIMEOUT_MS/)
            expect(options).toMatch(/retry: 0/)
        }
    })

    it('sends max_age and prompt when set and checks auth_time at sign-in', async () => {
        const src = await readFile(SSO, 'utf8')
        expect(src).toMatch(/cfg\.maxAgeSeconds \? \{ max_age: String\(cfg\.maxAgeSeconds\) \}/)
        expect(src).toMatch(/const prompt = attempt\.silent \? 'none' : cfg\.prompt[\s\S]*prompt \? \{ prompt \}/)
        expect(src).toMatch(/verifySsoIdToken\([\s\S]*?maxAge: cfg\.maxAgeSeconds/)
    })

    it('counts failed re-checks instead of keeping the session indefinitely', async () => {
        const src = await readFile(SSO, 'utf8')
        expect(src).not.toMatch(/keeping the session'/)
        expect(src.match(/return recheckFailed\(/g)).toHaveLength(2)
        expect(src).toMatch(/failedChecks: sql`\$\{ssoLogins\.failedChecks\} \+ 1`/)
        expect(src).toMatch(/failedCheckEndsSession\(row\.failedChecks\)/)
        expect(await readFile(SCHEMA, 'utf8')).toMatch(/failedChecks: integer\('failed_checks'\)\.notNull\(\)\.default\(0\)/)
    })

    it('reads the role once per guarded request', async () => {
        const src = await readFile(SSO, 'utf8')
        const allowed = src.slice(src.indexOf('export async function ssoSessionAllowed('), src.indexOf('async function endSsoSession'))
        expect(allowed.match(/\.select\(/g)).toHaveLength(1)
    })
})
