# Architecture

```mermaid
flowchart LR
    A["AI client"] -->|stdio| B["server.ts<br/>tools and schemas"]
    B --> C["service, search,<br/>catalog, files"]
    C --> D["domain/<br/>rules"]
    C --> E["impi/<br/>client"]
    E -->|HTTPS| F["Marcanet 2.0"]
```

| Layer | Files | Notes |
| --- | --- | --- |
| Entry | `index.ts` | Starts the server over stdio |
| Tools | `server.ts`, `guidance.ts` | Input and output schemas, text for the model |
| Use cases | `service.ts`, `search.ts`, `catalog.ts`, `files.ts`, `trademark.ts` | Combine searches, load details, save files |
| Rules | `domain/` | No network access |
| IMPI | `impi/` | Session, limits, parsing and error mapping |

Use cases depend on the `ImpiApi` interface, so tests replace the network with a fake.

## How an availability check works

1. Resolve the requested classes and, if asked, the related ones.
2. Run a name search and a phonetic search, and merge the results by case file.
3. Rank by similarity and load the status of up to 40 candidates that lack one.
4. Derive each status and assess the risk per class.
5. Return up to 25 conflicts, with warnings about anything left unchecked.

A candidate without a verified status counts as live. This can overstate the risk, but never hides a conflict.

## Tests

| Kind | Command | Network |
| --- | --- | --- |
| Unit and tool tests | `npm test` | No |
| Live check of every tool | `npm run smoke` | IMPI |
