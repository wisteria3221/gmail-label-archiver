/**
 * Logging.js — ログ出力の共通ヘルパ（最下位レイヤ Constants の次）。
 *
 * 出力先は `console.log` に統一する（5.4）。GAS の V8 ランタイムでは `console.log` も
 * `Logger.log` も同じ Cloud Logging（実行ログ）へ書き込まれるため、両方を呼ぶと
 * 同一行が二重出力される。これを避けるため `Logger.log` には出力しない
 * （Node/GAS 双方で 1 回のみ）。
 */

/**
 * 1 行を標準ログへ出力する。`console` が無い環境でも安全に動くようガードする。
 *
 * @param {string} line
 */
function logLine_(line) {
  if (typeof console !== 'undefined' && console.log) {
    console.log(line);
  }
}

/**
 * 例外からログ用メッセージを取り出す（Error 以外も安全に文字列化）。
 *
 * @param {*} err
 * @returns {string}
 */
function errorMessage_(err) {
  if (err && typeof err.message === 'string') {
    return err.message;
  }
  return String(err);
}

// Node-only export guard: GAS では `module` が未定義のため評価されない。
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { logLine_, errorMessage_ };
}
