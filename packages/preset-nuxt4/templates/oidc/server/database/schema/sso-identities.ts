import { index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { users } from './users'
import { sessions } from './sessions'

/** A user's identity at an OpenID Connect provider, keyed on the provider's issuer and `sub`. */
export const ssoIdentities = pgTable('sso_identities', {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
        .notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    email: text('email').notNull(),
    groups: text('groups').array().notNull().default([]),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    lastLoginAt: timestamp('last_login_at').notNull().defaultNow(),
}, (t) => [
    uniqueIndex('sso_identities_issuer_subject_idx').on(t.issuer, t.subject),
    // One identity per provider per account: an email match never re-links an account to a second `sub`.
    uniqueIndex('sso_identities_user_issuer_idx').on(t.userId, t.issuer),
    index('sso_identities_user_id_idx').on(t.userId),
])

export type SsoIdentity = typeof ssoIdentities.$inferSelect

/**
 * One SSO sign-in, bound to the app session it created. Deleting the session ends the sign-in (cascade); the
 * back-channel logout and the periodic re-check delete sessions through it. Tokens are sealed with the client secret.
 */
export const ssoLogins = pgTable('sso_logins', {
    sessionId: uuid('session_id')
        .primaryKey()
        .references(() => sessions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
        .notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    sid: text('sid'),
    idToken: text('id_token').notNull(),
    refreshToken: text('refresh_token'),
    checkedAt: timestamp('checked_at').notNull().defaultNow(),
    /** Re-checks in a row that reached no verdict; reset by the next one that does. */
    failedChecks: integer('failed_checks').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => [
    index('sso_logins_issuer_sid_idx').on(t.issuer, t.sid),
    index('sso_logins_issuer_subject_idx').on(t.issuer, t.subject),
    index('sso_logins_user_id_idx').on(t.userId),
])

export type SsoLogin = typeof ssoLogins.$inferSelect

/** `jti` of each accepted back-channel logout token, kept until the token could no longer be accepted anyway. */
export const ssoLogoutTokens = pgTable('sso_logout_tokens', {
    issuer: text('issuer').notNull(),
    jti: text('jti').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
}, (t) => [
    primaryKey({ columns: [t.issuer, t.jti] }),
    index('sso_logout_tokens_expires_at_idx').on(t.expiresAt),
])
