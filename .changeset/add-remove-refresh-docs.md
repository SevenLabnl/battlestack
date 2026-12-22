---
"battlestack": patch
---

- `battlestack add` and `battlestack remove` now regenerate `README.md`,
  `AGENTS.md` and `docs/battlestack/`, so an added feature is documented right
  away and a removed one disappears from the docs. Before, the sections only
  changed on a later `battlestack pull`. A generated doc you edited is backed
  up first, as `pull` does, and the backup is listed.
