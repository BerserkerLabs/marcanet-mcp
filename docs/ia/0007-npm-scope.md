# 0007. Publish under the `@berserkerlabs` npm scope

- Status: Accepted
- Date: 2026-12-25

## Context

Versions 0.1.0 and 0.2.0 were published as `@berserkerlabshq/marcanet-mcp`, because the `berserkerlabs` organization seemed to be taken. It belongs to us. npm cannot move a package to another scope.

## Decision

- The package is `@berserkerlabs/marcanet-mcp`, like the GitHub organization.
- The old package is deprecated with a message that points to the new one. It is not removed, so existing installs keep working.
- The MCP Registry name does not change. Its entry points to the new package from the next release.

## Consequences

- People who use the old package have to update their configuration to get new versions.
- The `berserkerlabshq` organization is kept, so nobody else can take that name.
- The first version of the new package is published by hand, and its trusted publisher is configured after that.
