---
"battlestack": minor
---

- `nuxt4:oidc` 1.2.0: set `NUXT_PUBLIC_SSO_AUTO_LOGIN=true` to skip the login
  page for visitors who are already signed in at the provider. They come back
  on the page they asked for; everyone else still gets `/login`. Off by
  default. Run `battlestack pull` to get it. If you changed
  `app/middleware/auth.global.ts`, merge the version `pull` stages.
- To open an app signed in from a portal, link to `/api/auth/sso/login`. The
  new `?to=/some/page` opens a specific page after sign-in.
