import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPatch } from 'diff'
import { dropRecordedFile, hashFile, rebaselineRecordedFile, recordCreated, recordedFiles, recordFile, recordOwned, trackersOf } from '../manifest.js'
import { topoOrder } from '../orchestrator.js'
import type { Feature, InstalledFeatureRecord } from '../types/feature.js'
import type { RunContext } from '../types/run-context.js'
import type { UpdateReport } from '../types/update-report.js'
import { writeFileEnsured, exists } from './fs.js'
import { findBase, mergeLabels, storeBase, threeWayMerge } from './merge.js'

function templatesRootFor(callerUrl: string): string {
    return path.dirname(fileURLToPath(callerUrl))
}

/** Resolves relative to the calling feature's directory. `callerUrl` is `import.meta.url`. */
export function templatesDir(callerUrl: string, ...segments: string[]): string {
    return path.join(templatesRootFor(callerUrl), ...segments)
}

/** Copy `<feature-dir>/../templates/<templateName>` into the project, recording hashes. */
export async function emitTemplate(
    ctx: RunContext,
    featureId: string,
    callerUrl: string,
    templateName: string,
): Promise<void> {
    const src = templatesDir(callerUrl, '..', 'templates', templateName)
    await copyTemplateDirRecorded(ctx, featureId, src)
}

/** `emitTemplate` for the `update(ctx, prev)` half of the contract. */
export async function emitTemplateUpdate(
    ctx: RunContext,
    featureId: string,
    callerUrl: string,
    templateName: string,
    prev: InstalledFeatureRecord | null,
): Promise<UpdateReport> {
    const src = templatesDir(callerUrl, '..', 'templates', templateName)
    return updateFromTemplateDir(ctx, featureId, src, prev)
}

/** `opts.keepRels` lists feature paths that live outside every subtree. */
export async function emitTemplateUpdateMany(
    ctx: RunContext,
    featureId: string,
    callerUrl: string,
    templateNames: string[],
    prev: InstalledFeatureRecord | null,
    opts: { keepRels?: string[] } = {},
): Promise<UpdateReport> {
    const srcDirs = templateNames.map((name) =>
        templatesDir(callerUrl, '..', 'templates', name),
    )
    return updateFromTemplateDirs(ctx, featureId, srcDirs, prev, opts.keepRels)
}

// A `.test.ts` outside a `test/` directory.
function isColocatedTest(absPath: string): boolean {
    if (!absPath.endsWith('.test.ts')) return false
    return !/[\\/]test[\\/]/.test(absPath)
}

// Finder droppings, Vim swapfiles, Thumbs.db and stray `battlestack pull` merge artifacts.
function isJunkFile(absPath: string): boolean {
    const base = absPath.split(/[\\/]/).pop() ?? ''
    if (base === '.DS_Store') return true
    if (base === 'Thumbs.db') return true
    if (/^\..+\.swp$/.test(base)) return true
    if (/\.battlestack(\.(bak|new|patch))?$/.test(base)) return true
    return false
}

/** Template filenames that npm's packer would drop, mapped back to their real names on copy. */
const PACK_SAFE_ALIASES: Record<string, string> = {
    'npmrc.template': '.npmrc',
}

function restorePackSafeName(name: string): string {
    return PACK_SAFE_ALIASES[name] ?? name
}

export async function copyTemplateDir(srcDir: string, destDir: string): Promise<string[]> {
    const written: string[] = []
    const entries = await readdir(srcDir, { withFileTypes: true })
    await mkdir(destDir, { recursive: true })

    for (const entry of entries) {
        const src = path.join(srcDir, entry.name)
        const dest = path.join(destDir, restorePackSafeName(entry.name))
        if (entry.isDirectory()) {
            const sub = await copyTemplateDir(src, dest)
            written.push(...sub)
        } else if (entry.isFile()) {
            if (isColocatedTest(src) || isJunkFile(src)) continue
            await copyFile(src, dest)
            written.push(dest)
        }
    }
    return written
}

export async function copyTemplateFile(src: string, dest: string): Promise<void> {
    await mkdir(path.dirname(dest), { recursive: true })
    await copyFile(src, dest)
}

/** String-substitution render. Marker syntax: `__VAR__`. */
export async function renderTemplate(
    src: string,
    dest: string,
    vars: Record<string, string>,
): Promise<void> {
    const raw = await readFile(src, 'utf8')
    let out = raw
    for (const [k, v] of Object.entries(vars)) {
        out = out.split(`__${k}__`).join(v)
    }
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, out, 'utf8')
}

async function rmIfExists(p: string): Promise<void> {
    if (!(await exists(p))) return
    await rm(p, { force: true })
}

type ArtifactSuffix = '.new' | '.patch' | '.bak'

/** Merge-artifact path under `.battlestack/pull/`, outside the source tree. */
function stagedArtifact(ctx: RunContext, rel: string, suffix: ArtifactSuffix): string {
    return path.join(ctx.projectDir, '.battlestack', 'pull', rel + suffix)
}

/** Removes staged artifacts and legacy in-tree `*.battlestack.{new,patch,bak}`. */
async function clearArtifacts(ctx: RunContext, dest: string, rel: string): Promise<void> {
    setStagedHash(ctx, '', rel, undefined)
    await rmIfExists(stagedArtifact(ctx, rel, '.new'))
    await rmIfExists(stagedArtifact(ctx, rel, '.patch'))
    await rmIfExists(stagedArtifact(ctx, rel, '.bak'))
    await rmIfExists(`${dest}.battlestack.new`)
    await rmIfExists(`${dest}.battlestack.patch`)
    await rmIfExists(`${dest}.battlestack.bak`)
}

/**
 * `owned` claimed via `battlestack own`, `missing` recorded but absent on disk,
 * `pristine` hash matches recorded, `drifted` edited since install.
 */
export type FileState = 'owned' | 'missing' | 'pristine' | 'drifted'

export async function classifyFileState(
    absPath: string,
    recordedHash: string,
    isOwned: boolean,
): Promise<FileState> {
    if (isOwned) return 'owned'
    if (!(await exists(absPath))) return 'missing'
    return (await diskHashes(absPath)).includes(recordedHash) ? 'pristine' : 'drifted'
}

/**
 * The file's hash, then its hash with LF endings when it has CRLF ones: core.autocrlf checks
 * out as CRLF what battlestack recorded as LF.
 */
async function diskHashes(abs: string): Promise<string[]> {
    const content = await readFile(abs)
    const lf = isBinaryPath(abs) ? null : withoutCrlf(content)
    return lf ? [sha256(content), sha256(lf)] : [sha256(content)]
}

// Mirrors the `binary` rules in `.gitattributes`. These never round-trip through a
// utf8 string: doing so replaces every non-UTF8 byte with U+FFFD and corrupts the file.
const BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico',
    '.woff', '.woff2', '.ttf', '.otf',
    '.pdf', '.tgz', '.zip',
])

export function isBinaryPath(rel: string): boolean {
    return BINARY_EXTENSIONS.has(path.extname(rel).toLowerCase())
}

function sha256(content: string | Buffer): string {
    return createHash('sha256').update(content).digest('hex')
}

async function* walkTemplateFiles(
    srcDir: string,
    base = '',
): AsyncGenerator<{ src: string, rel: string }> {
    const entries = await readdir(srcDir, { withFileTypes: true })
    for (const entry of entries) {
        const src = path.join(srcDir, entry.name)
        const name = restorePackSafeName(entry.name)
        const rel = base ? path.join(base, name) : name
        if (entry.isDirectory()) {
            yield* walkTemplateFiles(src, rel)
        } else if (entry.isFile()) {
            if (isColocatedTest(src) || isJunkFile(src)) continue
            yield { src, rel }
        }
    }
}

/** Files across `srcDirs`, one per rel: a later directory replaces the same file from an earlier one. */
async function templateFiles(srcDirs: string[], exclude?: (rel: string) => boolean): Promise<Map<string, string>> {
    const files = new Map<string, string>()
    for (const srcDir of srcDirs) {
        for await (const { src, rel } of walkTemplateFiles(srcDir)) {
            if (!exclude?.(rel)) files.set(rel, src)
        }
    }
    return files
}

/** Feature-gated subtrees inside one template dir: an excluded rel is not emitted,
 *  and on update it is treated as no-longer-shipped (pristine copies get removed). */
export interface TemplateDirOptions {
    exclude?: (rel: string) => boolean
}

/** Records each emitted file's hash in `ctx.state`. With several directories, a later one wins per file. */
export async function copyTemplateDirRecorded(
    ctx: RunContext,
    featureId: string,
    srcDir: string | string[],
    opts: TemplateDirOptions = {},
): Promise<void> {
    for (const [rel, src] of await templateFiles([srcDir].flat(), opts.exclude)) {
        const dest = path.join(ctx.projectDir, rel)
        if (isUpdating(ctx)) {
            await writeGuarded(ctx, featureId, rel, await readFile(src))
            continue
        }
        await mkdir(path.dirname(dest), { recursive: true })
        const preexisted = await exists(dest)
        const buf = await readFile(src)
        await writeFile(dest, buf)
        const hash = sha256(buf)
        recordFile(ctx, featureId, rel, hash)
        if (preexisted) {
            // A preexisting file may be tracked by an earlier feature (e.g. the
            // landing shell overwriting nuxt-ui's app shell): move every recorded
            // baseline to the new bytes, or those features drift permanently.
            rebaselineRecordedFile(ctx, rel, hash)
        } else {
            recordCreated(ctx, featureId, rel)
        }
    }
}

/** A feature's tracked files for the format-reconciliation pass. */
export interface TrackedFeatureFiles {
    featureId: string
    /** rel → recorded baseline hash (from ctx.state this run, else the manifest). */
    recorded: Record<string, string>
    /** rels the user owns; never re-baselined or treated as drift. */
    owned: Set<string>
}

/** Key for the pre-format snapshot map. */
function snapKey(featureId: string, rel: string): string {
    return `${featureId}\u0000${rel}`
}

/** On-disk hashes of tracked, non-owned files, taken before `formatProject` runs. */
export async function snapshotTrackedHashes(
    ctx: RunContext,
    features: TrackedFeatureFiles[],
): Promise<Map<string, string>> {
    const owned = ownedAcross(ctx, features)
    const snap = new Map<string, string>()
    for (const f of features) {
        for (const rel of Object.keys(f.recorded)) {
            if (owned.has(toPosix(rel))) continue
            const abs = path.join(ctx.projectDir, rel)
            if (await exists(abs)) snap.set(snapKey(f.featureId, rel), await hashFile(abs))
        }
    }
    return snap
}

/** Re-records tracked files that were pristine before `formatProject` and whose bytes it changed. */
export async function reconcilePostFormat(
    ctx: RunContext,
    features: TrackedFeatureFiles[],
    preHashes: Map<string, string>,
): Promise<void> {
    const owned = ownedAcross(ctx, features)
    for (const f of features) {
        const stateKey = `files:${f.featureId}`
        if (!ctx.state[stateKey]) ctx.state[stateKey] = { ...f.recorded }
        for (const rel of Object.keys(f.recorded)) {
            if (owned.has(toPosix(rel))) continue
            const pre = preHashes.get(snapKey(f.featureId, rel))
            if (pre === undefined) continue // absent on disk before formatting
            const recordedHash = f.recorded[rel]
            if (pre !== recordedHash) continue // user-edited before format → real drift, leave it
            const abs = path.join(ctx.projectDir, rel)
            if (!(await exists(abs))) continue
            const post = await hashFile(abs)
            if (post !== recordedHash) recordFile(ctx, f.featureId, rel, post)
        }
    }
}

export async function writeRecorded(
    ctx: RunContext,
    featureId: string,
    relPath: string,
    content: string,
): Promise<void> {
    if (isUpdating(ctx)) {
        await writeGuarded(ctx, featureId, relPath, Buffer.from(content, 'utf8'))
        return
    }
    const dest = path.join(ctx.projectDir, relPath)
    const preexisted = await exists(dest)
    await writeFileEnsured(dest, content)
    recordFile(ctx, featureId, relPath, sha256(content))
    if (!preexisted) recordCreated(ctx, featureId, relPath)
}

/** Posix-normalized rel, so platform-separated recorded keys compare across maps. */
function toPosix(rel: string): string {
    return rel.replaceAll(path.sep, '/')
}

/** How other enabled features relate to `featureId`'s files during an update. */
interface SharedRelOwnership {
    /** posix rel → bare id of an enabled feature ordered after `featureId` that tracks it.
     *  The final on-disk content is that feature's (it overwrote ours at scaffold), so an
     *  update here must not emit the rel. */
    deferredToLater: Map<string, string>
    /** posix rels tracked by any other enabled feature: never deleted from disk as obsolete. */
    trackedElsewhere: Set<string>
}

/**
 * Which of `featureId`'s rels other enabled features also track, by their `files:` maps and
 * the scaffold order. An unregistered feature counts as sharing nothing.
 */
function sharedRelOwnership(ctx: RunContext, featureId: string): SharedRelOwnership {
    const deferredToLater = new Map<string, string>()
    const trackedElsewhere = new Set<string>()
    const { features } = ctx.registries

    // Deduped on bare id: `enabledFeatures` may hold fqids while state maps key bare.
    const enabled = new Map<string, Feature>()
    for (const id of ctx.enabledFeatures) {
        if (!features.has(id)) continue
        const f = features.get(id)
        if (f.frameworks && !f.frameworks.includes(ctx.framework.id)) continue
        enabled.set(f.id, f)
    }
    const selfId = features.has(featureId) ? features.get(featureId).id : featureId

    const relsOf = (f: Feature): string[] => {
        const map = ctx.state[`files:${f.id}`] as Record<string, string> | undefined
        return Object.keys(map ?? {}).map(toPosix)
    }

    for (const f of enabled.values()) {
        if (f.id === selfId) continue
        for (const rel of relsOf(f)) trackedElsewhere.add(rel)
    }

    let ordered: Feature[] = []
    try {
        ordered = topoOrder([...enabled.values()])
    } catch {
        // A cycle among installed features: no order to reason about, defer nothing.
    }
    const selfIndex = ordered.findIndex((f) => f.id === selfId)
    if (selfIndex !== -1) {
        for (const later of ordered.slice(selfIndex + 1)) {
            for (const rel of relsOf(later)) {
                if (!deferredToLater.has(rel)) deferredToLater.set(rel, later.id)
            }
        }
    }
    return { deferredToLater, trackedElsewhere }
}

/**
 * `owned` carries the recorded hash forward, `missing` writes and records, `converged`
 * disk already matches, `pristine` safe to overwrite, `drifted` staged for manual merge.
 */
type UpdateState = 'owned' | 'missing' | 'converged' | 'pristine' | 'drifted'

async function classifyForUpdate(
    dest: string,
    rel: string,
    newContent: Buffer,
    isOwned: boolean,
    recordedHashes: Set<string>,
    stagedHashes: Set<string> = new Set(),
): Promise<{ state: UpdateState, newHash: string }> {
    const newHash = sha256(newContent)
    if (isOwned) return { state: 'owned', newHash }
    if (!(await exists(dest))) return { state: 'missing', newHash }

    for (const hash of await diskHashes(dest)) {
        if (hash === newHash) return { state: 'converged', newHash }
        // Matching any feature's last write, or a staged `.new` taken unchanged, means nobody edited it since.
        if (recordedHashes.has(hash) || stagedHashes.has(hash)) return { state: 'pristine', newHash }
    }
    return { state: 'drifted', newHash }
}

/** The content with CRLF line endings turned into LF, or null when it has none. */
function withoutCrlf(content: Buffer): Buffer | null {
    const text = content.toString('utf8')
    return text.includes('\r\n') ? Buffer.from(text.replaceAll('\r\n', '\n')) : null
}

/** Every hash any feature recorded for `rel`, this run's writes included. */
function recordedHashesFor(ctx: RunContext, rel: string, extra?: string): Set<string> {
    const hashes = new Set<string>()
    if (extra) hashes.add(extra)
    const posix = toPosix(rel)
    for (const tracker of trackersOf(ctx, rel)) hashes.add(tracker.hash)
    // A file its old owner queued for deletion is still that owner's pristine copy to the feature taking it over.
    for (const queued of (ctx.state[OBSOLETE_QUEUE_KEY] as QueuedObsolete[] | undefined) ?? []) {
        if (toPosix(queued.rel) === posix) hashes.add(queued.recordedHash)
    }
    return hashes
}

const STAGED_PREFIX = 'staged:'

/** Upstream hashes staged as a `.new` for `rel` and not written since, across every feature. */
function stagedHashesFor(ctx: RunContext, rel: string): Set<string> {
    const posix = toPosix(rel)
    const hashes = new Set<string>()
    for (const [key, value] of Object.entries(ctx.state)) {
        if (!key.startsWith(STAGED_PREFIX) || !value || typeof value !== 'object') continue
        for (const [r, h] of Object.entries(value as Record<string, string>)) {
            if (toPosix(r) === posix) hashes.add(h)
        }
    }
    return hashes
}

/** Remembers `hash` as the version staged for `rel`, or forgets every staged version of `rel` when undefined. */
function setStagedHash(ctx: RunContext, featureId: string, rel: string, hash: string | undefined): void {
    if (hash !== undefined) {
        const key = `${STAGED_PREFIX}${featureId}`
        ctx.state[key] = { ...(ctx.state[key] as Record<string, string> | undefined), [rel]: hash }
        return
    }
    const posix = toPosix(rel)
    for (const [key, value] of Object.entries(ctx.state)) {
        if (!key.startsWith(STAGED_PREFIX) || !value || typeof value !== 'object') continue
        const map = value as Record<string, string>
        if (Object.keys(map).some((r) => toPosix(r) === posix)) {
            ctx.state[key] = Object.fromEntries(Object.entries(map).filter(([r]) => toPosix(r) !== posix))
        }
    }
}

/** Set by `pull` and `add`: writes into an existing project go through the drift check. */
export const UPDATING_STATE_KEY = 'updating'

/** Set by `battlestack pull`: every installed feature is updated in the same run. */
export const PULLING_STATE_KEY = 'pulling'
const LEDGER_STATE_KEY = 'update:ledger'

function isUpdating(ctx: RunContext): boolean {
    return ctx.state[UPDATING_STATE_KEY] === true
}

/** What the drift-aware writers did this run, across every feature and plugin. */
export interface UpdateLedger {
    /** Every rel a drift-aware writer classified. The pull-level overwrite check skips these. */
    handled: string[]
    merged: string[]
    conflicts: string[]
    staged: string[]
    /** Steps a person has to take, reported by features whose `execute` has no report to return. */
    actions: string[]
    /** Optional changes a person may make. Unlike `actions`, they leave the pull without work left. */
    suggestions: string[]
    /** Posix rels a writer left unwritten because the project declined them. */
    declined: string[]
    /** Edits to files the project shares with features, such as `package.json`, for a person to review. */
    changes: string[]
}

export function updateLedger(ctx: RunContext): UpdateLedger {
    // Plugins on another core version may have created it with fewer fields.
    const existing = ctx.state[LEDGER_STATE_KEY] as Partial<UpdateLedger> | undefined
    if (existing) {
        existing.handled ??= []
        existing.merged ??= []
        existing.conflicts ??= []
        existing.staged ??= []
        existing.actions ??= []
        existing.suggestions ??= []
        existing.declined ??= []
        existing.changes ??= []
        return existing as UpdateLedger
    }
    const ledger: UpdateLedger = { handled: [], merged: [], conflicts: [], staged: [], actions: [], suggestions: [], declined: [], changes: [] }
    ctx.state[LEDGER_STATE_KEY] = ledger
    return ledger
}

function pushOnce(list: string[], rel: string): void {
    if (!list.includes(rel)) list.push(rel)
}

/**
 * Posix rels owned under any feature, which `pull` seeds from the manifest's `ownedByUser`.
 * Ownership is per path: a rel one feature owns is off limits to every feature's writes.
 */
export function ownedAnywhere(ctx: RunContext): Set<string> {
    const owned = new Set<string>()
    for (const [key, value] of Object.entries(ctx.state)) {
        if (!key.startsWith('owned:') || !Array.isArray(value)) continue
        for (const rel of value as string[]) owned.add(toPosix(rel))
    }
    return owned
}

/** Posix rels declined under any feature, which `pull` seeds from the manifest's `declinedFiles`. */
export function declinedAnywhere(ctx: RunContext): Set<string> {
    const declined = new Set<string>()
    for (const [key, value] of Object.entries(ctx.state)) {
        if (!key.startsWith('declined:') || !Array.isArray(value)) continue
        for (const rel of value as string[]) declined.add(toPosix(rel))
    }
    return declined
}

/** Set by `battlestack restore`: a writer touches only these posix rels and leaves every other file as it is. */
export const RESTORE_ONLY_STATE_KEY = 'restore:only'

function restoreOnly(ctx: RunContext): Set<string> | undefined {
    return ctx.state[RESTORE_ONLY_STATE_KEY] as Set<string> | undefined
}

function ownedAcross(ctx: RunContext, features: TrackedFeatureFiles[]): Set<string> {
    const owned = ownedAnywhere(ctx)
    for (const f of features) for (const rel of f.owned) owned.add(toPosix(rel))
    return owned
}

/**
 * Writes one file into an existing project without losing local edits: a pristine or
 * missing file is written, an edited or untracked one is merged three-way, or staged
 * under `.battlestack/pull/` when no base is known.
 */
export async function writeGuarded(
    ctx: RunContext,
    featureId: string,
    rel: string,
    content: Buffer,
    report: UpdateReport = { written: [], skipped: [], notes: [] },
    ownedSet: Set<string> = new Set(),
): Promise<UpdateReport> {
    const dest = path.join(ctx.projectDir, rel)
    const recordedHashes = recordedHashesFor(ctx, rel)
    const owned = ownedSet.has(rel) || ownedAnywhere(ctx).has(toPosix(rel))
    const { state, newHash } = await classifyForUpdate(dest, rel, content, owned, recordedHashes, stagedHashesFor(ctx, rel))
    const recorded = (ctx.state[`files:${featureId}`] as Record<string, string> | undefined)?.[rel]
    await applyUpdateState(ctx, featureId, { state, dest, rel, newContent: content, newHash, recordedHash: recorded, recordedHashes, report })
    return report
}

async function applyUpdateState(
    ctx: RunContext,
    featureId: string,
    args: {
        state: UpdateState
        dest: string
        rel: string
        newContent: Buffer
        newHash: string
        recordedHash: string | undefined
        recordedHashes: Set<string>
        report: UpdateReport
    },
): Promise<void> {
    const { state, dest, rel, newContent, newHash, recordedHash, recordedHashes, report } = args
    const overwrite = ctx.state.overwrite === true
    pushOnce(updateLedger(ctx).handled, toPosix(rel))

    // Declined files stay deleted under `--force` and `--overwrite` too; `battlestack restore` brings one back.
    if (declinedAnywhere(ctx).has(toPosix(rel))) {
        pushOnce(updateLedger(ctx).declined, toPosix(rel))
        report.notes.push(`${rel}: declined (the project deleted it), not written`)
        return
    }
    const only = restoreOnly(ctx)
    if (only && !only.has(toPosix(rel))) return

    // Every branch that changes (or blesses) the on-disk bytes also moves the baseline
    // of every OTHER feature tracking this rel (their maps are pre-seeded by pull/add),
    // mirroring the scaffold path; otherwise a shared file drifts for them permanently.

    // `--overwrite` ignores every protection.
    if (overwrite) {
        await mkdir(path.dirname(dest), { recursive: true })
        await writeFile(dest, newContent)
        recordFile(ctx, featureId, rel, newHash)
        rebaselineRecordedFile(ctx, rel, newHash)
        report.written.push(rel)
        await clearArtifacts(ctx, dest, rel)
        return
    }

    if (state === 'owned') {
        if (recordedHash) recordFile(ctx, featureId, rel, recordedHash)
        return
    }
    if (state === 'missing') {
        await mkdir(path.dirname(dest), { recursive: true })
        await writeFile(dest, newContent)
        recordFile(ctx, featureId, rel, newHash)
        rebaselineRecordedFile(ctx, rel, newHash)
        report.written.push(rel)
        // A recorded hash means the user deleted a tracked file.
        if (recordedHash) (report.restoredDeleted ??= []).push(rel)
        else recordCreated(ctx, featureId, rel)
        return
    }
    if (state === 'converged') {
        recordFile(ctx, featureId, rel, newHash)
        rebaselineRecordedFile(ctx, rel, newHash)
        report.written.push(rel)
        await clearArtifacts(ctx, dest, rel)
        return
    }
    if (state === 'pristine') {
        await writeFile(dest, newContent)
        recordFile(ctx, featureId, rel, newHash)
        rebaselineRecordedFile(ctx, rel, newHash)
        report.written.push(rel)
        await clearArtifacts(ctx, dest, rel)
        return
    }
    // drifted + `--force`: overwrite, keeping the user's content as a staged `.bak`.
    if (ctx.state.force === true) {
        const currentContent = await readFile(dest)
        const bakPath = stagedArtifact(ctx, rel, '.bak')
        await rmIfExists(stagedArtifact(ctx, rel, '.new'))
        await rmIfExists(stagedArtifact(ctx, rel, '.patch'))
        await rmIfExists(`${dest}.battlestack.new`)
        await rmIfExists(`${dest}.battlestack.patch`)
        await rmIfExists(`${dest}.battlestack.bak`)
        await mkdir(path.dirname(bakPath), { recursive: true })
        await writeFile(bakPath, currentContent)
        await writeFile(dest, newContent)
        recordFile(ctx, featureId, rel, newHash)
        rebaselineRecordedFile(ctx, rel, newHash)
        report.written.push(rel)
        const bakRel = path.relative(ctx.projectDir, bakPath)
        report.notes.push(`${rel}: overwritten (--force); prior content saved to ${bakRel}`)
        return
    }
    if (!isBinaryPath(rel) && await mergeInPlace(ctx, featureId, { dest, rel, newContent, newHash, recordedHashes, report })) return

    // drifted, no base to merge against: stage the new version and a patch.
    pushOnce(updateLedger(ctx).staged, toPosix(rel))
    const newPath = stagedArtifact(ctx, rel, '.new')
    await mkdir(path.dirname(newPath), { recursive: true })
    await writeFile(newPath, newContent)
    // The record keeps the version the user's file started from; the staged one only marks a `.new` taken as is.
    setStagedHash(ctx, featureId, rel, newHash)
    // A file moving in from another feature takes over that feature's hash, so it stays tracked once that record is dropped.
    const own = ctx.state[`files:${featureId}`] as Record<string, string> | undefined
    const tracked = Object.keys(own ?? {}).some((r) => toPosix(r) === toPosix(rel))
    const startedFrom = [...recordedHashes][0]
    if (!tracked && startedFrom !== undefined) recordFile(ctx, featureId, rel, startedFrom)
    // Legacy in-tree artifacts beside the real file.
    await rmIfExists(`${dest}.battlestack.new`)
    await rmIfExists(`${dest}.battlestack.patch`)
    report.skipped.push(rel)

    // A textual diff of a binary asset is noise, so stage only the `.new` there.
    if (isBinaryPath(rel)) {
        await rmIfExists(stagedArtifact(ctx, rel, '.patch'))
        return
    }

    const currentContent = await readFile(dest, 'utf8')
    const patchPath = stagedArtifact(ctx, rel, '.patch')
    const patch = createPatch(rel, currentContent, newContent.toString('utf8'), 'current', 'new')
    await writeFile(patchPath, patch, 'utf8')
}

/**
 * Merges upstream into an edited file against the upstream bytes it started from. The
 * result is written in place, with diff3 conflict markers where both sides changed the
 * same lines. False when no base is known or git is unavailable.
 */
async function mergeInPlace(
    ctx: RunContext,
    featureId: string,
    args: { dest: string, rel: string, newContent: Buffer, newHash: string, recordedHashes: Set<string>, report: UpdateReport },
): Promise<boolean> {
    const { dest, rel, newContent, newHash, recordedHashes, report } = args
    const base = await findBase(ctx.projectDir, rel, recordedHashes)
    if (!base) return false
    const current = await readFile(dest)
    const merged = await threeWayMerge(current, base, newContent, mergeLabels(rel, featureId))
    if (!merged) return false

    await writeFile(dest, merged.content)
    await storeBase(ctx.projectDir, newContent)
    // The recorded hash is the upstream bytes, so the next pull merges against them again.
    recordFile(ctx, featureId, rel, newHash)
    rebaselineRecordedFile(ctx, rel, newHash)
    await clearArtifacts(ctx, dest, rel)
    const ledger = updateLedger(ctx)
    if (merged.conflicts) {
        pushOnce(ledger.conflicts, toPosix(rel))
        ;(report.conflicts ??= []).push(rel)
    } else {
        pushOnce(ledger.merged, toPosix(rel))
        ;(report.merged ??= []).push(rel)
    }
    return true
}

const OBSOLETE_QUEUE_KEY = 'obsolete:queue'

interface QueuedObsolete {
    rel: string
    recordedHash: string
    edited?: boolean
}

const DEFERRED_QUEUE_KEY = 'obsolete:deferred'

/** A rel a feature left to a later-ordered owner, kept in case that owner stops shipping it. */
interface DeferredWrite {
    featureId: string
    rel: string
    content: Buffer
}

/**
 * Makes `deleteObsoleteFiles` queue obsolete files until `removeQueuedObsoleteFiles`. A file
 * moving to a feature that updates later in the same run is then neither deleted nor unmanaged
 * by its old owner, and the new owner can merge an edited one against the old owner's record.
 */
export function queueObsoleteDeletions(ctx: RunContext): void {
    ctx.state[OBSOLETE_QUEUE_KEY] = []
    ctx.state[DEFERRED_QUEUE_KEY] = []
}

/**
 * Writes deferred files whose later owner dropped them, then deletes the queued files no feature
 * tracks now that are still pristine, and returns the edited ones as no longer managed.
 */
export async function removeQueuedObsoleteFiles(ctx: RunContext): Promise<{ removed: string[], unmanaged: string[] }> {
    const deferred = (ctx.state[DEFERRED_QUEUE_KEY] as DeferredWrite[] | undefined) ?? []
    delete ctx.state[DEFERRED_QUEUE_KEY]
    for (const { featureId, rel, content } of deferred) {
        // The deferring feature still carries its own record of `rel`, so only other trackers count.
        const otherOwner = trackersOf(ctx, rel).some((t) => t.featureId !== featureId)
        if (!otherOwner) await writeGuarded(ctx, featureId, rel, content)
    }

    const queue = (ctx.state[OBSOLETE_QUEUE_KEY] as QueuedObsolete[] | undefined) ?? []
    delete ctx.state[OBSOLETE_QUEUE_KEY]
    const tracked = new Set([...recordedFiles(ctx)].map((r) => toPosix(r.rel)))
    const removed: string[] = []
    const unmanaged: string[] = []
    for (const { rel, recordedHash, edited } of queue) {
        if (tracked.has(toPosix(rel))) continue
        const dest = path.join(ctx.projectDir, rel)
        if (!(await exists(dest))) continue
        if (edited || !(await diskHashes(dest)).includes(recordedHash)) {
            if (edited) unmanaged.push(rel)
            continue
        }
        await rm(dest, { force: true })
        await clearArtifacts(ctx, dest, rel)
        removed.push(rel)
    }
    return { removed, unmanaged }
}

/**
 * Deletes pristine files no longer shipped. User-owned or modified ones stay, with a note, and
 * one another feature still tracks is only dropped from this feature's records.
 */
export async function deleteObsoleteFiles(
    ctx: RunContext,
    featureId: string,
    prev: InstalledFeatureRecord | null,
    seen: Set<string>,
    ownedSet: Set<string>,
    trackedElsewhere: Set<string>,
    report: UpdateReport,
): Promise<void> {
    if (!prev || restoreOnly(ctx)) return
    pruneDeclined(ctx, featureId, prev, seen)
    // `prev.id` may be the manifest fqid while state maps key on the bare `featureId`,
    // and an earlier feature's update in this same run may have re-baselined our map.
    const live = (ctx.state[`files:${featureId}`] as Record<string, string> | undefined) ?? {}
    const owned = ownedAnywhere(ctx)
    for (const [rel, prevHash] of Object.entries(prev.files)) {
        if (seen.has(rel)) continue
        // A posix key that an older string-patch recorded next to the emitted native one
        // (Windows): the same file, still shipped, so only the stray key goes.
        if (seen.has(path.join(rel))) {
            dropRecordedFile(ctx, featureId, rel)
            continue
        }
        const recordedHash = live[rel] ?? prevHash
        dropRecordedFile(ctx, featureId, rel)
        if (trackedElsewhere.has(toPosix(rel))) continue
        const dest = path.join(ctx.projectDir, rel)
        if (!(await exists(dest))) continue
        if (ownedSet.has(rel) || owned.has(toPosix(rel))) {
            report.notes.push(
                `file no longer shipped but user-owned, left in place: ${rel}; review and remove manually if no longer needed`,
            )
            continue
        }
        const pristine = (await diskHashes(dest)).includes(recordedHash)
        const queue = ctx.state[OBSOLETE_QUEUE_KEY] as QueuedObsolete[] | undefined
        if (queue) {
            queue.push({ rel, recordedHash, ...(pristine ? {} : { edited: true }) })
        } else if (pristine) {
            await rm(dest, { force: true })
            await clearArtifacts(ctx, dest, rel)
            report.notes.push(`removed obsolete file: ${rel}`)
        } else {
            report.notes.push(
                `file no longer shipped but user-modified, left in place: ${rel}`,
            )
            ;(report.unmanaged ??= []).push(rel)
        }
    }
}

/** A declined rel the feature no longer ships has nothing left to decline. */
function pruneDeclined(ctx: RunContext, featureId: string, prev: InstalledFeatureRecord, seen: Set<string>): void {
    const key = `declined:${featureId}`
    const declined = (ctx.state[key] as string[] | undefined) ?? prev.declinedFiles
    if (!declined) return
    const shipped = new Set([...seen].map(toPosix))
    ctx.state[key] = declined.filter((rel) => shipped.has(toPosix(rel)))
}

export async function updateFromTemplateDir(
    ctx: RunContext,
    featureId: string,
    srcDir: string,
    prev: InstalledFeatureRecord | null,
    opts: TemplateDirOptions = {},
): Promise<UpdateReport> {
    return updateFromTemplateDirs(ctx, featureId, [srcDir], prev, [], opts)
}

/** Aggregates `seen` across every subtree before the obsolete-file pass. A later directory wins per file. */
export async function updateFromTemplateDirs(
    ctx: RunContext,
    featureId: string,
    srcDirs: string[],
    prev: InstalledFeatureRecord | null,
    keepRels: string[] = [],
    opts: TemplateDirOptions = {},
): Promise<UpdateReport> {
    const report: UpdateReport = { written: [], skipped: [], notes: [] }
    const seen = new Set<string>(keepRels)
    const ownedSet = new Set(prev?.ownedByUser ?? [])

    // Carry every previously-tracked baseline hash forward.
    if (prev) {
        const seeded = (ctx.state[`files:${featureId}`] as Record<string, string> | undefined) ?? {}
        ctx.state[`files:${featureId}`] = { ...prev.files, ...seeded }
    }

    for (const p of ownedSet) recordOwned(ctx, featureId, p)
    const owned = ownedAnywhere(ctx)
    if (prev?.declinedFiles && ctx.state[`declined:${featureId}`] === undefined) {
        ctx.state[`declined:${featureId}`] = [...prev.declinedFiles]
    }

    const { deferredToLater, trackedElsewhere } = sharedRelOwnership(ctx, featureId)

    // An excluded rel is not in `seen`: a previously-installed copy is now obsolete and
    // the deleteObsoleteFiles pass below removes it (if still pristine).
    for (const [rel, src] of await templateFiles(srcDirs, opts.exclude)) {
        seen.add(rel)
        // A rel a later-ordered feature also ships (landing-shell over nuxt-ui's app
        // shell): the bytes on disk are that feature's, so emitting ours here would
        // silently replace them.
        const laterOwner = deferredToLater.get(toPosix(rel))
        if (laterOwner !== undefined) {
            // Repair an already-stale baseline while deferring: when disk matches the
            // later owner's own baseline (pristine from its perspective), the stale
            // hashes other features carry (from before shared-rel re-baselining
            // existed, or where neither feature is bumped this release) can safely
            // move to the on-disk bytes, and stale merge artifacts go with them.
            // User-drifted bytes are left for the later owner's update to classify.
            const dest = path.join(ctx.projectDir, rel)
            if (await exists(dest)) {
                const diskHash = await hashFile(dest)
                const ownerMap = ctx.state[`files:${laterOwner}`] as Record<string, string> | undefined
                const ownerHash = Object.entries(ownerMap ?? {})
                    .find(([r]) => toPosix(r) === toPosix(rel))?.[1]
                if (ownerHash === diskHash) {
                    rebaselineRecordedFile(ctx, rel, diskHash)
                    await clearArtifacts(ctx, dest, rel)
                }
            }
            const deferred = ctx.state[DEFERRED_QUEUE_KEY] as DeferredWrite[] | undefined
            deferred?.push({ featureId, rel, content: await readFile(src) })
            report.notes.push(`${rel}: also shipped by ${laterOwner} (which runs later), left unchanged`)
            continue
        }
        const dest = path.join(ctx.projectDir, rel)
        const recordedHash = prev?.files[rel]
        const recordedHashes = recordedHashesFor(ctx, rel, recordedHash)
        const newContent = await readFile(src)
        const { state, newHash } = await classifyForUpdate(
            dest,
            rel,
            newContent,
            owned.has(toPosix(rel)),
            recordedHashes,
            stagedHashesFor(ctx, rel),
        )
        await applyUpdateState(ctx, featureId, {
            state,
            dest,
            rel,
            newContent,
            newHash,
            recordedHash,
            recordedHashes,
            report,
        })
    }

    await deleteObsoleteFiles(ctx, featureId, prev, seen, ownedSet, trackedElsewhere, report)
    return report
}

export async function isDir(p: string): Promise<boolean> {
    try {
        const s = await stat(p)
        return s.isDirectory()
    } catch {
        return false
    }
}
