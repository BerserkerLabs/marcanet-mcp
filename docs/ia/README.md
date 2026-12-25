# Decisions

Why the project works the way it does. Read the related decision before changing a rule.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-derive-trademark-status.md) | Derive the trademark status | Accepted |
| [0002](0002-link-to-vidoc.md) | Link to case documents instead of reading them | Accepted |
| [0003](0003-assistant-infers-classes.md) | Let the assistant infer the Nice classes | Accepted |
| [0004](0004-license.md) | Apache 2.0 with the Commons Clause | Accepted |
| [0005](0005-automated-releases.md) | Automate releases without an npm token | Accepted |
| [0006](0006-mcp-registry.md) | List the server in the official MCP Registry | Accepted |
| [0007](0007-npm-scope.md) | Publish under the `@berserkerlabs` npm scope | Accepted |

To change a decision, add a new record and mark the old one as `Superseded by NNNN`.

## Template

Name the file `NNNN-short-title.md`.

```markdown
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context

The problem and the facts that matter.

## Decision

What we do.

## Consequences

What improves, what it costs and what to watch.
```
