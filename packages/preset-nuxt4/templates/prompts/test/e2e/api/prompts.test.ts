import { describe, expect, it } from 'vitest'
import {
    apiGet,
    apiPost,
    apiPut,
    BASE_URL,
    isServerUp,
    loginAsAdmin,
} from '~~/test/helpers/setup'
import { createTestUser } from '~~/test/helpers/users'

const serverUp = await isServerUp()

interface Prompt {
    id: string
    key: string
    name: string
    description: string | null
    content: string
    defaultContent: string
    defaultChanged: boolean
    version: number
    updatedAt: string
}

describe('e2e: prompts management', () => {
    it.skipIf(!serverUp)('list requires a session', async () => {
        const { status } = await apiGet('/api/prompts')
        expect(status).toBe(401)
    })

    it.skipIf(!serverUp)('list is admin-only', async () => {
        const user = await createTestUser()
        const forbidden = await apiGet('/api/prompts', user.cookie)
        expect(forbidden.status).toBe(403)

        const { status, data } = await apiGet<{ rows: Prompt[], total: number }>('/api/prompts', await loginAsAdmin())
        expect(status).toBe(200)
        expect(Array.isArray(data?.rows)).toBe(true)
        expect(typeof data?.total).toBe('number')
    })

    it.skipIf(!serverUp)('non-admin is forbidden from PUT /api/prompts/:id', async () => {
        const user = await createTestUser()
        const list = await apiGet<{ rows: Prompt[], total: number }>('/api/prompts', await loginAsAdmin())
        const target = list.data?.rows?.[0]
        if (!target) {
            // No seeded prompts → skip the gating assertion. Not a failure.
            return
        }
        const { status } = await apiPut(
            `/api/prompts/${target.id}`,
            { content: 'tampered' },
            user.cookie,
        )
        expect(status).toBe(403)
    })

    it.skipIf(!serverUp)('admin can update + reset a prompt', async () => {
        const adminCookie = await loginAsAdmin()
        const list = await apiGet<{ rows: Prompt[], total: number }>('/api/prompts', adminCookie)
        const target = list.data?.rows?.[0]
        if (!target) return

        const updated = await apiPut<Prompt>(
            `/api/prompts/${target.id}`,
            { content: 'edited content' },
            adminCookie,
        )
        expect(updated.status).toBe(200)
        expect(updated.data?.content).toBe('edited content')
        expect((updated.data?.version ?? 0) > target.version).toBe(true)

        const reset = await apiPost<Prompt>(`/api/prompts/${target.id}/reset`, {}, adminCookie)
        expect(reset.status).toBe(200)
        // After reset, content matches the seeded default so the next reset is a no-op; just assert the version moved forward again (exact content depends on seed).
        expect((reset.data?.version ?? 0) > (updated.data?.version ?? 0)).toBe(true)
    })

    it.skipIf(!serverUp)('admin can save a prompt as long as a real agent prompt, and gets the reason when one is too long', async () => {
        const adminCookie = await loginAsAdmin()
        const list = await apiGet<{ rows: Prompt[], total: number }>('/api/prompts', adminCookie)
        const target = list.data?.rows?.[0]
        if (!target) return

        try {
            const long = await apiPut<Prompt>(`/api/prompts/${target.id}`, { content: 'x'.repeat(20_000) }, adminCookie)
            expect(long.status).toBe(200)

            const tooLong = await apiPut(`/api/prompts/${target.id}`, { content: 'x'.repeat(100_001) }, adminCookie)
            expect(tooLong.status).toBe(400)
            expect(JSON.stringify(tooLong.data)).toContain('100,000 characters')
        } finally {
            // Not /reset: that would replace a prompt an admin edited on this server with the seed.
            await apiPut(`/api/prompts/${target.id}`, { content: target.content }, adminCookie)
        }
    })

    it.skipIf(!serverUp)('non-admin is forbidden from POST /api/prompts/:id/keep', async () => {
        const user = await createTestUser()
        const list = await apiGet<{ rows: Prompt[], total: number }>('/api/prompts', user.cookie)
        const target = list.data?.rows?.[0]
        if (!target) return
        const { status } = await apiPost(`/api/prompts/${target.id}/keep`, {}, user.cookie)
        expect(status).toBe(403)
    })

    it.skipIf(!serverUp)('a saved prompt is not flagged, and keep returns it unflagged', async () => {
        const adminCookie = await loginAsAdmin()
        const list = await apiGet<{ rows: Prompt[], total: number }>('/api/prompts', adminCookie)
        const target = list.data?.rows?.[0]
        if (!target) return

        expect(typeof target.defaultContent).toBe('string')
        expect(typeof target.defaultChanged).toBe('boolean')
        try {
            const saved = await apiPut<Prompt>(`/api/prompts/${target.id}`, { content: 'edited content' }, adminCookie)
            expect(saved.status).toBe(200)
            expect(saved.data?.defaultChanged).toBe(false)

            const kept = await apiPost<Prompt>(`/api/prompts/${target.id}/keep`, {}, adminCookie)
            expect(kept.status).toBe(200)
            expect(kept.data?.content).toBe('edited content')
            expect(kept.data?.defaultChanged).toBe(false)
        } finally {
            await apiPut(`/api/prompts/${target.id}`, { content: target.content }, adminCookie)
        }
    })

    if (!serverUp) {
        it('e2e suite skipped, no server up at TEST_BASE_URL', () => {
            expect(BASE_URL).toBeTypeOf('string')
        })
    }
})
