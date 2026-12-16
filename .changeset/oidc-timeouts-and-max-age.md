---
"battlestack": minor
---

- `nuxt4:oidc` 1.1.0: calls to the provider time out after 10 seconds. When the
  provider cannot be reached, a session ends after three failed re-checks in a
  row (about 45 minutes with the defaults). New optional `NUXT_SSO_MAX_AGE_SECONDS`
  and `NUXT_SSO_PROMPT` ask the provider for a fresh sign-in. Run
  `battlestack pull`, then commit and deploy the migration it generates for
  `sso_logins.failed_checks`.
