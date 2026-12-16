import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { patchNuxtConfig, type NuxtConfig } from '../utils/nuxt-config.js'
import { isFeatureEnabled, type Feature } from '@battlestack/core'
import { STAGE } from '@battlestack/core/constants/stages.js'

const RATE_LIMIT_GATE = 'process.env.NUXT_RATE_LIMIT_DISABLED === \'true\' ? false : '
// The dev server's HMR socket may not be same-origin; in production `'self'` covers the app's own
// ws/wss, so allowing any host there would only open a channel for exfiltration.
const CONNECT_SRC = String.raw`process.env.NODE_ENV === 'development' ? ['\'self\'', 'ws:', 'wss:'] : ['\'self\'']`
const LEGACY_CONNECT_SRC = ['\'self\'', 'ws:', 'wss:']

/** `nuxt-security` wrapper: response headers and a module-level rate-limit floor. */
export const securityFeature: Feature = {
    id: 'shared:security',
    version: '1.0.6',
    label: 'Security headers (nuxt-security)',
    stage: STAGE.BASE_CONFIG,
    failureIsNonFatal: true,

    collectModules() {
        return ['nuxt-security']
    },

    collectDeps() {
        return { prod: ['nuxt-security'] }
    },

    collectDocs() {
        return [
            {
                heading: 'Security headers',
                body: [
                    '`nuxt-security` ships sensible defaults: CSP (same-origin scripts, inline styles allowed for Nuxt UI), HSTS (1-year, prod-only), X-Frame-Options DENY, X-Content-Type-Options nosniff, Referrer-Policy strict-origin-when-cross-origin, Permissions-Policy default-deny for camera/microphone/geolocation.',
                    '',
                    '`connect-src` allows `ws:` and `wss:` to any host only under `nuxt dev`, where the HMR socket needs it. In production it is `\'self\'`, which already covers the app\'s own WebSockets (the chat `/_ws` route); add a specific host if the browser has to connect elsewhere.',
                    '',
                    'When `nuxt:mastra` is enabled the script-src is widened with `wasm-unsafe-eval` so the AI SDK\'s WebAssembly tokenisers can run. Drop the directive if you remove Mastra after scaffold.',
                    '',
                    '`strict` is left at its default (`false`), which gives `nuxt-security` the leeway to skip directives that would break common app patterns out of the box. Flip to `true` in `nuxt.config.ts#security` once your CSP and headers are stable; the module will then refuse to silently downgrade them.',
                    '',
                    'Override individual fields by editing the `security: {...}` block in `nuxt.config.ts`; that file is yours post-scaffold and `battlestack pull` will not clobber it.',
                    '',
                    '`nuxt-security`\'s request size limiter (2 MB for most bodies, 8 MB for `multipart/form-data`) only reads the `Content-Length` header of POST, PUT and DELETE requests. A chunked body without that header, and every PATCH, passes unchecked, so it is not a real body limit: **set a request body limit at the ingress or reverse proxy as well.** ingress-nginx does this with the `nginx.ingress.kubernetes.io/proxy-body-size` annotation (its default is 1 MB). A route that needs a larger non-multipart body, such as a webhook, raises the limit for that route only:',
                    '',
                    '```ts',
                    'routeRules: {',
                    '    \'/api/webhooks/**\': { security: { requestSizeLimiter: { maxRequestSizeInBytes: 10_000_000 } } },',
                    '},',
                    '```',
                    '',
                    'Separately, `server/middleware/01.origin-check.ts` rejects POST/PUT/PATCH/DELETE whose `Origin` (or `Referer`) does not match `NUXT_ALLOWED_ORIGINS`, with a 403. An empty `NUXT_ALLOWED_ORIGINS` disables the check entirely, which is why it is invisible in local dev. It is the first thing to check for an unexplained 403 from `curl`, or from an e2e run pointed at a deployed environment.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        const needsWasm = isFeatureEnabled(ctx, 'nuxt4:mastra')
        const scriptSrc = needsWasm
            ? ['\'self\'', '\'wasm-unsafe-eval\'', '\'unsafe-eval\'']
            : ['\'self\'', '\'unsafe-eval\'']
        // img-src and media-src cover dev RustFS (localhost) and prod S3 (https).
        const hasStorage = isFeatureEnabled(ctx, 'nuxt4:storage')
        const imgSrc = ['\'self\'', 'data:', 'https:']
        const mediaSrc = ['\'self\'', 'https:']
        if (hasStorage) {
            imgSrc.push('http://localhost:*', 'blob:')
            mediaSrc.push('http://localhost:*', 'blob:')
        }
        // A string sentinel, swapped for a raw env-gated expression after the file is written.
        const RATE_LIMITER_SENTINEL = '__BATTLESTACK_RATE_LIMITER_EXPR__'
        await patchNuxtConfig(ctx.projectDir, (c) =>
            c.mutate((cfg) => {
                cfg.security = {
                    headers: {
                        // nuxt-security replaces `{{nonce}}` per request.
                        contentSecurityPolicy: {
                            'default-src': ['\'self\''],
                            'script-src': [...scriptSrc, '\'nonce-{{nonce}}\'', '\'strict-dynamic\''],
                            'style-src': ['\'self\'', '\'unsafe-inline\''],
                            'img-src': imgSrc,
                            'font-src': ['\'self\'', 'data:'],
                            'connect-src': LEGACY_CONNECT_SRC,
                            'media-src': mediaSrc,
                            'worker-src': ['\'self\'', 'blob:'],
                            'frame-ancestors': ['\'none\''],
                        },
                        strictTransportSecurity: {
                            maxAge: 31_536_000,
                            includeSubdomains: false,
                        },
                        xFrameOptions: 'DENY',
                        xContentTypeOptions: 'nosniff',
                        referrerPolicy: 'strict-origin-when-cross-origin',
                        permissionsPolicy: {
                            camera: [],
                            microphone: [],
                            geolocation: [],
                        },
                    },
                    rateLimiter: RATE_LIMITER_SENTINEL,
                    xssValidator: false,
                }
            }).replaceConnectSrc(LEGACY_CONNECT_SRC, CONNECT_SRC),
        )
        // `NUXT_RATE_LIMIT_DISABLED=true` disables the per-IP limiter. Dev and e2e only.
        const cfgPath = path.join(ctx.projectDir, 'nuxt.config.ts')
        const raw = await readFile(cfgPath, 'utf8')
        const gated = `${RATE_LIMIT_GATE}{ tokensPerInterval: 100, interval: 60_000 }`
        await writeFile(
            cfgPath,
            raw.replace(new RegExp(String.raw`(['"])${RATE_LIMITER_SENTINEL}\1`), gated),
            'utf8',
        )
    },

    async update(ctx, _prev) {
        let gate: ReturnType<NuxtConfig['gateRateLimiter']> = 'unchanged'
        let connectSrc: ReturnType<NuxtConfig['replaceConnectSrc']> = 'unchanged'
        await patchNuxtConfig(ctx.projectDir, (c) => {
            c.mutate((cfg) => {
                if (!cfg.security) {
                    cfg.security = {}
                }
            })
            // Projects scaffolded before the gate carry a bare object that e2e runs cannot switch off.
            gate = c.gateRateLimiter(RATE_LIMIT_GATE)
            connectSrc = c.replaceConnectSrc(LEGACY_CONNECT_SRC, CONNECT_SRC)
        })
        const notes = {
            'gated': ['security: rateLimiter now turns off with NUXT_RATE_LIMIT_DISABLED=true (dev and e2e only)'],
            'not-literal': [`security: nuxt.config.ts#security.rateLimiter is not an object literal, so it was not gated. To let dev and e2e runs turn it off with NUXT_RATE_LIMIT_DISABLED=true, write it as \`${RATE_LIMIT_GATE}<your options>\``],
            'unchanged': [],
        }[gate]
        const connectSrcNotes = {
            'replaced': ['security: CSP connect-src now allows WebSockets to any host only under `nuxt dev`; production allows same-origin only'],
            'any-websocket': ['security: nuxt.config.ts#security.headers.contentSecurityPolicy[\'connect-src\'] allows `ws:`/`wss:` to any host. `\'self\'` already covers the app\'s own WebSockets; keep the bare schemes for `nuxt dev` only, or list the hosts you connect to'],
            'unchanged': [],
        }[connectSrc]
        return { written: ['nuxt.config.ts'], skipped: [], notes: [...notes, ...connectSrcNotes] }
    },
}
