---
"battlestack": patch
---

- `battlestack remove nuxt4:audit-log` no longer breaks the build of a project
  with `nuxt4:auth`. It used to delete `server/utils/audit.ts` while the auth
  code still imports it; a version that does nothing now takes its place.
