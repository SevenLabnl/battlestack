---
"battlestack": patch
---

- `battlestack add` no longer rewrites `.env.example`. It appends the keys the
  added feature needs and leaves every existing line, value and its order as
  it was, so values you set for your own gateway or model stay. A file that
  already has every key is not touched.
