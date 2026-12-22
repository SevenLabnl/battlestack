---
"battlestack": patch
---

### Breaking changes

- `nuxt4:database` sets connect, idle and statement timeouts on the pool
  (`NUXT_DATABASE_CONNECT_TIMEOUT_SECONDS` 10, `NUXT_DATABASE_IDLE_TIMEOUT_SECONDS`
  60, `NUXT_DATABASE_STATEMENT_TIMEOUT_MS` 30000; `0` turns one off). PgBouncer
  refuses `statement_timeout` at connect: behind it, set
  `NUXT_DATABASE_STATEMENT_TIMEOUT_MS=0` or add `statement_timeout` to
  `ignore_startup_parameters` before you deploy.

### All changes

- A boot task that fails, such as the migration, is retried with backoff
  instead of leaving the app unready until a restart. Run `battlestack pull`.
