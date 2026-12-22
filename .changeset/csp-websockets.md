---
"battlestack": patch
---

- `shared:security`: the Content Security Policy allows WebSockets to any host
  only under `nuxt dev`. `battlestack pull` updates an unchanged `connect-src`
  and prints a note otherwise. The docs explain why a request body limit belongs
  on the ingress.
