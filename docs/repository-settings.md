# Repository settings

Some guarantees this project relies on are GitHub configuration, not code. They
cannot be enforced from the repository, so they are recorded here and applied
deliberately. A setting that only ever lived in a settings page is one nobody can
review and nobody notices losing.

## What gates `main`

Two rulesets apply, and they stack. The most restrictive rule wins, so each one
only has to state its own concern.

| Ruleset | Source | Enforces |
| --- | --- | --- |
| `Require PR approval` | Organization (`SevenLabnl`) | One approving review, stale reviews dismissed on push, review threads resolved, no deletion, no force-push. |
| `Require CI to pass` | This repository | The eight CI checks must succeed before a pull request can merge. |

The organization ruleset also covers `development`, `staging` and `master`, and
changing it needs organization admin. That is why the CI requirement is a
separate repository-level ruleset: it targets only the default branch and can be
reviewed and applied without touching other repositories.

## The CI requirement

[`.github/rulesets/require-ci-to-pass.json`](../.github/rulesets/require-ci-to-pass.json)
is the definition. It requires every job in [`ci.yml`](../.github/workflows/ci.yml):

```
Feature version bump check
Changelog entry
Type-check and test (Node 24)
Type-check and test (Node 26)
Type-check, test, build, CLI smoke (Windows, Node 24)
Type-check, test, build, CLI smoke (Windows, Node 26)
Scaffold a project and run its own gates
Scaffold with the theme layer and build it
```

Each context is pinned to `integration_id: 15368`, the GitHub Actions app, so
another app cannot satisfy a requirement by posting a check that merely shares a
name.

Contexts are matched by the job's **display name**, not its key. Renaming a job's
`name:` in `ci.yml` silently stops satisfying the requirement, and the pull
request waits forever on a check that will never report under the old name.
Rename the job and this file together.

`ci.yml` triggers on every `pull_request` with no path filter, so all eight always
run. That matters: a required check that never reports blocks a pull request
indefinitely rather than failing it.

### Applying it

```
gh api -X POST repos/SevenLabnl/battlestack/rulesets \
  --input .github/rulesets/require-ci-to-pass.json
```

Updating an existing one needs its id, which `gh api
repos/SevenLabnl/battlestack/rulesets` lists:

```
gh api -X PUT repos/SevenLabnl/battlestack/rulesets/<id> \
  --input .github/rulesets/require-ci-to-pass.json
```

Verify what is actually live, rather than trusting this file:

```
gh api repos/SevenLabnl/battlestack/rulesets/<id>
```

### If CI itself breaks

Do not delete the ruleset. Set `"enforcement": "evaluate"` and re-apply, which
reports results without blocking, then set it back to `"active"`. A deleted
ruleset is easy to forget to restore; a downgraded one shows up in the rulesets
list.

## Deliberate choices

**Strict mode is on.** `strict_required_status_checks_policy: true`, so a branch
must be up to date with `main` before it merges, and CI runs again on the updated
branch. Without it, two pull requests that each pass alone can break `main`
together.

**The bump-check gate compares against the latest release tag, not `main`.** A
feature needs one version bump per release: once one pull request has bumped it,
later ones in the same release cycle change it without bumping again, so open
pull requests do not collide on the same version line.

The cost is updating every pull request whenever `main` moves. The repository's
`allow_update_branch` setting adds an "Update branch" button for that. It is not
part of the ruleset, so it is applied on its own:

```
gh api -X PATCH repos/SevenLabnl/battlestack -F allow_update_branch=true
```

**No bypass actors.** Nobody can merge past a failing check. The organization
ruleset grants a `pull_requests_only` bypass for the approval requirement, which
does not extend here.

**The `skip-bump-check` label is the one exception.** On a pull request it sets
`SKIP_BUMP_CHECK=1` for the Feature version bump check, which then passes; every
other job still runs. Adding or removing the label reruns CI, so no push is
needed. Use it for a change that doesn't alter what a feature emits for existing
projects, and say why in the pull request.

**`skip-changelog` does the same for the Changelog entry check**, for a change
under `packages/` with nothing to tell users. Dependabot applies it to its
dev-tooling npm and Actions updates. Its base image and MCP server updates change
what a scaffold emits, so they get a changelog line instead.

## Auto-merge

Auto-merge is currently **off** (`allow_auto_merge: false`), so the button does
not appear on a pull request.

It is worth understanding the order of operations before enabling it. Auto-merge
waits for required checks and required reviews, and merges when they are all
satisfied. With no required status checks it would merge the moment an approval
landed, regardless of CI, which is the opposite of what it looks like it does.
Enabling auto-merge is only safe once the CI requirement above is live:

```
gh api -X PATCH repos/SevenLabnl/battlestack --field allow_auto_merge=true
```

Note also that GitHub does not allow approving your own pull request. With one
required approval, a solo pull request needs another reviewer or a bypass, and
auto-merge will wait rather than merge.

## Release interaction

The release flow depends on this and already accounts for it. GitHub runs no
workflows for a push or pull request authored by the built-in `GITHUB_TOKEN`, so
a release pull request opened with it would show zero checks and could never
satisfy a required check.

[`prepare-release.yml`](../.github/workflows/prepare-release.yml) therefore
authors both the push and the pull request with `RELEASE_PR_TOKEN`, and refuses
to run when that secret is missing. Keep it configured. See
[Releasing](releasing.md) for the rest of the one-time setup.

`release.yml` pushes only a tag and the `production` branch, never `main`, so
nothing in the publish path is affected.
