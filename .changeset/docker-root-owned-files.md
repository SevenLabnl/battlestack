---
"battlestack": patch
---

- `shared:docker`: the application files in the runtime image belong to root,
  so the app process cannot change them. Run `battlestack pull` and rebuild the
  image. The docs describe running with a read-only root file system.
