/**
 * RuleRunner.js — 実行全体の予算をルールへ公平配分して処理し、実行サマリを整形する。
 *
 * GAS の API にも他の `src` の関数にも触れない純粋なロジックだけを置く。1 ルール分の処理は
 * 呼び出し側が `runOne` として渡し、ログ出力も呼び出し側（Main）が行う。
 */

/**
 * @typedef {Object} RunResult
 * @property {number} remaining 実行全体の残予算（処理後）。
 * @property {number[]} archivedByRule ルール別のアーカイブ件数（複数巡の合算、未着手は 0。2 巡目で失敗したルールは 1 巡目の件数を保持）。
 * @property {boolean[]} attempted ルール別に 1 回以上処理を試みたか（予算枯渇で未着手なら false）。
 * @property {boolean[]} failed ルール別に処理が失敗したか。
 * @property {number} errorCount 失敗したルールの数。
 */

/**
 * 実行全体の予算 `totalBudget` をルールへ公平配分しながら、各ルールを `runOne` で処理する（5.1, 5.2）。
 *
 * - 1 巡目: 各ルールに `max(1, floor(残予算 / 残ルール数))` を割り当てる。使い切らなかった分は
 *   残予算に残り、後続ルールの割当へ自然に回る。
 * - 2 巡目: 割当を使い切った（滞留が残っている可能性がある）ルールに、残予算を順に全量渡す。
 * - 残予算が 0 以下になった時点で以降のルールはスキップする（次回へ持ち越し）。
 * - `runOne` が throw したルールは失敗として記録し、その場で `hooks.onError(rule, err)` を呼んでから
 *   次のルールへ進む。失敗したルールは予算を消費せず、2 巡目の対象外。
 *
 * @param {Array<{labelName: string}>} rules 処理対象のルール（処理順）。
 * @param {number} totalBudget 実行全体の処理上限。
 * @param {function(Object, number, number): {archivedCount: number}} runOne
 *   `(rule, index, budget)` で 1 ルールを `budget` 件まで処理し、アーカイブ件数を返す（失敗時は throw）。
 * @param {{onError?: function(Object, *): void}} [hooks] 失敗の通知先。
 * @returns {RunResult}
 */
function runRulesWithinBudget_(rules, totalBudget, runOne, hooks) {
  const onError = hooks && hooks.onError;
  let remaining = totalBudget;
  const archivedByRule = [];
  const attempted = [];
  const failed = [];
  const hitShare = [];
  let errorCount = 0;
  for (let i = 0; i < rules.length; i++) {
    archivedByRule[i] = 0;
    attempted[i] = false;
    failed[i] = false;
    hitShare[i] = false;
  }

  // ルール i を budget 件までで処理し、結果を集計する。エラーは記録して継続（5.2）。
  const runRule = (i, budget) => {
    const rule = rules[i];
    attempted[i] = true;
    try {
      const archivedCount = runOne(rule, i, budget).archivedCount;
      remaining -= archivedCount;
      archivedByRule[i] += archivedCount;
      return archivedCount;
    } catch (err) {
      errorCount += 1;
      failed[i] = true;
      if (onError) {
        onError(rule, err);
      }
      return 0;
    }
  };

  // 1 巡目: 残予算 ÷ 残ルール数（最低 1）を割り当てる。余りは後続ルールへ回る（5.1）。
  for (let i = 0; i < rules.length; i++) {
    if (remaining <= 0) {
      break;
    }
    const share = Math.max(1, Math.floor(remaining / (rules.length - i)));
    hitShare[i] = runRule(i, share) >= share;
  }

  // 2 巡目: 割当を使い切ったルールへ、残った予算を順に全量渡す（5.1）。
  for (let i = 0; i < rules.length; i++) {
    if (remaining <= 0) {
      break;
    }
    if (hitShare[i] && !failed[i]) {
      runRule(i, remaining);
    }
  }

  return { remaining, archivedByRule, attempted, failed, errorCount };
}

/**
 * 実行サマリ（処理ルール数・ルール別件数・エラー数・残予算）の 1 行を組み立てる（5.4）。
 * ルール別件数は複数巡の合算。予算枯渇で未着手のルールは含めない。
 *
 * @param {Array<{labelName: string}>} rules
 * @param {RunResult} runResult `runRulesWithinBudget_` の戻り値。
 * @returns {string}
 */
function formatRunSummary_(rules, runResult) {
  const perRule = [];
  let processedCount = 0;
  for (let i = 0; i < rules.length; i++) {
    if (!runResult.attempted[i]) {
      continue;
    }
    if (runResult.failed[i]) {
      perRule.push('「' + rules[i].labelName + '」エラー');
    } else {
      processedCount += 1;
      perRule.push('「' + rules[i].labelName + '」' + (runResult.archivedByRule[i] || 0) + '件');
    }
  }

  return (
    '📊 [サマリ] ルール ' +
    rules.length +
    '件中 処理成功 ' +
    processedCount +
    '件 / エラー ' +
    runResult.errorCount +
    '件 / 残り処理可能 ' +
    runResult.remaining +
    '件\n   └ ルール別: [' +
    perRule.join(', ') +
    ']'
  );
}

// Node-only export guard: GAS では `module` が未定義のため評価されない。
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runRulesWithinBudget_, formatRunSummary_ };
}
