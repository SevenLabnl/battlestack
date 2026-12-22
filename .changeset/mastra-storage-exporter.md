---
"battlestack": patch
---

- `nuxt4:mastra` 2.2.4: `server/mastra/index.ts` stores traces with
  `MastraStorageExporter` instead of the deprecated `DefaultExporter`, and the
  Mastra Claude rule names it too. Traces and Mastra Studio work as before.
  Existing projects get the change with `battlestack pull`.
