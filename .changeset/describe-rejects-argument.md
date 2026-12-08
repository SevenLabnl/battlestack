---
"battlestack": patch
---

- `battlestack describe` rejects an argument such as a feature id with a
  usage error instead of ignoring it. It describes the current project; run
  `battlestack features` to list the features.
