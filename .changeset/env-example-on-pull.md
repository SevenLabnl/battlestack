---
"battlestack": patch
---

- `battlestack pull` no longer resets `.env.example` when you have edited it.
  Your keys, values and order stay, and new keys are added at the end or above
  the project-specific section. From the pull after this one, a key that no
  enabled feature uses any more is removed only when you left its entry
  unchanged, and `REPORT.md` lists it. An example you never edited is still
  regenerated in full, and `--force` still rewrites it and keeps a backup.
