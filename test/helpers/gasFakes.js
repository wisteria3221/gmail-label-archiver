'use strict';

/**
 * gasFakes.js — 複数のテストファイルで共有する GAS サービスのフェイク。
 *
 * テストファイルではない（`*.test.js` ではないため `npm test` の対象外）。
 * 共有しているのは、複数ファイルで重複していたものだけ:
 * - FakeSheet: Sheets の値の意味論を再現するシート（SheetSync / Integration）
 * - fakePropertiesService / fakeSpreadsheetApp / fakeLockService（Config / SheetSync / Integration）
 * - fakeUserLabels: GmailApp.getUserLabels の戻り値（Archiver / Integration）
 * - installGasGlobals: フェイクを globalThis に載せ、元に戻す関数を返す
 * テスト固有の振る舞い（特定の呼び出しで投げる GmailApp 等）は各テストに残す。
 */

const assert = require('node:assert/strict');

/** フェイクで数式として保存されたセルの値。 */
const FORMULA_SENTINEL = '#FORMULA';

/** フェイクの DataValidationBuilder が作るチェックボックス規則。 */
const CHECKBOX_RULE = { criteria: 'CHECKBOX' };

/**
 * メモリ上の 2 次元配列で Sheet / Range の一部 API を再現するフェイク。
 * - getDataRange().getValues(): 1 行目〜最終行・1 列目〜最終列の矩形（空セルは ''）。
 * - getRange(row, col, numRows, numCols)（1 始まり）: setValues は寸法を検査してセルに書き、
 *   呼び出しを writes に記録する。Sheets と同じく、先頭が ' の文字列は ' を取り除いて
 *   そのまま文字列として保存し、' の無い数字だけの文字列は数値に自動変換し、
 *   ' の無い = 始まりの文字列は数式（FORMULA_SENTINEL）として保存する。
 *   setDataValidation は規則と範囲を validations に記録し、値は変えない。
 *   insertCheckboxes は公式リファレンスどおり範囲の全セルを false にする（使われないことの検証用）。
 * - insertColumnBefore(col): col 列目に空列を挿入し、右のセルをずらす（insertedColumns に記録）。
 */
class FakeSheet {
  constructor(cells) {
    this.cells = cells.map((r) => r.slice());
    this.writes = [];
    this.checkboxes = [];
    this.validations = [];
    this.insertedColumns = [];
  }

  getLastRow() {
    for (let r = this.cells.length - 1; r >= 0; r--) {
      if (this.cells[r].some((v) => v !== '' && v !== undefined)) return r + 1;
    }
    return 0;
  }

  getLastColumn() {
    let last = 0;
    this.cells.forEach((row) => {
      for (let c = row.length - 1; c >= 0; c--) {
        if (row[c] !== '' && row[c] !== undefined) {
          last = Math.max(last, c + 1);
          break;
        }
      }
    });
    return last;
  }

  /** 現在のセル内容を矩形の値として返す（テストの比較用）。 */
  snapshot() {
    const rows = Math.max(this.getLastRow(), 1);
    const cols = Math.max(this.getLastColumn(), 1);
    const out = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        const v = (this.cells[r] || [])[c];
        row.push(v === undefined ? '' : v);
      }
      out.push(row);
    }
    return out;
  }

  getDataRange() {
    return { getValues: () => this.snapshot() };
  }

  setCell_(r, c, v) {
    while (this.cells.length <= r) this.cells.push([]);
    const row = this.cells[r];
    while (row.length <= c) row.push('');
    row[c] = v;
  }

  getRange(row, col, numRows, numCols) {
    assert.ok(row >= 1 && col >= 1 && numRows >= 1 && numCols >= 1, 'getRange の引数が不正');
    return {
      setValues: (values) => {
        assert.equal(values.length, numRows, 'setValues の行数が範囲と一致');
        values.forEach((v) => assert.equal(v.length, numCols, 'setValues の列数が範囲と一致'));
        this.writes.push({ row, col, numRows, numCols, values: values.map((v) => v.slice()) });
        values.forEach((v, i) =>
          v.forEach((cell, j) => {
            let stored = cell;
            if (typeof cell === 'string' && cell.charAt(0) === "'") {
              stored = cell.slice(1); // 文字列として保存する印
            } else if (typeof cell === 'string' && /^-?\d+(\.\d+)?$/.test(cell)) {
              stored = Number(cell); // Sheets の自動変換
            } else if (typeof cell === 'string' && cell.charAt(0) === '=') {
              stored = FORMULA_SENTINEL; // 数式として解釈される
            }
            this.setCell_(row - 1 + i, col - 1 + j, stored);
          }),
        );
      },
      setDataValidation: (rule) => {
        this.validations.push({ row, col, numRows, numCols, rule });
      },
      insertCheckboxes: () => {
        this.checkboxes.push({ row, col, numRows, numCols });
        for (let i = 0; i < numRows; i++) {
          for (let j = 0; j < numCols; j++) {
            this.setCell_(row - 1 + i, col - 1 + j, false);
          }
        }
      },
    };
  }

  insertColumnBefore(col) {
    this.insertedColumns.push(col);
    this.cells.forEach((row) => {
      while (row.length < col - 1) row.push('');
      row.splice(col - 1, 0, '');
    });
  }
}

/**
 * PropertiesService のフェイク。
 * @param {Object<string,string>|function(string): (string|null)} props
 *   キー → 値の対応（キーが無ければ getProperty は null）、または値を返す関数（毎回評価）
 */
function fakePropertiesService(props) {
  const lookup = typeof props === 'function' ? props : (k) => (k in props ? props[k] : null);
  return {
    getScriptProperties: () => ({ getProperty: (k) => lookup(k) }),
  };
}

/**
 * SpreadsheetApp のフェイク。openById(id).getSheetByName(name) は getSheet(id, name) を返す。
 * newDataValidation().requireCheckbox().build() は CHECKBOX_RULE を返す。
 * @param {function(string, string): (Object|null)} getSheet
 */
function fakeSpreadsheetApp(getSheet) {
  return {
    openById: (id) => ({ getSheetByName: (name) => getSheet(id, name) }),
    newDataValidation: () => {
      let rule = null;
      const builder = {
        requireCheckbox: () => {
          rule = CHECKBOX_RULE;
          return builder;
        },
        build: () => rule,
      };
      return builder;
    },
  };
}

/**
 * LockService のフェイク。waitLock の待機時間と releaseLock の回数を lock に記録する。
 * @param {{waitThrows?: boolean}} [opts] waitThrows — waitLock でタイムアウト相当の例外を投げる
 * @returns {{service: Object, lock: {waits: number[], released: number}}}
 */
function fakeLockService({ waitThrows = false } = {}) {
  const lock = { waits: [], released: 0 };
  const service = {
    getScriptLock: () => ({
      waitLock: (ms) => {
        lock.waits.push(ms);
        if (waitThrows) throw new Error('ロックのタイムアウト');
      },
      releaseLock: () => {
        lock.released++;
      },
    }),
  };
  return { service, lock };
}

/** GmailApp.getUserLabels() が返す GmailLabel 風オブジェクトの配列（getName のみ）。 */
function fakeUserLabels(names) {
  return names.map((n) => ({ getName: () => n }));
}

/**
 * フェイクを globalThis に載せる（GAS の 1 グローバルスコープを再現）。
 * @param {Object<string,*>} services 例: { PropertiesService, SpreadsheetApp, LockService }
 * @returns {function(): void} 載せる前の状態に戻す関数
 */
function installGasGlobals(services) {
  const saved = Object.keys(services).map((k) => [k, Object.hasOwn(globalThis, k), globalThis[k]]);
  Object.assign(globalThis, services);
  return () => {
    saved.forEach(([k, had, prev]) => {
      if (had) globalThis[k] = prev;
      else delete globalThis[k];
    });
  };
}

module.exports = {
  FORMULA_SENTINEL,
  CHECKBOX_RULE,
  FakeSheet,
  fakePropertiesService,
  fakeSpreadsheetApp,
  fakeLockService,
  fakeUserLabels,
  installGasGlobals,
};
