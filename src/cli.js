import { ToolCatalog } from './catalog.js';
import { runBenchmark } from './benchmark.js';
import { UpstreamClient } from './mcp-client.js';
import { SlimProxy } from './proxy.js';
import { NAME, VERSION } from './version.js';

const HELP = `${NAME} v${VERSION}

Zero-dependency stdio MCP proxy that hides bloated tools/list catalogs.

Usage:
  mcp-slim [options] -- <upstream-mcp-command> [args...]
  mcp-slim --benchmark [options] -- <upstream-mcp-command> [args...]

Options:
  --keep <names>        Comma-separated upstream tools to expose directly
  --max-results <n>     Max full search_tools hits (default: 5)
  --tail-results <n>    Max names-only also_matching hits (default: 12)
  --score-ratio <n>     Keep full hits scoring at least n * top score (default: 0.4)
  --benchmark           Measure tools/list bytes and estimated tokens
  -h, --help            Show this help
  -v, --version         Show version

Examples:
  npx -y github:Mrgon134/mcp-slim -- npx -y @mendable/firecrawl-mcp
  mcp-slim --keep scrape,crawl -- node ./my-server.js
  mcp-slim --benchmark -- node benchmarks/mock-bloated-server.js

Flags after -- are passed unchanged to the upstream command.
`;

export function parseArgs(argv) {
  const options = {
    keep: [],
    maxResults: 5,
    tailResults: 12,
    scoreRatio: 0.4,
    benchmark: false,
    help: false,
    version: false,
    command: null,
    args: [],
  };

  const args = [...argv];
  // npx and some hosts forward the first `--` instead of consuming it.
  // `-- --keep ...` and `-- --version` should still be treated as mcp-slim flags.
  if (args[0] === '--' && typeof args[1] === 'string' && args[1].startsWith('-')) {
    args.shift();
  }
  const dash = args.indexOf('--');
  let upstream = [];
  let flags = args;

  if (dash !== -1) {
    flags = args.slice(0, dash);
    upstream = args.slice(dash + 1);
  }

  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i];
    if (flag === '--help' || flag === '-h') {
      options.help = true;
      continue;
    }
    if (flag === '--version' || flag === '-v') {
      options.version = true;
      continue;
    }
    if (flag === '--benchmark') {
      options.benchmark = true;
      continue;
    }
    if (flag === '--keep' || flag.startsWith('--keep=')) {
      const value = flag.startsWith('--keep=') ? flag.slice('--keep='.length) : flags[++i];
      if (!value) throw new Error('--keep requires a comma-separated list of tool names');
      options.keep = value.split(',').map((item) => item.trim()).filter(Boolean);
      continue;
    }
    if (flag === '--max-results' || flag.startsWith('--max-results=')) {
      const value = flag.startsWith('--max-results=')
        ? flag.slice('--max-results='.length)
        : flags[++i];
      const parsed = Number.parseInt(value, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error('--max-results must be a positive integer');
      }
      options.maxResults = parsed;
      continue;
    }
    if (flag === '--tail-results' || flag.startsWith('--tail-results=')) {
      const value = flag.startsWith('--tail-results=')
        ? flag.slice('--tail-results='.length)
        : flags[++i];
      const parsed = Number.parseInt(value, 10);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error('--tail-results must be an integer >= 0');
      }
      options.tailResults = parsed;
      continue;
    }
    if (flag === '--score-ratio' || flag.startsWith('--score-ratio=')) {
      const value = flag.startsWith('--score-ratio=')
        ? flag.slice('--score-ratio='.length)
        : flags[++i];
      const parsed = Number.parseFloat(value);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        throw new Error('--score-ratio must be a number between 0 and 1');
      }
      options.scoreRatio = parsed;
      continue;
    }
    if (flag.startsWith('-')) {
      throw new Error(`Unknown option: ${flag}`);
    }
    if (dash === -1) {
      upstream = flags.slice(i);
      break;
    }
    throw new Error(`Unexpected argument: ${flag}`);
  }

  if (upstream.length > 0) {
    options.command = upstream[0];
    options.args = upstream.slice(1);
  }

  return options;
}

export async function main(argv) {
  const options = parseArgs(argv);

  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (!options.command) {
    process.stderr.write(HELP);
    throw new Error('Missing upstream MCP command. Use: mcp-slim -- <command> [args...]');
  }

  const client = new UpstreamClient({
    command: options.command,
    args: options.args,
  });

  try {
    await client.start();
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }

  if (options.benchmark) {
    try {
      const commandLine = [options.command, ...options.args].join(' ');
      const report = await runBenchmark({
        client,
        keep: options.keep,
        maxResults: options.maxResults,
        tailResults: options.tailResults,
        scoreRatio: options.scoreRatio,
        commandLine,
      });
      process.stdout.write(report.table);
    } finally {
      await client.close();
    }
    return;
  }

  let tools;
  try {
    tools = await client.listAllTools();
  } catch (error) {
    await client.close().catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to list upstream tools: ${message}`);
  }

  const catalog = new ToolCatalog({
    tools,
    keep: options.keep,
    maxResults: options.maxResults,
    tailResults: options.tailResults,
    scoreRatio: options.scoreRatio,
    serverName: client.serverInfo?.name,
  });

  const proxy = new SlimProxy({ client, catalog });
  proxy.start();
}
