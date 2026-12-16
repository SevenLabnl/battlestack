---
"battlestack": patch
---

- `nuxt4:user-admin` and `nuxt4:auth-2fa` write role, e-mail, password and 2FA
  changes to the audit log in the same transaction: when the audit row cannot
  be written, the change fails. A new role, e-mail or password set in user
  admin signs that user out of their other sessions. `audit_events` gets two
  indexes. Run `battlestack pull` (first, if `battlestack add` asks for it),
  then `battlestack db:generate`, and deploy the migration.
