#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { ToolCatalog, measureToolsList } from '../src/catalog.js';
import {
  EVAL_EXCLUDE_CASES,
  EVAL_QUERIES,
  EVAL_TAIL_QUERIES,
  EVAL_TOOLS,
} from './catalog.js';

const TOP1_MIN = 0.9;
const TOP3_MIN = 0.95;
const TOKEN_SAVINGS_MIN = 0.75;

function rankedNames(payload) {
  return [...payload.results.map((item) => item.name), ...payload.also_matching];
}

function estimateTokens(value) {
  return Math.ceil(JSON.stringify(value).length / 4);
}

function schemaDumpForNames(tools, names) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return names.map((name) => byName.get(name)).filter(Boolean);
}

export function runSearchEval({
  tools = EVAL_TOOLS,
  queries = EVAL_QUERIES,
  excludeCases = EVAL_EXCLUDE_CASES,
  tailQueries = EVAL_TAIL_QUERIES,
} = {}) {
  const catalog = new ToolCatalog({ tools });
  const fullDump = measureToolsList({ tools });

  const queryRows = queries.map((item) => {
    const payload = catalog.search(item.query);
    const ranked = rankedNames(payload);
    return {
      query: item.query,
      expected: item.expected,
      top1: payload.results[0]?.name === item.expected,
      top3: ranked.slice(0, 3).includes(item.expected),
      ranked,
      fullCount: payload.results.length,
      tailCount: payload.also_matching.length,
      searchTokens: estimateTokens({
        query: item.query,
        resultCount: payload.results.length,
        results: payload.results,
        also_matching: payload.also_matching,
      }),
    };
  });

  const top1Hits = queryRows.filter((row) => row.top1).length;
  const top3Hits = queryRows.filter((row) => row.top3).length;
  const top1Recall = top1Hits / queryRows.length;
  const top3Recall = top3Hits / queryRows.length;
  const avgSearchTokens =
    queryRows.reduce((sum, row) => sum + row.searchTokens, 0) / queryRows.length;
  const tokenSavings = 1 - avgSearchTokens / fullDump.tokens;

  const excludeRows = excludeCases.map((item) => {
    const payload = catalog.search(item.query, undefined, item.exclude);
    const names = rankedNames(payload);
    const banned = item.banned.toLowerCase();
    return {
      query: item.query,
      exclude: item.exclude,
      banned: item.banned,
      bannedPresent: names.some((name) => name.toLowerCase() === banned),
      remaining: names.length,
      top: payload.results[0]?.name ?? null,
    };
  });

  const tailRows = tailQueries.map((query) => {
    const payload = catalog.search(query);
    const tailSchemaTokens = estimateTokens(schemaDumpForNames(tools, payload.also_matching));
    const tailNameTokens = estimateTokens(payload.also_matching);
    return {
      query,
      full: payload.results.map((item) => item.name),
      also_matching: payload.also_matching,
      namesOnly: payload.also_matching.every((name) => typeof name === 'string'),
      compact: payload.also_matching.length === 0 || tailNameTokens < tailSchemaTokens,
      tailNameTokens,
      tailSchemaTokens,
    };
  });

  const excludeOk = excludeRows.every((row) => row.bannedPresent === false && row.remaining > 0);
  const tailPresent = tailRows.some((row) => row.also_matching.length > 0);
  const tailCompact = tailRows.every((row) => row.namesOnly && row.compact);
  const catalogSizeOk = tools.length >= 40 && tools.length <= 60;

  const passed =
    catalogSizeOk &&
    top1Recall >= TOP1_MIN &&
    top3Recall >= TOP3_MIN &&
    excludeOk &&
    tailPresent &&
    tailCompact &&
    tokenSavings >= TOKEN_SAVINGS_MIN;

  return {
    toolCount: tools.length,
    queryCount: queryRows.length,
    top1Hits,
    top3Hits,
    top1Recall,
    top3Recall,
    avgSearchTokens: Number(avgSearchTokens.toFixed(1)),
    fullDumpTokens: fullDump.tokens,
    tokenSavings,
    excludeOk,
    tailPresent,
    tailCompact,
    catalogSizeOk,
    passed,
    thresholds: {
      top1Min: TOP1_MIN,
      top3Min: TOP3_MIN,
      tokenSavingsMin: TOKEN_SAVINGS_MIN,
    },
    queryRows,
    excludeRows,
    tailRows,
  };
}

export function formatEvalReport(report) {
  const pct = (value) => `${(value * 100).toFixed(1)}%`;
  const lines = [
    'mcp-slim deterministic search eval',
    '',
    `Catalog tools     : ${report.toolCount}`,
    `Queries           : ${report.queryCount}`,
    `Top-1 recall      : ${report.top1Hits}/${report.queryCount} (${pct(report.top1Recall)})`,
    `Top-3 recall      : ${report.top3Hits}/${report.queryCount} (${pct(report.top3Recall)})`,
    `Avg search tokens : ${report.avgSearchTokens}`,
    `Full dump tokens  : ${report.fullDumpTokens}`,
    `Token savings     : ${pct(report.tokenSavings)} vs full schema dump`,
    `Exclude cases     : ${report.excludeOk ? 'pass' : 'fail'}`,
    `Names-only tail   : ${report.tailPresent && report.tailCompact ? 'pass' : 'fail'}`,
    '',
    'Per-query ranking:',
  ];

  for (const row of report.queryRows) {
    const mark = row.top1 ? 'ok' : row.top3 ? 'top3' : 'miss';
    lines.push(
      `  [${mark}] ${row.expected}  <=  "${row.query}"  (${row.ranked.slice(0, 3).join(', ')})`,
    );
  }

  lines.push('', 'Exclude:');
  for (const row of report.excludeRows) {
    lines.push(
      `  ${row.bannedPresent ? 'fail' : 'ok'}  exclude ${row.exclude.join(',')}  remaining=${row.remaining}  top=${row.top}`,
    );
  }

  lines.push('', 'Names-only tail:');
  for (const row of report.tailRows) {
    lines.push(
      `  "${row.query}"  full=${row.full.length}  tail=${row.also_matching.length}  names=${row.also_matching.join(', ') || '(none)'}`,
    );
  }

  lines.push('', report.passed ? 'EVAL PASSED' : 'EVAL FAILED');
  return `${lines.join('\n')}\n`;
}

const isDirectRun =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const report = runSearchEval();
  process.stdout.write(formatEvalReport(report));
  if (!report.passed) process.exit(1);
}
