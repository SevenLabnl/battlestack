---
"battlestack": minor
---

### Breaking changes

- `nuxt4:auth-2fa` 1.3.0: a 2FA code works once, and turning 2FA off or making
  new backup codes asks for a current code (5 tries per 15 minutes). Codes are
  accepted within ±60 seconds again (±30 with `NUXT_TOTP_STRICT=true`); they
  were accepted within about 2 seconds. After `battlestack pull`, run
  `battlestack db:generate`, commit the migration and deploy it with the app:
  signing in with a 2FA code fails until `totp_secrets.last_used_step` exists.
