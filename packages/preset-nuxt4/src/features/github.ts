import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { rm } from 'node:fs/promises'
import type { Feature } from '@battlestack/core/types/feature.js'
import type { PackageManager } from '@battlestack/core/types/package-manager.js'
import type { RunContext } from '@battlestack/core/types/run-context.js'
import type { UpdateReport } from '@battlestack/core/types/update-report.js'
import { dropRecordedFile, hashFile } from '@battlestack/core/manifest.js'
import { exists } from '@battlestack/core/utils/fs.js'
import { templatesDir, writeRecorded } from '@battlestack/core/utils/templates.js'
import { STAGE } from '@battlestack/core/constants/stages.js'
import { applyVars, renderPmVars } from '../utils/pm-template.js'

const FEATURE_ID = 'shared:github'

/** GitHub Actions gate: lint, typecheck, coverage, dependency audit. `<pm> audit` is advisory. */
export const githubFeature: Feature = {
    id: 'shared:github',
    version: '3.1.2',
    label: 'GitHub Actions workflows',
    stage: STAGE.GITIGNORE,
    failureIsNonFatal: true,

    // The workflow runs the project's own package manager.
    collectDocs(ctx) {
        const audit = `${String(ctx.state.packageManager ?? 'pnpm')} audit`
        return [
            {
                heading: 'GitHub Actions',
                body: [
                    '`.github/workflows/lint-test.yml` runs lint, typecheck, test coverage and a dependency audit on pushes/PRs (plus a weekly scheduled run). Runs on `ubuntu-latest` by default, so it needs no self-hosted runner.',
                    '',
                    '`.github/workflows/release.yml` cuts a version number: **Actions → Release → Run workflow**, pick `patch`, `minor` or `major`. It reads the highest `v*` tag, bumps it, pushes the new annotated tag and publishes a GitHub release with generated notes. Dispatch-only: no push or merge triggers it, because the number is a human decision.',
                    '',
                    'It writes no commit and opens no pull request, so it needs no PAT and never argues with a protected branch. The version is a property of the tagged commit; the deploy pipeline derives it with `git describe` and bakes it into the image. Tagging does not deploy.',
                    '',
                    'Every step needs no configuration: they pass on a fresh clone or a fork. Nothing in this workflow talks to a service the repo cannot provide.',
                    '',
                    'Dependency scanning comes in two layers. `' + audit + '` runs on every push as an **advisory** step: it never fails the build, and its counts are written to the job summary so a non-blocking result is still visible without expanding a log. On pull requests, `dependency-review-action` is the **blocking** gate: it diffs the PR against its base and refuses anything the PR newly introduces at high severity or above.',
                    '',
                    'Know the limits of that blocking claim before you rely on it. `dependency-review-action` is free on public repositories but needs GitHub Advanced Security on private ones, where it fails every pull request on a licence the repo does not have. The step is therefore gated on `github.event.repository.visibility == \'public\'` and skips itself on a private repo. It also only runs on `pull_request` events. **A private scaffold, or a push straight to a branch with no open PR, therefore has no blocking dependency gate at all**, only the advisory audit. If that matters to you, either buy Advanced Security and drop the visibility condition, or add `--audit-level=critical` to the audit step and remove its `continue-on-error`.',
                    '',
                    'A freshly scaffolded project\'s `' + audit + '` will report findings in transitive dependencies of the AI and framework stack. That is the npm-ecosystem baseline for an unpinned dependency tree, not a defect the scaffold introduced, and not something this project can unilaterally clear. The CI gate is shaped around that fact: `dependency-review-action` blocks vulnerabilities your changes *introduce*, while the audit step reports the standing baseline without failing the build.',
                    '',
                    'To run it on a self-hosted runner instead, set the repo/org variable `CI_RUNNER` to your runner\'s label; no template edit needed. If that runner\'s image is missing packages `ubuntu-latest` already has, set `CI_RUNNER_APT_PACKAGES` (space-separated) to have both workflows `apt-get install` them first; leave it unset to skip that step entirely.',
                    '',
                    'Secrets: any Docker build secrets declared by enabled features (see the Docker section for the exact env var names). This workflow itself needs none.',
                    '',
                    '`lint-test.yml` is a quality gate only: **this feature ships no deploy, and merging runs none.** Deployment comes from a separate feature, which a plugin contributes; it brings its own pipeline (not necessarily a GitHub workflow, since it targets whichever CI runs the deploy), its own deploy secrets and its own section in this file.',
                    '',
                    'So if the project holds deploy files this document says nothing about, that feature is installed but not documenting itself. `features[].files` in `.battlestack/manifest.json` maps every tracked path to the feature that wrote it, which is how to find out which one.',
                ].join('\n'),
                targets: ['readme', 'agents'] as const satisfies Array<'readme' | 'agents'>,
            },
        ]
    },

    async execute(ctx) {
        await emit(ctx)
    },

    async update(ctx): Promise<UpdateReport> {
        const written = await emit(ctx)
        const { removed, kept } = await dropObsolete(ctx)
        const notes: string[] = []
        if (removed.length > 0) notes.push(`removed, no longer shipped by this feature: ${removed.join(', ')}`)
        for (const rel of kept) {
            notes.push(`${rel}: edited since install, so left in place and no longer managed; delete it by hand if unused`)
        }
        return { written, skipped: [], notes, unmanaged: kept }
    },
}

async function emit(ctx: RunContext): Promise<string[]> {
    // Single-segment `templatesDir(…, '.github')`. `workflows/` is joined separately.
    const workflowsDir = path.join(templatesDir(import.meta.url, '..', '..', 'templates', '.github'), 'workflows')
    const written: string[] = []

    // Rendered per package manager, not copied.
    const pm = String(ctx.state.packageManager ?? 'pnpm') as PackageManager
    const workflowRel = '.github/workflows/lint-test.yml'
    await writeRecorded(
        ctx,
        FEATURE_ID,
        workflowRel,
        applyVars(
            await readFile(path.join(workflowsDir, 'lint-test.yml'), 'utf8'),
            renderPmVars(pm),
        ),
    )
    written.push(workflowRel)

    // Copied verbatim: it never runs the project's package manager, so there is nothing in it
    // to render per manager.
    const releaseRel = '.github/workflows/release.yml'
    await writeRecorded(
        ctx,
        FEATURE_ID,
        releaseRel,
        await readFile(path.join(workflowsDir, 'release.yml'), 'utf8'),
    )
    written.push(releaseRel)

    return written
}

/** Paths this feature emitted in earlier versions and no longer owns. */
const OBSOLETE_PATHS = [
    '.github/workflows/lint-test-sonarqube.yml',
    'sonar-project.properties',
    '.github/workflows/development.yml',
    '.github/workflows/staging.yml',
    '.github/workflows/production.yml',
]

/** The key `map` records `rel` under, whichever separator it was written with. */
function recordedKey(map: Record<string, string>, rel: string): string | undefined {
    return Object.keys(map).find((key) => key.replaceAll(path.sep, '/') === rel)
}

function trackedByAnotherFeature(ctx: RunContext, rel: string): boolean {
    return Object.entries(ctx.state).some(([key, value]) =>
        key.startsWith('files:') && key !== `files:${FEATURE_ID}`
        && Boolean(value) && typeof value === 'object'
        && recordedKey(value as Record<string, string>, rel) !== undefined)
}

/**
 * Drops files earlier versions shipped. A file this feature never recorded is the project's
 * own and is not touched. One another feature now writes is only unrecorded here. Otherwise
 * an untouched file is deleted, and an edited one is left on disk unrecorded, so a project
 * that customised it keeps it and owns it.
 */
async function dropObsolete(ctx: RunContext): Promise<{ removed: string[], kept: string[] }> {
    const recorded = (ctx.state[`files:${FEATURE_ID}`] as Record<string, string> | undefined) ?? {}
    const removed: string[] = []
    const kept: string[] = []
    for (const rel of OBSOLETE_PATHS) {
        const key = recordedKey(recorded, rel)
        if (key === undefined) continue
        const abs = path.join(ctx.projectDir, rel)
        if (!(await exists(abs)) || trackedByAnotherFeature(ctx, rel)) {
            dropRecordedFile(ctx, FEATURE_ID, key)
            continue
        }
        if (recorded[key] === (await hashFile(abs))) {
            await rm(abs, { force: true })
            removed.push(rel)
        } else {
            kept.push(rel)
        }
        dropRecordedFile(ctx, FEATURE_ID, key)
    }
    return { removed, kept }
}
