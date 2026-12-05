/**
 * Constants.js — 共有定数の単一定義（最下位レイヤ、依存なし）。
 *
 * Google Apps Script ランタイムでは全 `src/*.js` が 1 つのグローバルスコープに
 * 連結される。各定数を top-level `const` として宣言することで、
 * ConfigService / ArchiveService / Main から直接参照できる。
 *
 * 末尾の Node 用 export ガードは、GAS を壊さずに Node のテストランナーから
 * `require()` できるようにするためのもの（GAS では `module` が未定義）。
 */

/** 設定スプレッドシート ID を保持する Script Property キー。 */
const PROP_SPREADSHEET_ID = 'CONFIG_SPREADSHEET_ID';

/** 設定シート名を保持する Script Property キー（任意）。 */
const PROP_SHEET_NAME = 'CONFIG_SHEET_NAME';

/** Script Property 未指定時に用いる既定の設定シート名。 */
const DEFAULT_SHEET_NAME = 'settings';

/** 設定シートのラベル名列ヘッダ。 */
const HEADER_LABEL = 'ラベル名';

/** 設定シートの保持日数列ヘッダ。 */
const HEADER_DAYS = '保持日数';

/** 設定シートの対象列ヘッダ（チェックボックス）。 */
const HEADER_TARGET = '対象';

/** 設定シートの適用日数列ヘッダ（同期が書き込む表示専用列）。 */
const HEADER_APPLIED_DAYS = '適用日数';

/** 設定シートの状態列ヘッダ（同期が書き込む表示専用列）。 */
const HEADER_STATUS = '状態';

/** 状態列の文言: シート上のラベルが Gmail に存在しない。 */
const STATUS_MISSING = 'Gmail に存在しない';

/** 状態列の文言: 対象だが保持日数が無効なためルールにならない。 */
const STATUS_INVALID_DAYS = '保持日数が無効（対象外）';

/** 状態列の文言: 同じラベルの行が重複し、別の行の設定が適用される。 */
const STATUS_DUPLICATE = '重複（別の行の設定を適用）';

/** ラベル同期のスクリプトロック取得の待ち時間（ミリ秒）。 */
const SYNC_LOCK_TIMEOUT_MS = 30000;

/** 1 回の実行全体（全ルール合算）で処理するスレッド数の上限。 */
const MAX_THREADS_PER_RUN = 300;

/** `GmailApp.moveThreadsToArchive` の 1 回あたり上限（100 件）。 */
const ARCHIVE_BATCH_SIZE = 100;

/** `GmailApp.search` の 1 回あたり上限（500 件）。 */
const ARCHIVE_SEARCH_LIMIT = 500;

/**
 * 1 ルールあたりに走査（検索取得＋再判定）するスレッド数の上限。
 * 除外対象が検索結果の先頭を占めても後続ページへ進めるようページングするが、
 * 実行時間（GAS 6 分制限）を抑えるためこの件数で打ち切る。
 */
const ARCHIVE_SCAN_LIMIT_PER_RULE = 1000;

/** 日次トリガーが呼び出すエントリ関数名。 */
const TRIGGER_HANDLER = 'archiveLabeledThreads';

/** 日次トリガーの実行時刻（時）。 */
const TRIGGER_HOUR = 3;

/** 親子ラベルの階層区切り文字。子孫判定の前方一致に使用。 */
const LABEL_HIERARCHY_SEPARATOR = '/';

/** 1 日のミリ秒数（経過日数換算用）。 */
const MS_PER_DAY = 86400000;

// Node-only export guard: GAS では `module` が未定義のため評価されない。
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PROP_SPREADSHEET_ID,
    PROP_SHEET_NAME,
    DEFAULT_SHEET_NAME,
    HEADER_LABEL,
    HEADER_DAYS,
    HEADER_TARGET,
    HEADER_APPLIED_DAYS,
    HEADER_STATUS,
    STATUS_MISSING,
    STATUS_INVALID_DAYS,
    STATUS_DUPLICATE,
    SYNC_LOCK_TIMEOUT_MS,
    MAX_THREADS_PER_RUN,
    ARCHIVE_BATCH_SIZE,
    ARCHIVE_SEARCH_LIMIT,
    ARCHIVE_SCAN_LIMIT_PER_RULE,
    TRIGGER_HANDLER,
    TRIGGER_HOUR,
    LABEL_HIERARCHY_SEPARATOR,
    MS_PER_DAY,
  };
}
