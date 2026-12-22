---
"battlestack": minor
---

- `battlestack remove` no longer refuses a feature that shares a file with
  another one. The other feature writes its own version back: for example,
  `battlestack remove nuxt4:storage` restores `nuxt4:dashboard-shell`'s profile
  page. An edited shared file is merged, or staged for a manual merge when no
  merge base is known, with exit code 2 and the file listed in
  `.battlestack/pull/REPORT.md`.
- Plugin features can declare `provides`: the features whose contract they
  fulfil in their place, such as `nuxt4:storage` on another storage backend. A
  provided id meets `requires` and orders like the feature it stands in for.
  `nuxt4:database` keeps `avatarKey` in `users.ts` when a feature provides
  `nuxt4:storage`, and `pull` repairs a dropped avatar column for such projects
  too. Run `battlestack pull`.
