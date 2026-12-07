import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
    apiDelete,
    apiGet,
    apiPost,
    apiPut,
    BASE_URL,
    isServerUp,
    loginAsAdmin,
} from '~~/test/helpers/setup'
import { createTestUser } from '~~/test/helpers/users'

const serverUp = await isServerUp()

describe('e2e: user admin CRUD', () => {
    it.skipIf(!serverUp)('admin lists users', async () => {
        const cookie = await loginAsAdmin()
        const { status, data } = await apiGet<{
            rows: Array<{ id: string }>
            total: number
            limit: number
            offset: number
        }>('/api/users', cookie)
        expect(status).toBe(200)
        expect(Array.isArray(data?.rows)).toBe(true)
        expect(typeof data?.total).toBe('number')
    })

    it.skipIf(!serverUp)('admin lists users sorted by email', async () => {
        const cookie = await loginAsAdmin()
        // Two addresses that differ in one letter, so every database collation orders them alike.
        const tag = randomUUID()
        const first = await createTestUser({ email: `sort-a-${tag}@example.com` })
        const second = await createTestUser({ email: `sort-b-${tag}@example.com` })
        for (const order of ['asc', 'desc'] as const) {
            const { status, data } = await apiGet<{ rows: Array<{ email: string }> }>(
                `/api/users?sort=email&order=${order}&search=${tag}`,
                cookie,
            )
            expect(status).toBe(200)
            const expected = [first.email, second.email]
            expect(data!.rows.map((r) => r.email)).toEqual(order === 'asc' ? expected : expected.reverse())
        }
    })

    it.skipIf(!serverUp)('admin filters users by role and creation date', async () => {
        const cookie = await loginAsAdmin()
        await createTestUser({ role: 'user' })
        const { status, data } = await apiGet<{ rows: Array<{ role: string }>, total: number }>(
            '/api/users?role=user&created=today',
            cookie,
        )
        expect(status).toBe(200)
        expect(data!.total).toBeGreaterThan(0)
        expect(data!.rows.every((r) => r.role === 'user')).toBe(true)

        const invalid = await apiGet('/api/users?created=yesterday', cookie)
        expect(invalid.status).toBe(400)
    })

    it.skipIf(!serverUp)('rejects an unknown sort column', async () => {
        const cookie = await loginAsAdmin()
        const { status } = await apiGet('/api/users?sort=password', cookie)
        expect(status).toBe(400)
    })

    it.skipIf(!serverUp)('non-admin is forbidden from /api/users', async () => {
        const newUser = await createTestUser({ role: 'user' })
        const { status } = await apiGet('/api/users', newUser.cookie)
        expect(status).toBe(403)
    })

    it.skipIf(!serverUp)('admin can create, update and delete a user', async () => {
        const adminCookie = await loginAsAdmin()
        const created = await apiPost<{ id: string }>(
            '/api/users',
            { name: 'Test User', email: `test-${randomUUID()}@example.com`, password: 'Mountain-Pine42!', role: 'user' },
            adminCookie,
        )
        expect(created.status).toBeLessThan(400)
        const newUser = { id: created.data!.id }

        const updated = await apiPut(
            `/api/users/${newUser.id}`,
            { name: 'Updated Name' },
            adminCookie,
        )
        expect(updated.status).toBe(200)

        const removed = await apiDelete(`/api/users/${newUser.id}`, adminCookie)
        expect(removed.status).toBeLessThan(400)
    })

    it.skipIf(!serverUp)('rejects payload with invalid role', async () => {
        const cookie = await loginAsAdmin()
        const { status } = await apiPost(
            '/api/users',
            {
                name: 'Bad',
                email: `e2e-bad-${Date.now()}@example.com`,
                password: 'Mountain-Pine42!',
                role: 'wizard',
            },
            cookie,
        )
        expect(status).toBeGreaterThanOrEqual(400)
        expect(status).toBeLessThan(500)
    })

    if (!serverUp) {
        it('e2e suite skipped, no server up at TEST_BASE_URL', () => {
            expect(BASE_URL).toBeTypeOf('string')
        })
    }
})
