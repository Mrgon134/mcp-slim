# mcp-slim

**Stop paying the MCP schema tax on every turn.**

`mcp-slim` is a zero-dependency, MIT-licensed stdio MCP proxy. It sits in front of any MCP server, caches the full `tools/list` catalog, and exposes two tiny meta-tools to the host LLM: `search_tools` and `call_tool`.

The model no longer has to swallow dozens of dense JSON schemas before it can do useful work.

```bash
npx -y github:Mrgon134/mcp-slim -- <upstream-mcp-command> [args...]
```

Built by [@MrGon134](https://github.com/Mrgon134).

---

## The pre-call schema token tax

Every MCP host injects the upstream `tools/list` payload into the model context **before the first tool call**. Firecrawl, Notion, Playwright, and similar servers ship long descriptions plus nested JSON Schema for every tool. That catalog is often tens of thousands of characters, and the host pays for it again on later turns.

`mcp-slim` keeps the upstream server unchanged. The host sees:

1. `search_tools` — BM25 / keyword search over tool name, description, and parameter names. Strong matches return a one-line description and the **exact** JSON input schema. Weaker matches are listed by name only in `also_matching`. Pass `exclude` to skip tools already seen. The `search_tools` description automatically includes a compact 1-line summary of the hidden tool count and top capability topics so models know when to search instead of guessing or writing ad-hoc scripts.
2. `call_tool` — forwards `{ name, arguments }` to upstream `tools/call`. Successful upstream results are returned untouched. If the cached tool exists and the upstream call fails (`isError: true` or a JSON-RPC error such as `-32602`), the error is returned with that tool's exact `inputSchema` so the model can fix its arguments without another `search_tools` round-trip. Unknown names are rejected locally with close suggestions and a hint to call `search_tools`.

Optional `--keep toolA,toolB` pins high-frequency tools next to the two meta-tools.

---

## Measured reduction

Numbers below are from this repo:

```bash
npm run benchmark
```

That command starts `benchmarks/mock-bloated-server.js`, a 35-tool mock catalog modeled on Firecrawl, Notion, Playwright, Slack, GitHub, Jira, Salesforce, Drive, and Calendar MCP schemas, then prints the live `tools/list` comparison.

```
mcp-slim v0.3.0  ·  tools/list token tax

Upstream command : node benchmarks/mock-bloated-server.js
Upstream tools   : 35
Kept tools       : (none)
Exposed tools    : search_tools, call_tool

┌──────────────────────────────┬──────────┬──────────┬─────────┐
│ Metric                       │ BEFORE   │ AFTER    │ SAVED   │
├──────────────────────────────┼──────────┼──────────┼─────────┤
│ tools/list JSON bytes        │   38,600 │    1,746 │  95.48% │
│ Estimated tokens (chars / 4) │    9,650 │      437 │  95.47% │
└──────────────────────────────┴──────────┴──────────┴─────────┘
```

Token counts are estimated as **character length / 4**. That is a stable, tokenizer-agnostic proxy for prompt size, not a claim about any specific model tokenizer.

`npm run benchmark` and `npm run eval` measure upfront `tools/list` payload reduction and search retrieval recall, not end-to-end LLM cost per task with prompt caching.

Reproduce the same measurement against any stdio server:

```bash
npx -y github:Mrgon134/mcp-slim --benchmark -- npx -y @mendable/firecrawl-mcp
```

---

## Quickstart

Requires Node.js 18+. No install-time dependencies.

```bash
git clone https://github.com/Mrgon134/mcp-slim.git
cd mcp-slim
npm test
npm run eval
npm run benchmark
```

Drop-in proxy:

```bash
npx -y github:Mrgon134/mcp-slim -- npx -y @mendable/firecrawl-mcp
```

Keep a couple of hot tools visible without a search round-trip:

```bash
npx -y github:Mrgon134/mcp-slim --keep firecrawl_scrape,firecrawl_search -- npx -y @mendable/firecrawl-mcp
```

Limit full `search_tools` hits (default 5) and the names-only tail (default 12):

```bash
npx -y github:Mrgon134/mcp-slim --max-results 8 --tail-results 12 -- node ./my-mcp-server.js
```

`search_tools` accepts an optional `exclude` array so the model can skip tools it already inspected:

```json
{ "query": "create github issue", "exclude": ["github_create_issue"] }
```

A typical response keeps schemas on the strongest hits and names only on the long tail:

```json
{
  "query": "create",
  "resultCount": 5,
  "results": [{ "name": "salesforce_create_account", "description": "...", "inputSchema": { "type": "object" }, "score": 12.3 }],
  "also_matching": ["stripe_create_payment_intent", "github_create_branch"]
}
```

Re-query an exact tail name to load that tool's schema, then invoke it with `call_tool`.

The unscoped npm name `mcp-slim` belongs to a different package. Always run this repository with `npx -y github:Mrgon134/mcp-slim`. The published package name for a later npm release is `@mrgon134/mcp-slim`.

---

## Host configs

Replace the upstream command with the MCP server you already run. `mcp-slim` only needs to wrap the stdio process.

### Claude Code (`.mcp.json`)

```json
{
  "mcpServers": {
    "firecrawl": {
      "command": "npx",
      "args": ["-y", "github:Mrgon134/mcp-slim", "--", "npx", "-y", "@mendable/firecrawl-mcp"]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["-y", "github:Mrgon134/mcp-slim", "--keep", "browser_navigate,browser_snapshot,browser_click", "--", "npx", "-y", "@playwright/mcp@latest"]
    }
  }
}
```

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.notion]
command = "npx"
args = ["-y", "github:Mrgon134/mcp-slim", "--", "npx", "-y", "@notionhq/notion-mcp-server"]
```

Local checkout, no npx publish required:

```json
{
  "mcpServers": {
    "docs": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-slim/bin/mcp-slim.js", "--", "node", "/absolute/path/to/your-mcp-server.js"]
    }
  }
}
```

---

## How it works

```
 Host LLM / Claude Code / Cursor / Codex
        │
        │  tools/list  →  search_tools, call_tool  (+ optional --keep)
        │  search_tools("scrape docs to markdown")
        │  also_matching names → search_tools("firecrawl_scrape") for the schema
        │  call_tool({ name: "firecrawl_scrape", arguments: { url } })
        ▼
 ┌──────────────────────────────────────────────┐
 │ mcp-slim                                     │
 │  • stdio JSON-RPC 2.0, newline-delimited     │
 │  • caches upstream tools/list                │
 │  • BM25 search over name/description/params  │
 │  • forwards successful tools/call unchanged  │
 │  • attaches cached inputSchema on call errors│
 │  • forwards resources, prompts, logging      │
 │  • stdout is reserved for JSON-RPC only      │
 └──────────────────────────────────────────────┘
        │
        │  initialize → tools/list → tools/call
        ▼
 Upstream MCP server (Firecrawl, Notion, Playwright, …)
```

```mermaid
sequenceDiagram
    participant Host
    participant Slim as mcp-slim
    participant Up as Upstream MCP

    Slim->>Up: initialize / tools/list
    Up-->>Slim: full catalog (cached)
    Host->>Slim: initialize
    Slim-->>Host: search_tools + call_tool
    Host->>Slim: tools/list
    Slim-->>Host: tiny meta-tool schemas
    Host->>Slim: search_tools("click submit")
    Slim-->>Host: ranked tools + exact schemas + also_matching names
    Host->>Slim: call_tool(browser_click, {...})
    Slim->>Up: tools/call
    Up-->>Slim: result
    Slim-->>Host: success untouched; errors include cached inputSchema
```

Startup sequence:

1. Spawn the upstream command with clean stdio pipes.
2. Complete the MCP handshake and page through `tools/list`.
3. Serve the host on stdin/stdout. Logs go to stderr only.
4. Answer `search_tools` from the in-memory BM25 index.
5. Forward `call_tool` (and any `--keep` tools) to upstream `tools/call`. Successful results stay untouched. Failed `call_tool` invocations attach the cached `inputSchema`; unknown names return suggestions instead of a blind upstream call.

---

## CLI

```
mcp-slim [options] -- <upstream-mcp-command> [args...]

  --keep <names>        Comma-separated upstream tools to expose directly
  --max-results <n>     Max full search_tools hits (default: 5)
  --tail-results <n>    Max names-only also_matching hits (default: 12)
  --score-ratio <n>     Keep full hits scoring at least n * top score (default: 0.4)
  --benchmark           Measure tools/list bytes and estimated tokens
  -h, --help            Show help
  -v, --version         Show version
```

`--benchmark` does not proxy. It connects, measures, prints the table, and exits.

---

## Search evaluation

```bash
npm run eval
```

This offline suite ranks 20 model-style queries against a 47-tool catalog spanning GitHub, GitLab, Slack, Discord, Postgres, MySQL, Filesystem, Stripe, and Salesforce, including close distractors. It makes no network or LLM calls.

Current deterministic results:

```
Top-1 recall      : 20/20 (100.0%)
Top-3 recall      : 20/20 (100.0%)
Avg search tokens : 450.8
Full dump tokens  : 5043
Token savings     : 91.1% vs full schema dump
Exclude cases     : pass
Names-only tail   : pass
```

`npm test` asserts the same recall, exclude, tail, and token-savings thresholds so ranking regressions fail CI.

---

## Tests

```bash
npm test
```

The suite uses `node --test` and covers:

- stdio JSON-RPC handshake (`initialize`, `tools/list`, `tools/call`)
- `search_tools` ranking, schema return, `exclude`, and the names-only `also_matching` tail
- automatic `search_tools` capability summary for hidden upstream tools
- deterministic search eval recall and token savings
- `call_tool` forwarding, schema-on-error attachment, and unknown-name handling
- `--keep` passthrough
- `--benchmark` output and >90% reduction
- zero stdout pollution (every stdout line is compact JSON-RPC)
- `resources/*`, `prompts/*`, `completion/complete`, and `logging/setLevel` passthrough
- `notifications/tools/list_changed` catalog refresh
- camelCase, snake_case, and kebab-case search
- flags after `--` passed through to the upstream command
- upstream `tools/list` pagination
- chunked UTF-8 JSON-RPC framing
- clean shutdown with no orphaned upstream process

---

## Design constraints

- **Zero dependencies.** Node.js standard library only.
- **ESM CLI.** `bin/mcp-slim.js` is the installed `mcp-slim` entrypoint.
- **Framing-safe stdio.** Proxy mode never writes banners, tables, or logs to stdout.
- **Drop-in.** Upstream servers keep their own process, env, and tool implementations.

---

## License

MIT © 2026 [MrGon134](https://github.com/Mrgon134)
