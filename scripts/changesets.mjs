/**
 * Reading and checking the pending changesets in `.changeset/`, shared by the changelog
 * gate (scripts/changelog-check.mjs) and the release (scripts/changeset-version.mjs).
 *
 * A changeset body is the changelog text: `- ` bullets for "All changes", and an optional
 * `### Breaking changes` heading whose bullets open the release notes.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

export const CHANGESET_DIR = '.changeset'
const BUMPS = new Set(['patch', 'minor', 'major'])
const BREAKING_RE = /^### Breaking changes\b.*$/m

/** True for a pending changeset path, as git reports it. */
export function isChangesetFile(file) {
    return /^\.changeset\/[^/]+\.md$/.test(file) && !/\/README\.md$/i.test(file)
}

/** `{ releases: { name: bump }, body }`, or `null` when the front matter is missing. */
export function parseChangeset(text) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
    if (!match) return null
    const releases = {}
    for (const line of match[1].split(/\r?\n/)) {
        if (!line.trim()) continue
        const entry = /^\s*["']?([^"':]+)["']?\s*:\s*(\S+)\s*$/.exec(line)
        releases[entry?.[1] ?? line.trim()] = entry?.[2] ?? ''
    }
    return { releases, body: match[2].trim() }
}

/** What is wrong with one changeset; `packages` is the set of publishable package names. */
export function changesetProblems(file, text, packages) {
    const parsed = parseChangeset(text)
    if (!parsed) return [`${file}: starts without the \`---\` front matter naming a package and its bump`]
    const problems = []
    const names = Object.keys(parsed.releases)
    if (names.length === 0) problems.push(`${file}: the front matter names no package`)
    for (const name of names) {
        if (!packages.has(name)) problems.push(`${file}: "${name}" is not a publishable package (${[...packages].join(', ')})`)
        if (!BUMPS.has(parsed.releases[name])) problems.push(`${file}: "${name}: ${parsed.releases[name]}" takes patch, minor or major`)
    }
    const bullets = parsed.body.split('\n').filter((line) => line.startsWith('- '))
    if (bullets.length === 0) problems.push(`${file}: has no \`- \` entry under the front matter`)
    return problems
}

/** Pending changesets in the order they were first committed, oldest first. */
export function readChangesets(root) {
    const dir = path.join(root, CHANGESET_DIR)
    if (!existsSync(dir)) return []
    return readdirSync(dir)
        .map((name) => `${CHANGESET_DIR}/${name}`)
        .filter(isChangesetFile)
        .map((file) => ({ file, text: readFileSync(path.join(root, file), 'utf8'), added: firstCommitted(root, file) }))
        .sort((a, b) => a.added - b.added || a.file.localeCompare(b.file))
}

/** The release notes: breaking entries under their own heading, then every other entry. */
export function renderNotes(changesets) {
    const breaking = []
    const rest = []
    for (const { text } of changesets) {
        const body = parseChangeset(text)?.body ?? ''
        const heading = BREAKING_RE.exec(body)
        if (!heading) {
            rest.push(body)
            continue
        }
        const before = body.slice(0, heading.index).trim()
        const after = body.slice(heading.index + heading[0].length)
        const next = after.search(/^### /m)
        breaking.push((next === -1 ? after : after.slice(0, next)).trim())
        const tail = next === -1 ? '' : after.slice(next).replace(/^### [^\n]*\n/, '').trim()
        rest.push([before, tail].filter(Boolean).join('\n'))
    }
    const all = rest.filter(Boolean).join('\n')
    if (breaking.length === 0) return all
    return [
        '### Breaking changes: read before upgrading',
        breaking.join('\n'),
        ...(all ? ['### All changes', all] : []),
    ].join('\n\n')
}

/** Unix time of the commit that added `file`; files not committed yet sort last. */
function firstCommitted(root, file) {
    try {
        const out = execFileSync('git', ['log', '--diff-filter=A', '--format=%ct', '--', file], { cwd: root, encoding: 'utf8' })
        const times = out.trim().split('\n').filter(Boolean)
        return times.length ? Number(times[times.length - 1]) : Number.MAX_SAFE_INTEGER
    } catch {
        return Number.MAX_SAFE_INTEGER
    }
}
