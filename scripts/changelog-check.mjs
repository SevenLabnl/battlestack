#!/usr/bin/env node
/**
 * PR gate: a change to what ships (anything under `packages/`, except each package's own `test/` and README)
 * must add or edit a changeset in `.changeset/`, which `pnpm version-packages` turns into the release notes.
 * Every changeset the PR touches must parse, and CHANGELOG.md is left to the release.
 *
 *   CHANGELOG_CHECK_BASE=origin/main node scripts/changelog-check.mjs
 *
 * Bypass with a truthy $SKIP_CHANGELOG_CHECK, which CI sets from the `skip-changelog` PR label.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { changesetProblems, isChangesetFile } from './changesets.mjs'

/** True for a path that reaches users: published package code, templates, or a package manifest. */
export function isShipped(file) {
    if (!file.startsWith('packages/')) return false
    return !/^packages\/[^/]+\/(test\/|README\.md$)/.test(file)
}

/** True when CHANGELOG.md still carries a `## Unreleased` section, which changesets replaced. */
export function hasUnreleased(markdown) {
    return /^## Unreleased\b/m.test(markdown)
}

/** Names of the publishable packages under `packages/`. */
export function publishableNames(root = '.') {
    const dir = path.join(root, 'packages')
    const names = new Set()
    for (const name of readdirSync(dir)) {
        const file = path.join(dir, name, 'package.json')
        if (!existsSync(file)) continue
        const json = JSON.parse(readFileSync(file, 'utf8'))
        if (!json.private) names.add(json.name)
    }
    return names
}

function git(args) {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function main() {
    if (/^(1|true|yes)$/i.test(process.env.SKIP_CHANGELOG_CHECK ?? '')) {
        console.log('changelog check bypassed via SKIP_CHANGELOG_CHECK')
        return
    }
    // The release PR consumes the changesets and writes CHANGELOG.md by design.
    if ((process.env.CHANGELOG_CHECK_HEAD_REF ?? '').startsWith('release/v')) {
        console.log('changelog check skipped for a release branch')
        return
    }
    const problems = []
    if (existsSync('CHANGELOG.md') && hasUnreleased(readFileSync('CHANGELOG.md', 'utf8'))) {
        problems.push('CHANGELOG.md has a `## Unreleased` section: move its entries into `.changeset/<name>.md` files')
    }

    const base = process.env.CHANGELOG_CHECK_BASE?.trim()
    const changed = base ? git(['diff', '--name-only', '--no-renames', `${base}...HEAD`]).split('\n').filter(Boolean) : []
    const touched = changed.filter((f) => isChangesetFile(f) && existsSync(f))
    const packages = publishableNames()
    for (const file of touched) problems.push(...changesetProblems(file, readFileSync(file, 'utf8'), packages))

    const shipped = changed.filter(isShipped)
    if (shipped.length > 0 && touched.length === 0) {
        problems.push(
            'this change ships, but adds or edits no changeset in `.changeset/`\n'
            + `  shipped files: ${shipped.slice(0, 5).join(', ')}${shipped.length > 5 ? `, +${shipped.length - 5} more` : ''}\n`
            + '  fix:   `pnpm changeset`, or write `.changeset/<name>.md` by hand (see .changeset/README.md)',
        )
    }

    if (problems.length > 0) {
        for (const p of problems) console.log(`FAIL: ${p}`)
        console.log('\nbypass (sparingly): SKIP_CHANGELOG_CHECK=1, or the `skip-changelog` label on the PR')
        process.exit(1)
    }
    if (!base) console.log('changelog check: no base ref (not a pull request), checked CHANGELOG.md only')
    else if (shipped.length === 0) console.log('OK: nothing under packages/ ships from this change, no changeset needed')
    else console.log(`OK: ${touched.length} changeset${touched.length === 1 ? '' : 's'}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
