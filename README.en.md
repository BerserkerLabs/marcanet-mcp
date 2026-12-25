<div align="center">

<img src="assets/banner.svg" alt="marcanet-mcp" width="100%">

**Check Mexican trademarks from your AI assistant: conflict risk, status, logos and case files.**

[![npm](https://img.shields.io/npm/v/@berserkerlabs/marcanet-mcp?logo=npm&color=cb3837)](https://www.npmjs.com/package/@berserkerlabs/marcanet-mcp) [![CI](https://github.com/BerserkerLabs/marcanet-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/BerserkerLabs/marcanet-mcp/actions/workflows/ci.yml) [![License: Apache 2.0 + Commons Clause](https://img.shields.io/badge/license-Apache_2.0_%2B_Commons_Clause-blue.svg)](LICENSE) ![Node.js 20+](https://img.shields.io/badge/node-20%2B-339933?logo=nodedotjs&logoColor=white) ![MCP](https://img.shields.io/badge/MCP-server-8b5cf6)

[Español](README.md) · **English**

[Install](#-install) · [Usage](#-usage) · [Tools](#-tools) · [Results](#-reading-the-results) · [Limits](#-limits)

</div>

---

An [MCP](https://modelcontextprotocol.io) server for [Marcanet 2.0](https://marcanet2.impi.gob.mx), the public trademark search of IMPI, Mexico's industrial property office. Ask in plain language; the assistant picks the classes, searches and explains the conflicts.

Built by [Berserker Labs](https://berserkerlabs.dev/en/), a custom software studio in Guadalajara, Mexico.

> [!IMPORTANT]
> Independent project, not affiliated with IMPI. Results are not legal advice, and the website's terms limit its materials to personal, non-commercial use. Read the [disclaimer](DISCLAIMER.md).

## 🚀 Install

You need [Node.js 20+](https://nodejs.org). Run the command for your client:

**Claude Code**

```bash
claude mcp add --scope user marcanet -- npx -y @berserkerlabs/marcanet-mcp
```

**Codex**

```bash
codex mcp add marcanet -- npx -y @berserkerlabs/marcanet-mcp
```

**Gemini CLI**

```bash
gemini mcp add --scope user marcanet npx -- -y @berserkerlabs/marcanet-mcp
```

<details>
<summary><b>Other clients</b> (JSON configuration)</summary>

<br>

Many clients that run local (stdio) MCP servers accept this format:

```json
{
  "mcpServers": {
    "marcanet": {
      "command": "npx",
      "args": ["-y", "@berserkerlabs/marcanet-mcp"]
    }
  }
}
```

Clients that only accept remote servers cannot use it, because it runs on your computer.

</details>

<details>
<summary><b>With pnpm, Bun or Deno</b></summary>

<br>

In the Claude Code and Codex commands, replace `npx -y @berserkerlabs/marcanet-mcp` with the one for your tool:

| Tool | Command | Needs Node.js? |
| --- | --- | --- |
| pnpm | `pnpm dlx @berserkerlabs/marcanet-mcp` | Yes |
| Bun | `bunx @berserkerlabs/marcanet-mcp` | No |

In Gemini CLI, the dashes go after the program: `gemini mcp add --scope user marcanet bunx -- @berserkerlabs/marcanet-mcp`.

Deno 2 does not need Node.js either, but it asks for explicit permissions. For example, in Claude Code:

```bash
claude mcp add --scope user marcanet -- deno run --allow-net=marcanet2.impi.gob.mx --allow-env=HOME,MARCANET_DOWNLOAD_DIR --allow-sys=homedir --allow-read --allow-write npm:@berserkerlabs/marcanet-mcp
```

It only connects to the Marcanet website. It reads the images you want to search for and saves the files you download. Deno may take 24 hours to accept a newly published version.

</details>

Open a new session and try the first question below.

## 💬 Usage

| Ask | What you get |
| --- | --- |
| "What is the risk of registering *Luna Azul* for my restaurant?" | Classes, risk and conflicts |
| "Can I register the name of this project?" | The same, with classes taken from your project |
| "What is the status of registro 46460?" | Derived status, case file and document link |
| "Compare these two marks" | Side by side, with logos |
| "Find logos similar to `~/logo.png`" | Similar logos (**uploads the image to IMPI**) |
| "Export those results to Excel" | A file on your computer |

You do not need to know the Nice class:

```mermaid
flowchart LR
    A["Your question<br/>and project"] --> B["The assistant works out<br/>what you sell"]
    B --> C["suggest_nice_classes"]
    C --> D["check_trademark_<br/>availability"]
    D --> E["Risk, conflicts,<br/>documents, next steps"]
```

The server cannot see your project; the assistant can. It should tell you which classes it assumed.

## 🧰 Tools

| Check | |
| --- | --- |
| `check_trademark_availability` | Conflict risk for a name, per Nice class |
| `get_trademark_status` | Status and case file by `expediente` or `registro` |
| `compare_trademarks` | Two to five records side by side, with logos |

<details>
<summary><b>Search</b>: simple, phonetic, figurative and specialized</summary>

<br>

| Tool | Purpose |
| --- | --- |
| `search_simple` | Text in chosen fields (name, owner, goods...), with synonyms and similar person names |
| `search_phonetic` | Names that sound similar |
| `search_figurative` | Logos similar to a local image. **Uploads the image to IMPI** |
| `search_specialized` | Nested AND/OR conditions, optionally with one phonetic and one image condition |
| `list_search_fields` | Fields, comparisons and dropdown values |

</details>

<details>
<summary><b>Nice classes</b>: suggestions, descriptions and related classes</summary>

<br>

| Tool | Purpose |
| --- | --- |
| `suggest_nice_classes` | Rank classes for a product from short Spanish terms |
| `search_nice_indications` | Page through the goods and services IMPI accepts |
| `get_nice_class`, `get_related_classes` | Class description and related classes |
| `get_nice_modifications` | Changes between yearly Nice versions |

</details>

<details>
<summary><b>Files and other data</b>: Excel, PDF, logos, sounds and statistics</summary>

<br>

| Tool | Purpose |
| --- | --- |
| `export_search_results` | Excel or PDF of any search, up to 1000 results |
| `export_trademark_file` | PDF summary of one case file |
| `get_trademark_logo` | Logo as an image |
| `download_mark_file` | Sound or other file attached to a mark |
| `get_statistics` | Totals, years, filing channels, states and countries |
| `search_geographical_indications` | Appellations of origin and geographical indications |
| `get_usage_guide` | Explains the server to the assistant |

Files go to the `outputDir` argument, else `MARCANET_DOWNLOAD_DIR`, else `~/Downloads/marcanet`. Existing files are never overwritten.

</details>

The prompt `full_trademark_check` (name, optional product) runs a complete check.

## 📊 Reading the results

| Risk | Meaning |
| --- | --- |
| 🔴 `HIGH` | A live mark in the requested classes is identical or very similar |
| 🟡 `MEDIUM` | Weaker matches, matches only in related classes, or an incomplete search |
| 🟢 `LOW` | No obvious obstacle was found. **It does not mean the name is available** |

A mark whose status could not be checked counts as live. Without classes, all 45 are searched and you get the risk per class, with no overall verdict.

<details>
<summary><b>Status values</b>, and why they differ from IMPI's label</summary>

<br>

IMPI's own label is misleading: many registered, unexpired marks appear as "En trámite", and many expired ones as "Concedido". The server derives the status from the registration number, expiry date and label.

| Status | Meaning |
| --- | --- |
| `REGISTERED_ACTIVE` | Registered and not expired |
| `REGISTERED_GRACE_PERIOD` | Expired up to six months ago; can still be renewed (LFPPI art. 237) |
| `EXPIRED` | Expired beyond the grace period |
| `APPLICATION_PENDING` | Application without a registration yet |
| `CLOSED_WITHOUT_REGISTRATION` | Application closed without registration |
| `UNKNOWN` | Missing or contradictory data |

`rawStatus` keeps IMPI's label, and `needsManualCheck` marks records to confirm in the documents.

</details>

**Case documents.** Marks come with a `documentViewerUrl` that opens IMPI's viewer, where you can download the application, official letters, title and declarations of use. The viewer is protected against automated access, so you open the link yourself.

## 🚧 Limits

- It cannot read declarations of use (LFPPI art. 233), cancellations or nullity proceedings. Look for them in the case documents.
- The availability check compares names only: not logos, famous marks in other classes, or descriptiveness.
- Common names have more candidates than it checks one by one. The report says how many were not checked.
- Logo searches return weak matches; look at `figurativeScore`.
- IMPI appears to cap phonetic searches at 1000 matches. Reports say when that limit was reached.
- The API is unofficial and may change. A failure is reported as an error, never as "no results".

## 🛠 Development

To change the code or run it without npm, clone the repository:

```bash
git clone https://github.com/BerserkerLabs/marcanet-mcp.git
cd marcanet-mcp
npm install
npm run build
claude mcp add --scope user marcanet -- node "$(pwd)/dist/index.js"
```

Checks:

```bash
npm run typecheck
npm test
npm run build
npm run smoke
```

`npm test` works offline. `npm run smoke` queries IMPI, so run it sparingly. At most three requests run at once, and answers are cached for five minutes.

See also the [changelog](CHANGELOG.md) and the [internal documentation](docs/README.md).

## 📄 License

The code is source-available under [Apache 2.0 with the Commons Clause](LICENSE).

| You can | You cannot |
| --- | --- |
| Use it for free, also inside a company | Sell it as is or with minor changes |
| Modify it and share it for free, keeping the credits and [NOTICE](NOTICE) | Charge for hosting it or for support related to it |
| Build and sell products that add substantial value of their own | Assume this license covers IMPI's data |

This is a summary; the [LICENSE](LICENSE) text prevails.

> [!WARNING]
> **IMPI's data is not covered.** The website's terms limit its materials to personal, non-commercial use. You must comply with IMPI's requirements and are solely responsible for any infringement. Read [NOTICE](NOTICE) and the [disclaimer](DISCLAIMER.md).
