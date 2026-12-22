---
"battlestack": patch
---

- `battlestack add` and `battlestack remove` leave the recorded version of every
  other feature as it is. Before, they recorded the versions installed on your
  machine: with a newer CLI than the project, the next `battlestack pull` saw
  those features as up to date and skipped their update, and with an older
  plugin it saw the project as being on the older version. If you ran `add` or
  `remove` after updating the CLI and before pulling, run
  `battlestack pull --force` once and review the diff. An older plugin now gives
  a warning with the command that updates it.
- `battlestack pull --template <id>` no longer stops with "run `battlestack pull`
  first" when the new template brings in user administration or two-factor auth
  and the project's `nuxt4:auth` is older.
