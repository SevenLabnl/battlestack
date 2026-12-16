---
"battlestack": patch
---

- `battlestack pull`'s report has a new section, "Other changes to review",
  that lists the edits pull made to shared files: dependencies it removed
  from `package.json` or gave another range, keys it added to
  `nuxt.config.ts`, and lines it removed from `.gitignore`.
- `battlestack pull` no longer removes `.scannerwork` and `dependencycheck`
  from `.gitignore`, and keeps the order, comments and blank lines of the
  project's own entries. It only removes the patterns earlier battlestack
  versions wrote.
