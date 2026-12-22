import path from 'node:path'
import { existsSync } from 'node:fs'
import { writeFile as fsWriteFile } from 'node:fs/promises'
import { generateCode, loadFile, parseModule } from 'magicast'
import { defaultObject, mergeDefaults, pushUnique, pushUniqueAll } from '@battlestack/core/utils/ts-file.js'
import { ui } from '@battlestack/tui'

type Mod = Awaited<ReturnType<typeof loadFile>>

const RUNTIME_CONFIG = 'nuxt.config.ts#runtimeConfig'

export class NuxtConfig {
    private readonly mod: Mod
    private readonly filePath: string
    private readonly skipped: string[] = []

    private constructor(mod: Mod, filePath: string) {
        this.mod = mod
        this.filePath = filePath
    }

    static async load(projectDir: string): Promise<NuxtConfig> {
        const cfgPath = path.join(projectDir, 'nuxt.config.ts')
        const mod = await loadFile(cfgPath)
        return new NuxtConfig(mod, cfgPath)
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private get config(): any {
        return defaultObject(this.mod)
    }

    /**
     * Adds a Nuxt layer to `extends`. The project's own `nuxt.config.ts` always outranks
     * every layer, and among layers the earliest entry wins, so appending is the safe
     * order: a layer added later never shadows one an earlier feature already relied on.
     */
    addExtends(layer: string): this {
        // Nuxt accepts `extends` as a bare string (`extends: './layers/base'`); left
        // as-is, `pushUnique` would call `.push` on it and throw. Modules/css are
        // array-only in Nuxt, so extends is the one key needing this.
        if (typeof this.config.extends === 'string') this.config.extends = [this.config.extends]
        const created = this.config.extends === undefined
        this.config.extends ||= []
        pushUnique(this.config.extends, layer)
        if (created) moveAfterIds(this.config.$ast, 'extends')
        return this
    }

    addModule(name: string): this {
        this.config.modules ||= []
        pushUnique(this.config.modules, name)
        return this
    }

    addCss(entry: string): this {
        this.config.css ||= []
        pushUnique(this.config.css, entry)
        return this
    }

    /**
     * Append a `<link>` to `app.head.link`. Idempotent on rel+href.
     *
     * The `[...links]` spread is load-bearing: array methods called straight on a
     * magicast proxy scan the AST node, not the elements, and `.some()` there returns
     * false for entries that are plainly present. `pushUnique` in `ts-file.ts` spreads
     * for the same reason.
     */
    addHeadLink(link: Record<string, string>): this {
        this.config.app ||= {}
        this.config.app.head ||= {}
        this.config.app.head.link ||= []
        const links = this.config.app.head.link
        const already = [...links].some(
            (l: Record<string, string>) => l.rel === link.rel && l.href === link.href,
        )
        if (!already) links.push(link)
        return this
    }

    /** The current `app.head.link` entries, as plain objects. See `addHeadLink` re: the spread. */
    headLinks(): Record<string, string>[] {
        return [...(this.config.app?.head?.link ?? [])]
    }

    /** Removes the `app.head.link` entries matching `match`. Returns how many it removed. */
    removeHeadLinks(match: (link: Record<string, string>) => boolean): number {
        const links = this.config.app?.head?.link
        if (!links) return 0
        let removed = 0
        for (let i = links.length - 1; i >= 0; i--) {
            if (!match({ ...links[i] })) continue
            links.splice(i, 1)
            removed++
        }
        return removed
    }

    /** Append a `<meta>` to `app.head.meta`. Idempotent on name. See `addHeadLink` re: the spread. */
    addHeadMeta(meta: Record<string, string>): this {
        this.config.app ||= {}
        this.config.app.head ||= {}
        this.config.app.head.meta ||= []
        const metas = this.config.app.head.meta
        const already = [...metas].some((m: Record<string, string>) => m.name === meta.name)
        if (!already) metas.push(meta)
        return this
    }

    addViteOptimizeIncludes(entries: string[]): this {
        this.config.vite ||= {}
        this.config.vite.optimizeDeps ||= {}
        this.config.vite.optimizeDeps.include ||= []
        pushUniqueAll(this.config.vite.optimizeDeps.include, entries)
        return this
    }

    /** Force Vite SSR to bundle a dep rather than externalize it. */
    addViteSsrNoExternal(entries: string[]): this {
        this.config.vite ||= {}
        this.config.vite.ssr ||= {}
        this.config.vite.ssr.noExternal ||= []
        pushUniqueAll(this.config.vite.ssr.noExternal, entries)
        return this
    }

    /** Forces Nitro to inline-bundle a package rather than leave a runtime `node_modules/` import. */
    addNitroInlineExternals(entries: string[]): this {
        this.config.nitro ||= {}
        const nitro = this.config.nitro as Record<string, unknown>
        nitro.externals ||= {}
        const externals = nitro.externals as Record<string, unknown>
        externals.inline ||= []
        pushUniqueAll(externals.inline as string[], entries)
        return this
    }

    /** Extra Host headers for Vite's anti-DNS-rebinding check. `.battlestack.test` matches the subdomain. */
    addViteAllowedHosts(entries: string[]): this {
        this.config.vite ||= {}
        this.config.vite.server ||= {}
        this.config.vite.server.allowedHosts ||= []
        pushUniqueAll(this.config.vite.server.allowedHosts, entries)
        return this
    }

    mergeRuntimeConfig(patch: Record<string, unknown>): this {
        this.skipped.push(...mergeDefaults(this.config, 'runtimeConfig', patch, RUNTIME_CONFIG))
        return this
    }

    mergeRuntimePublic(patch: Record<string, unknown>): this {
        return this.mergeRuntimeConfig({ public: patch })
    }

    /** Dotted paths of every key in the config's nested object literals. */
    keyPaths(): Set<string> {
        try {
            return objectKeyPaths(this.config.$ast)
        } catch {
            return new Set()
        }
    }

    /** Deletes `runtimeConfig.public[key]` for each key present. Returns the keys it deleted. */
    unsetRuntimePublic(keys: string[]): string[] {
        const runtimeConfig = this.config.runtimeConfig
        if (runtimeConfig?.$type !== 'object') return []
        const pub = runtimeConfig.public
        if (pub?.$type !== 'object') return []
        const removed = keys.filter((k) => k in pub)
        for (const k of removed) delete pub[k]
        return removed
    }

    skippedDefaults(): string[] {
        return [...this.skipped]
    }

    /** Sets a `runtimeConfig.public` key only when absent, never clobbering a user value. */
    setRuntimePublicDefault(key: string, value: unknown): this {
        return this.mergeRuntimePublic({ [key]: value })
    }

    /** Append a JSON file to `i18n.locales[code].files`. Idempotent. */
    addI18nLocaleFile(code: string, file: string): this {
        this.config.i18n ||= {}
        this.config.i18n.locales ||= []
        const locales = this.config.i18n.locales as Array<Record<string, unknown>>
        let entry = locales.find((l) => l.code === code) as
            | { code: string, files?: string[] }
            | undefined
        if (!entry) {
            entry = { code }
            locales.push(entry as unknown as Record<string, unknown>)
        }
        entry.files ||= []
        if (!entry.files.includes(file)) entry.files.push(file)
        return this
    }

    /** Deep-merge a partial Nitro config into `nitro`. */
    setNitro(nitro: Record<string, unknown>): this {
        this.config.nitro ||= {}
        deepMergeInto(this.config.nitro, nitro)
        return this
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mutate(fn: (config: any) => void): this {
        fn(this.config)
        return this
    }

    /**
     * Wraps an object-literal `security.rateLimiter` as `<gate><object>`, keeping its values, and
     * says whether it did, or found a value it cannot gate (a variable or a call).
     */
    gateRateLimiter(gate: string): 'gated' | 'unchanged' | 'not-literal' {
        const security = this.config.security
        if (security?.$type !== 'object') return 'unchanged'
        // Read from the AST: magicast throws when it proxies an already-gated conditional.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const prop = security.$ast.properties.find((p: any) => (p.key?.name ?? p.key?.value) === 'rateLimiter')
        const value = prop?.value
        // `{ … } as X`, `{ … } satisfies X as Y` and a cast conditional keep their meaning under the casts.
        let literal = value
        while (literal?.type === 'TSAsExpression' || literal?.type === 'TSSatisfiesExpression') literal = literal.expression
        if (!literal || literal.type === 'BooleanLiteral' || literal.type === 'ConditionalExpression') return 'unchanged'
        if (literal.type !== 'ObjectExpression') return 'not-literal'
        const wrapped = parseModule(`const gated = ${gate}${generateCode({ $ast: value }).code}`)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        prop.value = (wrapped.$ast as any).body[0].declarations[0].init
        return 'gated'
    }

    /**
     * Replaces CSP `connect-src` with `expr` when it is still the array literal `from`. Otherwise
     * says whether a literal value still allows WebSockets to any host (`ws:` or `wss:`).
     */
    replaceConnectSrc(from: string[], expr: string): 'replaced' | 'unchanged' | 'any-websocket' {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const find = (obj: any, key: string): any =>
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            obj?.type === 'ObjectExpression' ? obj.properties.find((p: any) => (p.key?.name ?? p.key?.value) === key) : undefined
        const security = this.config.security
        if (security?.$type !== 'object') return 'unchanged'
        const csp = find(find(security.$ast, 'headers')?.value, 'contentSecurityPolicy')?.value
        const prop = find(csp, 'connect-src')
        if (prop?.value?.type !== 'ArrayExpression') return 'unchanged'
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const values = prop.value.elements.map((e: any) => (typeof e?.value === 'string' ? e.value : null))
        if (values.length === from.length && values.every((v: string | null, i: number) => v === from[i])) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            prop.value = (parseModule(`const v = ${expr}`).$ast as any).body[0].declarations[0].init
            return 'replaced'
        }
        return values.includes('ws:') || values.includes('wss:') ? 'any-websocket' : 'unchanged'
    }

    async save(): Promise<void> {
        // Matches the project's ESLint style: single quotes, indent 4. magicast only honours styles
        // under `format`, and detects the rest from the file, never wider than 2.
        const { code } = generateCode(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            this.mod as any,
            { format: { quote: 'single', tabWidth: 4, useTabs: false } },
        )
        const withTrailingNewline = code.endsWith('\n') ? code : code + '\n'
        await fsWriteFile(this.filePath, withTrailingNewline, 'utf8')
    }
}

// Keyed by project, since the many callers only have the project directory, not the run context.
const skippedByProject = new Map<string, Set<string>>()
const addedByProject = new Map<string, Set<string>>()

export async function patchNuxtConfig(
    projectDir: string,
    fn: (cfg: NuxtConfig) => unknown,
): Promise<void> {
    const cfg = await NuxtConfig.load(projectDir)
    const keysBefore = cfg.keyPaths()
    await fn(cfg)
    await cfg.save()
    const added = [...cfg.keyPaths()].filter((k) => !keysBefore.has(k))
    // Only the outermost new key: its children came with it.
    const outermost = added.filter((k) => !added.some((parent) => k.startsWith(`${parent}.`)))
    if (outermost.length > 0) {
        const key = path.resolve(projectDir)
        if (!addedByProject.has(key)) addedByProject.set(key, new Set())
        for (const k of outermost) addedByProject.get(key)!.add(k)
    }
    for (const skipped of cfg.skippedDefaults()) {
        ui.warn(`${skipped} not added: its parent is not an object literal. Set it yourself.`)
        const key = path.resolve(projectDir)
        if (!skippedByProject.has(key)) skippedByProject.set(key, new Set())
        skippedByProject.get(key)!.add(skipped)
    }
}

/** Undoes a feature's `mergeRuntimePublic` flags. Leaves `nuxt.config.ts` unwritten when none is set. */
export async function unsetRuntimePublicFlags(projectDir: string, keys: string[]): Promise<void> {
    if (!existsSync(path.join(projectDir, 'nuxt.config.ts'))) return
    const cfg = await NuxtConfig.load(projectDir)
    if (cfg.unsetRuntimePublic(keys).length > 0) await cfg.save()
}

/** The defaults `patchNuxtConfig` could not add in this project since the last call, which clears them. */
export function takeSkippedNuxtConfigDefaults(projectDir: string): string[] {
    const key = path.resolve(projectDir)
    const skipped = [...(skippedByProject.get(key) ?? [])]
    skippedByProject.delete(key)
    return skipped
}

/** The config keys `patchNuxtConfig` added in this project since the last call, which clears them. */
export function takeAddedNuxtConfigKeys(projectDir: string): string[] {
    const key = path.resolve(projectDir)
    const added = [...(addedByProject.get(key) ?? [])]
    addedByProject.delete(key)
    return added
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function objectKeyPaths(node: any, prefix = '', out = new Set<string>()): Set<string> {
    while (node?.type === 'TSAsExpression' || node?.type === 'TSSatisfiesExpression') node = node.expression
    if (node?.type !== 'ObjectExpression') return out
    for (const prop of node.properties) {
        const name = prop.key?.name ?? prop.key?.value
        if (prop.computed || typeof name !== 'string') continue
        const dotted = prefix ? `${prefix}.${name}` : name
        out.add(dotted)
        objectKeyPaths(prop.value, dotted, out)
    }
    return out
}

// magicast appends a new key last; `nuxt/nuxt-config-keys-order` puts `extends` right after the ids.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function moveAfterIds(object: any, key: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nameOf = (prop: any): string | undefined => prop.key?.name ?? prop.key?.value
    const props = object.properties as unknown[]
    const from = props.findIndex((prop) => nameOf(prop) === key)
    if (from === -1) return
    const [moved] = props.splice(from, 1)
    const to = props.findIndex((prop) => !['appId', 'buildId'].includes(nameOf(prop) ?? ''))
    props.splice(to === -1 ? props.length : to, 0, moved)
}

// Arrays are replaced wholesale (no concat).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function deepMergeInto(target: any, source: any): void {
    if (!isPlainObject(target) || !isPlainObject(source)) return
    for (const [key, value] of Object.entries(source)) {
        if (isPlainObject(value)) {
            if (!isPlainObject(target[key])) target[key] = {}
            deepMergeInto(target[key], value)
        } else {
            target[key] = value
        }
    }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v)
}
