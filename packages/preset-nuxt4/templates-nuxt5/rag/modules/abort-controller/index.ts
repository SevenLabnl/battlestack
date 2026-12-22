import { fileURLToPath } from 'node:url'
import { defineNuxtModule } from 'nuxt/kit'

/**
 * Nuxt 5 replaces the `abort-controller` package with an empty mock in the server bundle too, which
 * breaks the build of `@mastra/rag`'s dependencies. Node has `AbortController` built in, so use that.
 */
export default defineNuxtModule({
    meta: { name: 'abort-controller' },
    setup(_options, nuxt) {
        const vite = nuxt.options.vite
        vite.resolve = {
            ...vite.resolve,
            alias: { ...vite.resolve?.alias, 'abort-controller': fileURLToPath(new URL('./native.ts', import.meta.url)) },
        }
    },
})
