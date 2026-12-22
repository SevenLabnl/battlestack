---
"battlestack": minor
---

### Breaking changes

- Self-service signup (`NUXT_PUBLIC_ALLOW_REGISTRATION=true`) now also needs
  `nuxt4:auth-verification` with `NUXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION=true`.
  Otherwise `/signup` returns 404 after `battlestack pull`. Set
  `NUXT_PUBLIC_ALLOW_UNVERIFIED_REGISTRATION=true` to keep signup without
  e-mail verification. Projects with registration off see no change.
