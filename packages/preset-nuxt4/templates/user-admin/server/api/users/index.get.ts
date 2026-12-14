import { and, eq, gte, ilike, asc, desc, count } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#server/database/client'
import { users, Role } from '#server/database/schema/users'
import { requireRole } from '#server/utils/auth'

const querySchema = z.object({
    search: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    sort: z.enum(['email', 'name', 'role', 'createdAt']).default('createdAt'),
    order: z.enum(['asc', 'desc']).default('desc'),
    role: z.enum(Role).optional(),
    created: z.enum(['today', '7d', '30d']).optional(),
})

const CREATED_DAYS = { 'today': 0, '7d': 7, '30d': 30 } as const

// Start of the server's local day `days` ago.
function createdSince(days: number): Date {
    const since = new Date()
    since.setHours(0, 0, 0, 0)
    since.setDate(since.getDate() - days)
    return since
}

export default defineEventHandler(async (event) => {
    await requireRole(event, Role.Admin)

    const { search, limit, offset, sort, order, role, created } = await getValidatedQuery(event, querySchema.parse)

    const cols = {
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
    }

    // `id` as tiebreaker keeps offset pagination stable when the sort column has duplicates.
    const direction = order === 'asc' ? asc : desc
    const orderBy = [direction(cols[sort]), asc(users.id)]

    const where = and(
        search ? ilike(users.email, `%${search}%`) : undefined,
        role ? eq(users.role, role) : undefined,
        created ? gte(users.createdAt, createdSince(CREATED_DAYS[created])) : undefined,
    )

    const baseSelect = db.select(cols).from(users)
    const rowsQuery = where ? baseSelect.where(where) : baseSelect

    const baseCount = db.select({ n: count() }).from(users)
    const countQuery = where ? baseCount.where(where) : baseCount

    const [rows, totalRow] = await Promise.all([
        rowsQuery.orderBy(...orderBy).limit(limit).offset(offset),
        countQuery,
    ])

    return {
        rows,
        total: Number(totalRow[0]?.n ?? 0),
        limit,
        offset,
    }
})
