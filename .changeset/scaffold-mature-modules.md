---
"battlestack": patch
---

- A new project scaffolds again when a Nuxt module it adds had a release in the
  last 3 days. `nuxt4:scaffold` 1.3.1 installs the modules itself, so the
  release-age hold picks the newest release that is old enough, instead of
  letting `nuxi module add` pin the newest one, which the hold refused.
