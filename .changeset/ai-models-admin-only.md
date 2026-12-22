---
"battlestack": patch
---

- `nuxt4:mastra` 2.2.4: `GET /api/ai/models` now requires an admin session. It
  answered anyone before, signed out included, with the AI gateway's model
  list. It ships with the admin AI settings page now, so a project without
  `nuxt4:user-admin` no longer has the route. Existing projects get the change
  with `battlestack pull`, which removes an unchanged copy of the old route
  from projects without the admin pages.
