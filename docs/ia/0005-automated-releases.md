# 0005. Automate releases without an npm token

- Status: Accepted
- Date: 2026-12-23

## Context

A release touches the version in several files, the changelog, a git tag, a GitHub release and npm. By hand, it is easy to miss a step. A long-lived npm token in GitHub would be a risk if it leaked.

## Decision

- release-please reads the Conventional Commits on `main` and keeps a release PR open with the next version and changelog.
- Merging that PR creates the `vX.Y.Z` tag and the GitHub release, and publishes to npm.
- Publishing uses npm trusted publishing (OIDC). No npm token is stored.
- Actions in the release workflow are pinned to a commit.

## Consequences

- A person decides when to release, by merging the PR.
- Commit messages matter: they set the version and appear in the changelog.
- It depends on two settings outside the repository, described in [releasing](../internal/releasing.md#one-time-setup).
