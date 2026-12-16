---
"battlestack": minor
---

### Breaking changes

- `nuxt4:auth` 1.14.0 takes the client address from the connection unless the
  request comes from a proxy listed in the new `NUXT_TRUSTED_PROXY_ADDRESSES`;
  only then does it read the forwarded header (`NUXT_CLIENT_IP_HEADER`, default
  `x-forwarded-for`). Rate limits, sessions and the audit log use that address.
  Behind an ingress or load balancer, set `NUXT_TRUSTED_PROXY_ADDRESSES` in every
  environment before you deploy, and `NUXT_CLIENT_IP_HEADER=cf-connecting-ip`
  when the app is reachable only through Cloudflare. Without it every user shares one login rate limit.
