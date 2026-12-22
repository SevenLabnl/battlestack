import { defineNuxtModule } from 'nuxt/kit'
import { resolve } from 'node:path'
import { parsePromptSources, readPromptDir } from '../../server/utils/prompts/files.ts'

/** Inlines `server/prompts/*.md` into the Nitro bundle, since a production image ships only `.output`. */
export default defineNuxtModule({
    meta: { name: 'prompt-files' },
    setup(_options, nuxt) {
        const dir = resolve(nuxt.options.serverDir, 'prompts')
        // Restart dev on a prompt edit so the boot sync sees the new default.
        if (nuxt.options.dev) {
            ;(nuxt.options.watch ??= []).push(resolve(dir, '*.md'))
        }

        nuxt.hook('nitro:config', (config) => {
            const sources = readPromptDir(dir)
            // Fails the build on a malformed file instead of at the first boot.
            parsePromptSources(sources)
            config.replace = { ...config.replace, __PROMPT_FILES__: JSON.stringify(sources) }
        })
    },
})
