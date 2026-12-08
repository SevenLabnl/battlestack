---
"battlestack": patch
---

- CLI status lines no longer end in a doubled or stray period when the
  message already ends in punctuation, as in
  `A plugin update is available:.` or `cannot be detected..`.
- Core debug lines such as `migrated legacy "nuxt" manifest to "nuxt4"` only
  show with `--debug`.
- When `eslint --fix` exits with errors it cannot fix, the warning and the
  pull report say so, instead of quoting eslint's last line, which read as a
  success next to a failed exit code.
