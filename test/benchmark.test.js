import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { CLI, MOCK_SERVER, ROOT } from './helpers.js';

describe('--benchmark mode', () => {
  it('prints a before/after comparison table with >90% reduction', () => {
    const run = spawnSync(
      process.execPath,
      [CLI, '--benchmark', '--', process.execPath, MOCK_SERVER],
      { encoding: 'utf8', cwd: ROOT },
    );

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /mcp-slim v0\.1\.0/);
    assert.match(run.stdout, /tools\/list JSON bytes/);
    assert.match(run.stdout, /Estimated tokens \(chars \/ 4\)/);
    assert.match(run.stdout, /BEFORE/);
    assert.match(run.stdout, /AFTER/);
    assert.match(run.stdout, /SAVED/);
    assert.match(run.stdout, /character length \/ 4/);
    assert.match(run.stdout, /Upstream tools\s+:\s+3[0-9]/);

    const bytes = Number.parseFloat(run.stdout.match(/reduction_bytes_pct=([0-9.]+)/)[1]);
    const tokens = Number.parseFloat(run.stdout.match(/reduction_tokens_pct=([0-9.]+)/)[1]);
    assert.ok(bytes > 90, `expected >90% byte reduction, got ${bytes}`);
    assert.ok(tokens > 90, `expected >90% token reduction, got ${tokens}`);
  });
});
