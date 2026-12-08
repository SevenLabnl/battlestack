---
"battlestack": patch
---

- `battlestack pull` no longer downgrades a feature when the plugin or CLI
  on your machine is older than the version the project records, for
  example after a teammate pulled with a newer plugin. It leaves that
  feature's files and version as they are, says which feature it skipped
  and that you should run `battlestack plugin update` (or
  `battlestack self-update` for a feature the CLI ships), lists the same in
  `REPORT.md`, and exits with code 2.
