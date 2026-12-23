# 0006. List the server in the official MCP Registry

- Status: Accepted
- Date: 2026-12-23

## Context

People and MCP clients look for servers in the [official MCP Registry](https://registry.modelcontextprotocol.io). It stores only metadata: the package stays on npm. The registry is in preview, so it may change or lose its data.

## Decision

- The server is named `io.github.BerserkerLabs/marcanet-mcp`. That namespace belongs to the GitHub organization.
- `server.json` describes the server, and `mcpName` in `package.json` proves that the npm package is ours.
- The release workflow publishes `server.json` after npm, in its own job. It signs in through GitHub (OIDC), so no token is stored.
- `mcp-publisher` is pinned to a version, and its signature is verified before it runs.

## Consequences

- Every release updates the registry entry.
- A registry failure does not affect the npm release, and its job can be run again alone.
- The name must match in both files. A test checks it, along with the versions.
- `mcp-publisher` has to be updated by hand.
