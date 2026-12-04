'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { runRulesWithinBudget_, formatRunSummary_ } = require('../src/RuleRunner.js');

/**
 * 各ルールの滞留件数 backlog を持つフェイク runOne を作る。
 * 渡された budget の範囲で滞留を消化し、呼び出し履歴を calls に記録する。
 * failLabels に含まれるラベルは throw する。
 */
function backlogRunner(backlog, failLabels) {
  const left = Object.assign({}, backlog);
  const fails = new Set(failLabels || []);
  const calls = [];
  const runOne = (rule, index, budget) => {
    calls.push({ label: rule.labelName, index, budget });
    if (fails.has(rule.labelName)) {
      throw new Error('boom ' + rule.labelName);
    }
    const archivedCount = Math.min(left[rule.labelName] || 0, budget);
    left[rule.labelName] = (left[rule.labelName] || 0) - archivedCount;
    return { archivedCount };
  };
  return { runOne, calls };
}

function rulesOf(...names) {
  return names.map((labelName) => ({ labelName, days: 30 }));
}

// --- runRulesWithinBudget_ ---

test('runRulesWithinBudget_: equal share when every rule has a large backlog', () => {
  const rules = rulesOf('a', 'b', 'c');
  const { runOne, calls } = backlogRunner({ a: 1000, b: 1000, c: 1000 });

  const result = runRulesWithinBudget_(rules, 300, runOne);

  assert.deepEqual(
    calls.map((c) => [c.label, c.index, c.budget]),
    [
      ['a', 0, 100],
      ['b', 1, 100],
      ['c', 2, 100],
    ]
  );
  assert.equal(result.remaining, 0);
  assert.deepEqual(result.archivedByRule, [100, 100, 100]);
  assert.deepEqual(result.attempted, [true, true, true]);
  assert.equal(result.errorCount, 0);
});

test('runRulesWithinBudget_: unused share of an earlier rule flows to later rules', () => {
  const rules = rulesOf('a', 'b', 'c');
  const { runOne, calls } = backlogRunner({ a: 10, b: 1000, c: 1000 });

  const result = runRulesWithinBudget_(rules, 300, runOne);

  // a: 100 割当で 10 件 → 残 290。b: floor(290/2)=145。c: 145。
  assert.deepEqual(
    calls.map((c) => c.budget),
    [100, 145, 145]
  );
  assert.deepEqual(result.archivedByRule, [10, 145, 145]);
  assert.equal(result.remaining, 0);
});

test('runRulesWithinBudget_: second pass gives leftover budget in order to rules that hit their share', () => {
  const rules = rulesOf('a', 'b', 'c');
  const { runOne, calls } = backlogRunner({ a: 500, b: 5, c: 120 });

  const result = runRulesWithinBudget_(rules, 300, runOne);

  // 1 巡目: a=100(100), b=floor(200/2)=100(5), c=195(120) → 残 75。
  // 2 巡目: 割当を使い切ったのは a のみ → a に 75。
  assert.deepEqual(
    calls.map((c) => [c.label, c.budget]),
    [
      ['a', 100],
      ['b', 100],
      ['c', 195],
      ['a', 75],
    ]
  );
  assert.deepEqual(result.archivedByRule, [175, 5, 120]);
  assert.equal(result.remaining, 0);
});

test('runRulesWithinBudget_: second pass stops once budget is exhausted', () => {
  const rules = rulesOf('a', 'b', 'c');
  const { runOne, calls } = backlogRunner({ a: 1000, b: 1000, c: 10 });

  const result = runRulesWithinBudget_(rules, 300, runOne);

  // 1 巡目: a=100, b=100, c=100(10) → 残 90。2 巡目: a に 90 → 残 0、b は呼ばれない。
  assert.deepEqual(
    calls.map((c) => [c.label, c.budget]),
    [
      ['a', 100],
      ['b', 100],
      ['c', 100],
      ['a', 90],
    ]
  );
  assert.deepEqual(result.archivedByRule, [190, 100, 10]);
  assert.equal(result.remaining, 0);
});

test('runRulesWithinBudget_: more rules than budget gives at least 1 each and leaves later rules unattempted', () => {
  const rules = rulesOf('a', 'b', 'c', 'd', 'e');
  const { runOne, calls } = backlogRunner({ a: 9, b: 9, c: 9, d: 9, e: 9 });

  const result = runRulesWithinBudget_(rules, 3, runOne);

  assert.deepEqual(
    calls.map((c) => [c.label, c.budget]),
    [
      ['a', 1],
      ['b', 1],
      ['c', 1],
    ]
  );
  assert.equal(result.remaining, 0);
  assert.deepEqual(result.attempted.map(Boolean), [true, true, true, false, false]);
});

test('runRulesWithinBudget_: failure is reported via onError immediately, later rules still run, failed rule skipped in pass 2', () => {
  const rules = rulesOf('a', 'b', 'c');
  const { runOne, calls } = backlogRunner({ a: 1000, b: 1000, c: 1000 }, ['a']);
  const events = [];
  const tracingRunOne = (rule, index, budget) => {
    events.push('run:' + rule.labelName);
    return runOne(rule, index, budget);
  };

  const result = runRulesWithinBudget_(rules, 300, tracingRunOne, {
    onError: (rule, err) => events.push('error:' + rule.labelName + ':' + err.message),
  });

  // a の失敗は b の処理より前に通知される。a は 2 巡目の対象外。
  assert.deepEqual(events.slice(0, 3), ['run:a', 'error:a:boom a', 'run:b']);
  assert.ok(!calls.slice(1).some((c) => c.label === 'a'), 'failed rule must not run in pass 2');
  assert.equal(result.errorCount, 1);
  assert.deepEqual(result.failed.map(Boolean), [true, false, false]);
  assert.deepEqual(result.attempted, [true, true, true]);
  // 失敗したルールは予算を消費しない: b=floor(300/2)=150, c=150。
  assert.deepEqual(
    calls.map((c) => [c.label, c.budget]),
    [
      ['a', 100],
      ['b', 150],
      ['c', 150],
    ]
  );
  assert.equal(result.remaining, 0);
});

test('runRulesWithinBudget_: works without hooks when a rule fails', () => {
  const rules = rulesOf('a');
  const { runOne } = backlogRunner({}, ['a']);

  const result = runRulesWithinBudget_(rules, 10, runOne);

  assert.equal(result.errorCount, 1);
  assert.equal(result.remaining, 10);
});

test('runRulesWithinBudget_: zero budget attempts nothing', () => {
  const rules = rulesOf('a', 'b');
  const { runOne, calls } = backlogRunner({ a: 5, b: 5 });

  const result = runRulesWithinBudget_(rules, 0, runOne);

  assert.equal(calls.length, 0);
  assert.equal(result.remaining, 0);
  assert.deepEqual(result.attempted.map(Boolean), [false, false]);
});

// --- formatRunSummary_ ---

test('formatRunSummary_: exact summary string with per-rule counts, errors and unattempted rules omitted', () => {
  const rules = rulesOf('a', 'b', 'c', 'd');
  const runResult = {
    remaining: 0,
    archivedByRule: [175, undefined, 0],
    attempted: [true, true, true, false],
    failed: [false, true, false, false],
    errorCount: 1,
  };

  assert.equal(
    formatRunSummary_(rules, runResult),
    '📊 [サマリ] ルール 4件中 処理成功 2件 / エラー 1件 / 残り処理可能 0件\n' +
      '   └ ルール別: [「a」175件, 「b」エラー, 「c」0件]'
  );
});

test('formatRunSummary_: no attempted rules yields an empty per-rule list', () => {
  const rules = rulesOf('a');
  const runResult = {
    remaining: 300,
    archivedByRule: [],
    attempted: [],
    failed: [],
    errorCount: 0,
  };

  assert.equal(
    formatRunSummary_(rules, runResult),
    '📊 [サマリ] ルール 1件中 処理成功 0件 / エラー 0件 / 残り処理可能 300件\n   └ ルール別: []'
  );
});

test('formatRunSummary_: end-to-end with runRulesWithinBudget_ output', () => {
  const rules = rulesOf('a', 'b', 'c');
  const { runOne } = backlogRunner({ a: 500, b: 5, c: 120 });

  const summary = formatRunSummary_(rules, runRulesWithinBudget_(rules, 300, runOne));

  assert.equal(
    summary,
    '📊 [サマリ] ルール 3件中 処理成功 3件 / エラー 0件 / 残り処理可能 0件\n' +
      '   └ ルール別: [「a」175件, 「b」5件, 「c」120件]'
  );
});
