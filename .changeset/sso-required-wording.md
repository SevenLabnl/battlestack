---
"battlestack": patch
---

- `nuxt4:auth`: when an account must sign in with single sign-on, the login
  page now says "Use the {label} button." (nl: "Gebruik de knop {label}.")
  instead of pointing to a button above the form, which now sits below it.
  Existing projects get the new text with `battlestack pull`.
