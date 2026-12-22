## This project runs a Nuxt 5 prerelease

Other rules and skills here may say Nuxt 4. Where they conflict with this file, this file wins. Read the
[Nuxt 5 upgrade guide](https://nuxt.com/docs/5.x/getting-started/upgrade) before relying on an API.

- `nitroLegacy: true` in `nuxt.config.ts` runs server code written for Nitro 2 and h3 v1 on Nitro 3. It is transitional and goes away in Nuxt 6.
- In new server code, import helpers from `nuxt/server` instead of relying on auto-imports or `h3`.
- Call `useRuntimeConfig()` without the event. The config is shared between requests, so never write to it.
- `useNitroApp().hooks` may be undefined: call `useNitroApp().hooks?.callHook(...)`. Type custom hooks in `nitro/types`, not `nitropack/types`.
- Give relative imports in `nuxt.config.ts` and `modules/` a file extension (`./files.ts`).
- `nuxt` and `nitro` are pinned to exact prereleases. Upgrade them together.
