#!/usr/bin/env node
/**
 * The release step behind `pnpm version-packages`: `changeset version` picks the next version
 * from the pending changesets and sets it on every publishable package (they are one fixed
 * group), then their text becomes the new CHANGELOG.md section, above the commit subjects.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readChangesets, renderNotes } from './changesets.mjs'
import { writeChangelog } from './release-version.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Read before `changeset version`, which deletes the files.
const pending = readChangesets(ROOT)
if (pending.length === 0) {
    console.error('No changesets in .changeset/, so there is nothing to release.')
    process.exit(1)
}
const notes = renderNotes(pending)

const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const before = run('node', ['scripts/release-version.mjs', '--print']).trim()
run('pnpm', ['exec', 'changeset', 'version'])
const version = run('node', ['scripts/release-version.mjs', '--print']).trim()
if (version === before) {
    console.error(`changeset version left the packages at ${before}.`)
    process.exit(1)
}

writeChangelog(version, notes)
run('node', ['scripts/release-version.mjs', '--check'])
console.log(`${before} -> ${version} from ${pending.length} changeset(s)`)
console.log(version)
