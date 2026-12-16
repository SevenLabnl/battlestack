---
"battlestack": patch
---

- `shared:package-policy` 2.0.1 no longer writes `minimumReleaseAgeStrict: false`,
  and `battlestack pull` removes the line it wrote before. With `false`, pnpm
  installed a release younger than 3 days whenever nothing older matched, and
  wrote it into `minimumReleaseAgeExclude`, so the hold did not hold. Now such an
  install fails until the release is 3 days old or you add it to
  `minimumReleaseAgeExclude` yourself. Existing lockfiles still install.
