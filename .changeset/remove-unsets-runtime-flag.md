---
"battlestack": minor
---

- `battlestack remove` now also removes the feature's flag from
  `runtimeConfig.public` in `nuxt.config.ts`. Removing `nuxt4:chat` used to
  leave `chat: true` behind, so the layout kept linking to a chat page that
  no longer existed.
- Plugin features can do the same through a new optional `remove` hook, which
  runs after the feature's files are deleted.
