import { measureToolsList, reductionPercent, ToolCatalog } from './catalog.js';
import { VERSION } from './version.js';

function pad(value, width, align = 'left') {
  const text = String(value);
  if (text.length >= width) return text;
  const space = ' '.repeat(width - text.length);
  return align === 'right' ? space + text : text + space;
}

function formatInt(n) {
  return n.toLocaleString('en-US');
}

function formatPct(n) {
  return `${n.toFixed(2)}%`;
}

export function renderBenchmarkTable({
  commandLine,
  upstreamToolCount,
  keep,
  before,
  after,
}) {
  const savedBytes = reductionPercent(before.bytes, after.bytes);
  const savedTokens = reductionPercent(before.tokens, after.tokens);

  const rows = [
    ['Metric', 'BEFORE', 'AFTER', 'SAVED'],
    [
      'tools/list JSON bytes',
      formatInt(before.bytes),
      formatInt(after.bytes),
      formatPct(savedBytes),
    ],
    [
      'Estimated tokens (chars / 4)',
      formatInt(before.tokens),
      formatInt(after.tokens),
      formatPct(savedTokens),
    ],
  ];

  const widths = [0, 1, 2, 3].map((i) => Math.max(...rows.map((row) => String(row[i]).length)));
  widths[1] = Math.max(widths[1], 8);
  widths[2] = Math.max(widths[2], 8);
  widths[3] = Math.max(widths[3], 7);

  const line = (left, mid, right, fill = '─') =>
    left + widths.map((w) => fill.repeat(w + 2)).join(mid) + right;

  const renderRow = (row, header = false) =>
    '│' +
    row
      .map((cell, i) => ` ${pad(cell, widths[i], i === 0 || header ? 'left' : 'right')} `)
      .join('│') +
    '│';

  const keepLabel = keep.length ? keep.join(', ') : '(none)';

  return [
    `mcp-slim v${VERSION}  ·  tools/list token tax`,
    '',
    `Upstream command : ${commandLine}`,
    `Upstream tools   : ${upstreamToolCount}`,
    `Kept tools       : ${keepLabel}`,
    `Exposed tools    : search_tools, call_tool${keep.length ? `, ${keep.join(', ')}` : ''}`,
    '',
    line('┌', '┬', '┐'),
    renderRow(rows[0], true),
    line('├', '┼', '┤'),
    renderRow(rows[1]),
    renderRow(rows[2]),
    line('└', '┴', '┘'),
    '',
    'Note: token counts are estimated as character length / 4, not a model-specific tokenizer.',
    'BEFORE is the upstream tools/list catalog. AFTER is the slim catalog mcp-slim exposes to the host.',
    `reduction_bytes_pct=${savedBytes.toFixed(2)}`,
    `reduction_tokens_pct=${savedTokens.toFixed(2)}`,
    '',
  ].join('\n');
}

export async function runBenchmark({
  client,
  keep,
  maxResults,
  tailResults,
  scoreRatio,
  commandLine,
}) {
  const upstreamTools = await client.listAllTools();
  const before = measureToolsList({ tools: upstreamTools });
  const catalog = new ToolCatalog({
    tools: upstreamTools,
    keep,
    maxResults,
    tailResults,
    scoreRatio,
    serverName: client.serverInfo?.name,
  });
  const after = measureToolsList(catalog.toolsListResult());
  const table = renderBenchmarkTable({
    commandLine,
    upstreamToolCount: upstreamTools.length,
    keep: catalog.keepNames,
    before,
    after,
  });
  return { upstreamTools, before, after, catalog, table };
}
