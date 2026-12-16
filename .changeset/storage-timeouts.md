---
"battlestack": patch
---

- `nuxt4:storage`: S3 calls give up after 5 seconds connecting or 30 seconds
  idle (`NUXT_S3_CONNECTION_TIMEOUT_MS`, `NUXT_S3_SOCKET_TIMEOUT_MS`, `0` turns
  one off). Run `battlestack pull`.
