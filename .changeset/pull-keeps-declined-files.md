---
"battlestack": minor
---

- `battlestack pull` no longer brings back chat files a project deleted while
  they were part of `nuxt4:mastra`. When it adds `nuxt4:chat`, those files stay
  deleted, are recorded as declined in the manifest and are listed under "Not
  restored" in `REPORT.md`. Later pulls leave them deleted, and
  `battlestack doctor` shows them as declined instead of missing.
- New command `battlestack restore <path>` brings a declined file back.
- Plugin features can set `splitFrom` to the feature they were split out of, so
  the same applies to their files.
