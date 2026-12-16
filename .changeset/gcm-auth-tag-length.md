---
"battlestack": patch
---

- `nuxt4:auth-2fa` and `nuxt4:oidc` decrypt AES-256-GCM values only with a
  full 16-byte authentication tag. Before, Node also accepted a tag cut down to
  4 bytes, and Semgrep's `gcm-no-tag-length` rule failed CI in generated
  projects. Run `battlestack pull`. Existing TOTP secrets and SSO tokens keep
  working, because they were written with a 16-byte tag.
