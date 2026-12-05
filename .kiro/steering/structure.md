# プロジェクト構成

## 構成方針

責務ごとにファイルを分割したレイヤ構成。GAS ランタイムでは全 `src/*.js` が 1 グローバルスコープに連結されるため、ファイルは物理的な分離だが、依存は一方向（下位レイヤほど依存が少ない）に保つ。最下位 `Constants` に共有定数を集約し、上位は下位のグローバル関数・定数を直接参照する。

## ディレクトリパターン

### ソース（GAS 同期対象）
**場所**: `/src/`
**役割**: GAS にデプロイされる本体。`.clasp.json` の `rootDir` がここを指す。1 ファイル = 1 サービス/責務。
**依存レイヤ**: `Constants.js`（共有定数・依存なし）→ `Logging.js`（ログ出力 `logLine_` / `errorMessage_`）→ `Config.js`（設定読取・行検証 = ConfigService）→ `Archiver.js`（対象抽出・権威的判定・バッチアーカイブ = ArchiveService）→ `SheetSync.js`（旧形式シートの移行・Gmail ラベル一覧の設定シートへの同期 = SheetSyncService）→ `RuleRunner.js`（実行予算のルールへの公平配分・実行サマリの整形。GAS API・他ファイルの関数に依存しない純粋ロジック）→ `Main.js`（エントリ・オーケストレーション・トリガー管理）。設定シートの読み取りは `Config.js`、書き込みは `SheetSync.js` だけが担う。`appsscript.json` は GAS マニフェスト（タイムゾーン・ランタイム・OAuth スコープ）。

### テスト
**場所**: `/test/`
**役割**: `src/` の各ファイルに 1 対 1 対応する単体テスト（`<Source>.test.js`）。`node --test` で実行。GAS API 依存部はフェイクで代替し、純粋関数は直接検証。複数のテストファイルで共有する GAS フェイク（シート・`PropertiesService` / `SpreadsheetApp` / `LockService`・`globalThis` への載せ替え等）は `test/helpers/` に置く（テストファイルではないため `npm test` の対象外）。テスト固有の振る舞いのフェイクは各テスト内に書く。例外として、複数ファイルをまたぐ結合テスト（旧形式シートの移行から日次実行までを通す等）は `Integration.test.js` に置く。

### ドキュメント
**場所**: `/docs/`
**役割**: 運用手順・検証手順・サンプル（`deploy-setup.md` / `manual-verification.md` / `sample-settings.csv`）。README から参照される補助資料。

### CI / デプロイ
**場所**: `/.github/workflows/`
**役割**: `main` への push で test → deploy を実行する GitHub Actions（`deploy.yml`）。

## 命名規則

- **ソースファイル**: PascalCase（`Constants.js` / `Logging.js` / `Config.js` / `Archiver.js` / `SheetSync.js` / `RuleRunner.js` / `Main.js`）。サービス相当の責務単位。
- **テストファイル**: `<Source>.test.js`（対応するソースと同名 + `.test`）。ファイル横断の結合テストのみ `Integration.test.js`。
- **関数**: lowerCamelCase（`archiveLabeledThreads` / `readArchiveRules_` / `buildQuery_`）。GAS エントリ（エディタから実行・トリガー対象）以外のトップレベル関数は末尾 `_`（エディタの実行メニューに出さない）。
- **定数**: UPPER_SNAKE_CASE（`MAX_THREADS_PER_RUN`）。Script Property キーは `PROP_` 接頭辞、ヘッダ名は `HEADER_` 接頭辞。

## モジュール / エクスポートのパターン

GAS では import を使わず、top-level の `const` / `function` 宣言でグローバル共有する。Node テストから利用するため、各ファイル末尾に以下のガードを置く（GAS では `module` 未定義のため評価されない）。

```javascript
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { /* そのファイルの公開関数・定数 */ };
}
```

## コード構成の原則

- **一方向依存を守る**: 下位レイヤは上位を参照しない（`Constants` ← `Logging` ← `Config` ← `Archiver` ← `SheetSync` ← `RuleRunner` ← `Main`）。新しい共有定数は `Constants.js` に追加する（マジックナンバーをファイル内に直書きしない）。
- **純粋関数を分離する**: GAS API（`GmailApp` 等）に触れない判定・整形ロジックは純粋関数として切り出し、テスト容易性を確保する。
- **JSDoc で契約を明示する**: `@typedef` / `@param` / `@returns` と前提条件・要件参照を関数の上に記述する。
- **ログ形式を踏襲する**: 新規ログは絵文字 + タグ + 日本語の既存パターンに合わせ、`console.log` 経由（`Logging.js` の `logLine_` / `logSummary_` パターン）で出力する。

---
_ファイルツリーではなくパターンを記述する。パターンに沿った新規ファイルは更新を要しない_
