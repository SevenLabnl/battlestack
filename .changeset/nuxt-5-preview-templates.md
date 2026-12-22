---
"battlestack": minor
---

- Preview templates for Nuxt 5: `nuxt5-minimal`, `nuxt5-fullstack` and `nuxt5-ai`,
  with the same features as the `nuxt4-*` templates, on Nuxt 5.0.0-alpha.0. They are
  left out of the prompts and of `battlestack templates` until Nuxt 5 is stable. Name
  one to try it: `battlestack my-app nuxt5-fullstack`.
- The files Nuxt 4 projects get now also run on Nuxt 5. Nothing changes in how a
  Nuxt 4 app behaves. Run `battlestack pull` to get them: `nuxt4:auth` 1.14.1,
  `nuxt4:chat` 1.5.1, `nuxt4:essentials` 1.2.6, `nuxt4:health` 1.5.8, `nuxt4:i18n`
  1.1.3, `nuxt4:mastra` 2.3.1, `nuxt4:oidc` 1.1.1, `nuxt4:user-admin` 1.1.2,
  `shared:ai-tool-config` 1.3.4 and `shared:install` 1.2.6.
- Plugins can mark a framework `preview: true` to keep it and its templates out of
  the prompts and listings.
