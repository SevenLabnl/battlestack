---
"battlestack": minor
---

- `battlestack pull` prints every breaking change since your project's versions
  in full, with what to do, and lists them first in `REPORT.md`. Each one comes
  back on every pull until you delete its line. `battlestack pull --dry-run`
  shows them before anything changes.
- The output, the report and the `battlestack-upgrade` skill tell an AI agent
  that runs the pull to pass the breaking changes on to you, and not to deploy
  before you confirm.
- Plugin features can declare `breakingChanges`.
