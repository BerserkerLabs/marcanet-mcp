# Releasing

## Quick path

1. Open a PR and squash merge it into `main` once CI passes. Its title becomes the commit, so write it as a [Conventional Commit](https://www.conventionalcommits.org).
2. The **Release** workflow opens or updates a PR named `chore(main): release X.Y.Z`.
3. Review its changelog and version, then merge it.
4. The workflow creates the `vX.Y.Z` tag and the GitHub release, publishes to npm, and updates the [MCP Registry](../ia/0006-mcp-registry.md) entry.

Do not edit versions, create tags or run `npm publish` by hand.

## Which version comes next

| Commit | Example | Before 1.0.0 | From 1.0.0 |
| --- | --- | --- | --- |
| `fix:` | `fix: report the filing date` | 0.1.0 → 0.1.1 | 1.0.0 → 1.0.1 |
| `feat:` | `feat: search by owner` | 0.1.0 → 0.2.0 | 1.0.0 → 1.1.0 |
| `feat!:` or `BREAKING CHANGE:` | `feat!: rename a tool` | 0.1.0 → 0.2.0 | 1.0.0 → 2.0.0 |
| `docs:`, `test:`, `ci:`, `chore:`, `build:` | `docs: fix a typo` | No release | No release |

To choose a version yourself, add `Release-As: 1.0.0` to the body of a commit.

## One-time setup

- [ ] **GitHub:** repository **Settings > Actions > General**, enable **Allow GitHub Actions to create and approve pull requests**. If it is disabled, enable it for the organization first.
- [ ] **npm:** package **Settings > Trusted Publisher > GitHub Actions**:

| Field | Value |
| --- | --- |
| Organization or user | `BerserkerLabs` |
| Repository | `marcanet-mcp` |
| Workflow filename | `release.yml` |
| Environment name | Empty |
| Allowed actions | Enable `npm publish` |

## If something fails

| Problem | What to do |
| --- | --- |
| No release PR appears | Check the GitHub setting above, and that there is a `fix:` or `feat:` commit since the last tag |
| Publishing fails with an authentication error | Compare the npm trusted publisher with the table above |
| The tag exists but npm does not have the version | Fix the cause and use **Re-run failed jobs** on that run |
| npm has the version but the MCP Registry does not | Use **Re-run failed jobs**. It does not publish to npm again |
| A bad version was published | Release a fix. npm does not allow reusing a version number |

GitHub does not run CI on PRs opened by the workflow's own token. The publish job runs the type check, tests and build before publishing.
