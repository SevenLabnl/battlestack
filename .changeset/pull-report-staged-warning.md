---
"battlestack": patch
---

- `battlestack pull`'s report now warns that the project may not build or
  type-check until the staged files are merged, and names the files the pull
  wrote that import one. It explains that staged files are expected on a
  project created by an older version, and asks you to run typecheck and the
  tests over cleanly merged files too.
