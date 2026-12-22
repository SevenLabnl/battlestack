/**
 * Nitro 2 ended the process after its `close` hooks. Nitro 3 waits for every open handle instead, so a
 * leftover timer or reconnecting client would hold a deploy until the platform kills the process.
 */
const EXIT_AFTER_MS = 5_000

export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('close', () => {
        setTimeout(() => process.exit(0), EXIT_AFTER_MS).unref()
    })
})
