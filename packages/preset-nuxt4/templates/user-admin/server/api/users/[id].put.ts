import { and, eq, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#server/database/client'
import { users, Role } from '#server/database/schema/users'
import { sessions } from '#server/database/schema/sessions'
import { hashUserPassword } from '#server/utils/password'
import { checkPasswordPolicy } from '#shared/utils/password-policy'
import { requireRouterParam } from '#server/utils/auth'
import { logAuditInTx } from '#server/utils/audit-bridge'

const schema = z.strictObject({
    email: z.email().toLowerCase().trim().optional(),
    name: z.string().max(80).optional(),
    password: z.string().min(1).optional(),
    role: z.enum(Role).optional(),
})

export default defineEventHandler(async (event) => {
    const session = await requireUserSession(event)
    const id = requireRouterParam(event, 'id')

    const isAdmin = session.user.role === Role.Admin
    const isSelf = session.user.id === id

    if (!isAdmin && !isSelf) {
        throw createError({ statusCode: 403, statusMessage: 'Insufficient permissions' })
    }

    const body = await readValidatedBody(event, schema.parse)

    if (body.role !== undefined && !isAdmin) {
        throw createError({
            statusCode: 403,
            statusMessage: 'Only admins may change role',
        })
    }

    if (body.password) {
        const policy = checkPasswordPolicy(body.password)
        if (!policy.valid) {
            throw createError({
                statusCode: 400,
                statusMessage: policy.error,
                data: { passwordPolicy: policy.code },
            })
        }
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() }
    if (body.email !== undefined) patch.email = body.email
    if (body.name !== undefined) patch.name = body.name
    if (body.password) patch.passwordHash = await hashUserPassword(body.password)
    if (body.role !== undefined) patch.role = body.role

    const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1)
    if (!existing) throw createError({ statusCode: 404, statusMessage: 'User not found' })

    const credentialsChanged = !!body.password || (body.email !== undefined && body.email !== existing.email)
    const roleChanged = body.role !== undefined && body.role !== existing.role
    const updated = await db.transaction(async (tx) => {
        const [row] = await tx.update(users).set(patch).where(eq(users.id, id)).returning({
            id: users.id,
            email: users.email,
            name: users.name,
            role: users.role,
            createdAt: users.createdAt,
        })
        // A reset link already mailed (possibly to the old address) must not outlive the change. Raw SQL: the
        // table's schema module only exists when nuxt4:auth-recovery is installed.
        if (row && credentialsChanged && useRuntimeConfig().public.authRecovery === true) {
            await tx.execute(sql`DELETE FROM password_reset_tokens WHERE user_id = ${id}`)
        }
        if (!row) return row
        // The sealed cookie carries the role, so other sign-ins must not outlive a new role, address or password.
        if (credentialsChanged || roleChanged) {
            const currentId = (session.secure as { sessionId?: string } | undefined)?.sessionId
            await tx
                .delete(sessions)
                .where(isSelf && currentId ? and(eq(sessions.userId, id), ne(sessions.id, currentId)) : eq(sessions.userId, id))
        }
        if (body.email && body.email !== existing.email) {
            await logAuditInTx(tx, event, 'user.email.changed', id, {
                from: existing.email,
                to: body.email,
                changedBy: session.user.id,
            })
        }
        if (body.password) {
            await logAuditInTx(tx, event, 'user.password.changed', id, { changedBy: session.user.id })
        }
        if (roleChanged) {
            await logAuditInTx(tx, event, 'user.role.changed', id, {
                from: existing.role,
                to: body.role,
                changedBy: session.user.id,
            })
        }
        return row
    })

    if (!updated) throw createError({ statusCode: 500, statusMessage: 'Update failed' })
    if (isSelf) {
        await setUserSession(event, { user: { ...session.user, email: updated.email, name: updated.name, role: updated.role as Role } })
    }

    return updated
})
