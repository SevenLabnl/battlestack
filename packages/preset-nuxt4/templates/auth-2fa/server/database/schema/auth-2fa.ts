import { boolean, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { users } from './users'

export const totpSecrets = pgTable('totp_secrets', {
    userId: uuid('user_id')
        .primaryKey()
        .references(() => users.id, { onDelete: 'cascade' }),
    encryptedSecret: text('encrypted_secret').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    enabledAt: timestamp('enabled_at'),
    setupExpiresAt: timestamp('setup_expires_at'),
    /** TOTP time step of the last accepted code; codes from this step or earlier are refused. */
    lastUsedStep: integer('last_used_step'),
})

export const backupCodes = pgTable('backup_codes', {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
        .notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => [
    index('backup_codes_user_id_idx').on(t.userId),
])
