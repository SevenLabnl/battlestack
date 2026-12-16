---
"battlestack": minor
---

- Projects using Claude Code get a `REVIEW.md` at the root, which `/code-review`
  follows from the default branch. It lists what a review should flag in a
  battlestack project: missing auth or validation on server routes, environment
  variables Nuxt silently ignores, destructive migrations, state that breaks
  with several replicas and leftovers from `battlestack pull`. Edit it for your
  project; `battlestack pull` merges later changes into your version.
