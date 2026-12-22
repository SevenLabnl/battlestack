---
"battlestack": minor
---

- `battlestack add` explains why a feature cannot be installed on its own. For
  `nuxt4:oidc` in a project without `nuxt4:auth`, it says that single sign-on
  needs auth, that auth needs the database, and why, and it prints the commands
  to run or the templates that have them. It used to say only that the feature
  is not optional for the template, or to install a feature that could not work.
- Scaffolding warns when you turn off a feature that a chosen one needs,
  `battlestack remove` warns about installed features that need the removed one,
  and `battlestack features` lists what each feature needs.
- `nuxt4:auth-verification` can be installed. No template offered it, so
  `battlestack add` refused it.
- Plugin features can explain a requirement with `requiresReason`.
