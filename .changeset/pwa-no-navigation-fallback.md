---
"battlestack": patch
---

- `nuxt4:pwa`: the service worker no longer precaches HTML or answers page
  loads with `/`, which kept it from installing on a server-rendered app.
  `battlestack pull` updates `nuxt.config.ts` while it still has the old
  defaults.
