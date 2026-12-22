---
"battlestack": minor
---

- `shared:ci` 1.2.0 checks before `git push` instead of on commit: lint, typecheck
  and the `unit` and `nuxt` tests, the steps the Lint & Test workflow runs
  except e2e. Commits are no longer checked. Skip once with
  `git push --no-verify`. Run `battlestack pull` to switch an existing project.
