#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'bin', 'mcp-slim.js');
const server = path.join(root, 'benchmarks', 'mock-bloated-server.js');

const run = spawnSync(
  process.execPath,
  [cli, '--benchmark', '--', process.execPath, server],
  { encoding: 'utf8', cwd: root },
);

if (run.stdout) process.stdout.write(run.stdout);
if (run.stderr) process.stderr.write(run.stderr);

if (run.status !== 0) {
  process.exit(run.status ?? 1);
}

const bytesMatch = run.stdout.match(/reduction_bytes_pct=([0-9.]+)/);
const tokensMatch = run.stdout.match(/reduction_tokens_pct=([0-9.]+)/);
const bytesPct = bytesMatch ? Number.parseFloat(bytesMatch[1]) : NaN;
const tokensPct = tokensMatch ? Number.parseFloat(tokensMatch[1]) : NaN;

if (!(bytesPct > 90) || !(tokensPct > 90)) {
  process.stderr.write(
    `mcp-slim benchmark failed: expected >90% reduction, got bytes=${bytesPct}% tokens=${tokensPct}%\n`,
  );
  process.exit(1);
}

process.stdout.write(
  `Benchmark check passed: ${bytesPct.toFixed(2)}% byte reduction, ${tokensPct.toFixed(2)}% estimated token reduction.\n`,
);
