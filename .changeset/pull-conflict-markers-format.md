---
"battlestack": patch
---

- `battlestack pull` leaves files with conflict markers out of its eslint
  pass, so their markers stay at the start of the line and the conflict
  inside a `.vue` template is no longer rewritten. Pull's check for markers
  left by an earlier pull now also finds indented markers. When eslint fails,
  pull no longer quotes its count of fixable problems (such as `0 errors and
  3 warnings`) as if that were the whole result.
