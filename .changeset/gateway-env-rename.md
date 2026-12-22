---
"battlestack": patch
---

### Breaking changes

- `nuxt4:mastra` 2.3.0: `battlestack pull` now renames the AI gateway settings
  that `nuxt4:mastra` 2.0 renamed (`NUXT_LITELLM_URL`, `NUXT_LITELLM_KEY`,
  `NUXT_LITELLM_CHAT_MODEL` and `NUXT_LITELLM_EMBEDDING_MODEL` become
  `NUXT_AI_GATEWAY_*`) in `.env` and `.env.example`, keeping their values. A
  project that already pulled 2.x and has both names gets the old values moved
  into the new keys. Rename them in deployed environments and CI secrets
  before you deploy; `REPORT.md` lists this under "Steps outside this
  repository". Until then AI chat and embeddings stop working there.
