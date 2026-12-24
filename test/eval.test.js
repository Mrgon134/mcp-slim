import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EVAL_TOOLS } from '../eval/catalog.js';
import { runSearchEval } from '../eval/run-eval.js';

describe('deterministic search eval', () => {
  it('covers a 40-60 tool multi-server catalog with distractors', () => {
    assert.ok(EVAL_TOOLS.length >= 40 && EVAL_TOOLS.length <= 60);
    const names = EVAL_TOOLS.map((tool) => tool.name);
    for (const required of [
      'github_create_issue',
      'gitlab_create_issue',
      'slack_post_message',
      'discord_send_message',
      'postgres_query',
      'mysql_query',
      'fs_read_file',
      'stripe_refund_charge',
    ]) {
      assert.equal(names.includes(required), true, required);
    }
  });

  it('meets top-1/top-3 recall, exclude, tail, and token-savings thresholds', () => {
    const report = runSearchEval();
    assert.equal(report.catalogSizeOk, true);
    assert.ok(report.top1Recall >= report.thresholds.top1Min, `top-1 ${report.top1Recall}`);
    assert.ok(report.top3Recall >= report.thresholds.top3Min, `top-3 ${report.top3Recall}`);
    assert.equal(report.excludeOk, true);
    assert.equal(report.tailPresent, true);
    assert.equal(report.tailCompact, true);
    assert.ok(
      report.tokenSavings >= report.thresholds.tokenSavingsMin,
      `token savings ${report.tokenSavings}`,
    );
    assert.equal(report.passed, true);
  });
});
