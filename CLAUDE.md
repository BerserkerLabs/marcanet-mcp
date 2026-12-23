# marcanet-mcp

MCP server (TypeScript, ESM, stdio) for Marcanet 2.0, IMPI's public trademark search in Mexico. Published on npm as `@berserkerlabshq/marcanet-mcp`.

## Commands

```bash
npm run typecheck
npm test          # offline, uses fixtures
npm run build     # writes dist/
npm run smoke     # queries the real IMPI service; use sparingly
```

Before finishing a change, run the first three. Run `smoke` after touching `src/impi/`.

## Where things are

| Path | Responsibility |
| --- | --- |
| `src/server.ts` | Tool definitions, schemas and text output |
| `src/service.ts`, `search.ts`, `catalog.ts`, `files.ts` | Use cases behind the tools |
| `src/domain/` | Rules: status, risk, limitations, next steps |
| `src/impi/` | HTTP client, request bodies and response parsing |
| `src/guidance.ts` | What the server tells the model about itself |
| `docs/ia/` | Product decisions and ADRs. Read them before changing a rule |
| `docs/internal/` | Architecture, IMPI API notes, release process |

## Rules that must hold

- **An error is never "no results".** Report failed or partial searches as such.
- **Never say a name is available.** `LOW` only means that no obvious obstacle was found.
- **An unverified mark counts as live.**
- **Do not trust IMPI's status label.** Use `deriveStatus` ([ADR 0001](docs/ia/0001-derive-trademark-status.md)).
- **Do not bypass captchas or blocks**, automate ViDoc, or raise the request limit ([ADR 0002](docs/ia/0002-link-to-vidoc.md)).
- **Drop contact data** (email, phone, address, RFC) from tool results.
- **Keep fixtures clean:** no personal data of real people.
- stdout belongs to the MCP protocol. Write logs to stderr.

## Conventions

- Code, comments, tool texts and commits are in English. `README.md` is in Spanish and `README.en.md` in English: update both together.
- Write the failing test first for bug fixes and new rules.
- Use Conventional Commits, without AI attribution. They decide the next version and the changelog.
- Never push to `main`. Open a PR and squash merge it once CI passes. The PR title becomes the commit on `main`, so write it as a Conventional Commit.
- Do not edit version numbers, tags or released changelog entries by hand ([releasing](docs/internal/releasing.md)).
- Record a product or architecture decision as a new file in `docs/ia/`, from its [template](docs/ia/README.md#template).
