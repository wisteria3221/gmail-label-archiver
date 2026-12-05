# Design Document

## Overview

**Purpose**: この機能は、Gmail の全ユーザーラベルを設定シートへ自動で並べ、利用者が `対象` のチェックボックスでアーカイブ対象を選べるようにする。これにより、ラベル名の手入力の手間と誤記によるルール不発を無くす。

**Users**: gmail-label-archiver を個人運用する Gmail ユーザー本人。新しいラベルを作ると、翌日の日次実行で一覧に現れる。利用者はチェックと日数だけを編集する。

**Impact**: 設定シートの形式を `ラベル名 | 保持日数` から `対象 | ラベル名 | 保持日数 | 適用日数 | 状態` に変える。日次実行の冒頭にシートの同期を追加する。既存シートは初回の同期で自動移行する。アーカイブの判定と実行（`archiveRule` 以降）は変更しない。

### Goals
- Gmail のラベル一覧をシートへ同期する。既存行のチェックと日数、行の順序は変えない（1.1〜1.8）。
- チェックボックスからルールを読み取る。親子の継承は現行の `expandRules` と同じ挙動にする（3.1〜3.8）。
- 旧形式シートを自動で移行し、移行前後でアーカイブ対象と日数を同一に保つ（4.1〜4.8）。
- 同期だけが失敗しても日次アーカイブは継続する（6.1）。

### Non-Goals
- 子ラベルの個別除外、ラベル改名への追従（ID による紐付け）
- カスタムメニュー・ボタン・シート編集時の即時反映（onEdit）
- 行の自動削除・並べ替え・書式の装飾
- アーカイブの判定条件・予算配分・トリガー挙動の変更

## Boundary Commitments

### This Spec Owns
- 設定シートの列構成（5 列）と、各列の書き込み権限（システムが書く列と利用者が書く列）
- ラベル一覧の同期処理: 末尾への追記、`適用日数`・`状態` の算出と書き込み、`対象` 列へのチェックボックス設定
- 旧形式シートから新形式への移行
- 設定シートからルールを読み取る規則（旧形式／新形式の判定、`対象` による絞り込み、無効行の報告）
- 同期の起動（日次実行の冒頭、手動での単独実行）と、同期の失敗時の扱い
- 本機能が追加するログ行（同期完了・移行完了・保持日数が無効な行・同期失敗）

### Out of Boundary
- `archiveRule` 以降のアーカイブ処理（抽出・再判定・スター保護・予算配分・重複防止）— 既存 spec `gmail-label-archiver` の担当
- `expandRules` の継承規則そのもの（最長一致の祖先を採用し、明示行を優先する）— 既存のまま再利用し、変更しない
- Script Property（`CONFIG_SPREADSHEET_ID` / `CONFIG_SHEET_NAME`）の仕様、トリガーのセットアップ
- スプレッドシートの作成と共有設定

### Allowed Dependencies
- 依存レイヤ: `Constants.js` → `Config.js` → `Archiver.js` → `SheetSync.js`（新規）→ `Main.js`。各ファイルは自分より左のファイルのみ参照する。
- `SheetSync.js` が使ってよいもの: `Config.js` の `openConfigSheet` / `resolveColumns` / `validateRow` / `expandRules` / `labelKey`、`Archiver.js` の `listUserLabelNames`、GAS の `SpreadsheetApp`（Range / Sheet 操作）と `LockService`
- `Config.js` は Gmail（`GmailApp`）とログ関数（`logLine`）に依存しない（現行どおり）
- 外部 npm 依存・追加の OAuth スコープは導入しない

### Revalidation Triggers
- `readArchiveRules` の戻り値の形（`ConfigReadResult`）の変更 → Main とテストの再確認
- 設定シートのヘッダ名・列構成の変更 → README・サンプル CSV・手動検証手順の更新
- `expandRules` の継承規則の変更 → `適用日数` の表示とアーカイブ挙動の一致の再確認
- 日次実行の処理順（同期 → 読取 → 展開 → アーカイブ）の変更

## Architecture

### Existing Architecture Analysis
- GAS の単一グローバルスコープに `src/*.js` を連結し、ファイル単位で責務を分け、一方向に依存させる。
- 設定の列はヘッダ名で解決する（`findHeaderColumn_`）。この方式を新しい列にも広げる。
- GAS に依存する関数と純粋関数を分け、純粋関数を単体テストで検証する。
- 構成不備はログを出して再 throw し（トリガー失敗通知を発火させる）、ルール単位のエラーは処理を継続してから最後にまとめて throw する（tech.md）。

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Trigger[Daily trigger] --> Archive[archiveLabeledThreads]
    Manual[Manual run] --> SyncEntry[syncLabels]
    Archive --> Sync[syncLabelSheet]
    SyncEntry --> Sync
    Sync --> Plan[planSheetSync pure]
    Sync --> Migrate[planMigration pure]
    Sync --> Labels[listUserLabelNames]
    Sync --> OpenSheet[openConfigSheet]
    Archive --> Read[readArchiveRules]
    Read --> OpenSheet
    Archive --> Expand[expandRules]
    Plan --> Expand
    Archive --> Rule[archiveRule unchanged]
    OpenSheet --> Sheets[Spreadsheet]
    Labels --> Gmail[Gmail]
    Rule --> Gmail
```

**Architecture Integration**:
- Selected pattern: 既存のレイヤ構成に `SheetSync.js` を 1 層追加する。差分の計画を純粋関数で行い、シートへの書き込みは薄いラッパに限定する。
- Domain boundaries: シートの「読み取り」は Config、シートの「書き込み」は SheetSync が担う。シートを開く処理とヘッダの解決は Config の関数を共有し、二重に実装しない。
- Existing patterns preserved: ヘッダ名による列解決、`validateRow` による行の検証、`expandRules` による継承、ログの書式、Node 用 export ガード。
- New components rationale: 同期は Gmail（Archiver）とシート（Config）の両方に依存するため、Config にも Archiver にも置けない。そのため 1 層を追加する。
- Steering compliance: 外部依存なし、一方向依存、純粋関数の分離、JSDoc による契約の明示。

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Runtime | Google Apps Script V8 | 同期・読取・アーカイブの実行 | 変更なし |
| Data / Storage | Google Sheets（`SpreadsheetApp`） | 設定シートの読取・追記・列挿入・チェックボックス | 書き込み API を新たに使う。追加スコープなし（`spreadsheets` は付与済み） |
| Concurrency | `LockService.getScriptLock()` | 同期の直列化 | 新規利用。追加スコープ不要 |
| Test | Node.js 24 `node --test` | 純粋関数とフェイクを使った単体テスト | 変更なし |

## File Structure Plan

### Directory Structure
```
src/
├── Constants.js   # 列ヘッダ・状態文言・ロック待ち時間の定数を追加
├── Config.js      # シートを開く処理・列解決の共有化、旧/新形式の両対応の読取
├── Archiver.js    # 変更なし（listUserLabelNames を SheetSync から利用）
├── SheetSync.js   # 新規: 移行・同期の計画（純粋）とシートへの書き込み（GAS）
└── Main.js        # 日次実行の冒頭で同期、手動同期エントリ syncLabels、無効行のログ
test/
├── Config.test.js     # 新形式の読取・無効行の報告・旧形式との同一性
├── SheetSync.test.js  # 新規: planMigration / planSheetSync / syncLabelSheet（フェイク）
└── Main.test.js       # 同期の呼び出し順・同期失敗時の継続・syncLabels の失敗伝播
docs/
├── sample-settings.csv     # 新形式のサンプルに更新
└── manual-verification.md  # 同期・移行・チェックボックスの検証シナリオを追加
README.md                   # 設定シートの説明を新形式に更新、syncLabels の案内
.kiro/steering/logging-conventions.md  # 新しいタグ（同期完了・移行完了）を追記
.kiro/steering/structure.md            # 依存レイヤに SheetSync.js を追記
```

### Modified Files
- `src/Constants.js` — `HEADER_TARGET`（`対象`）・`HEADER_APPLIED_DAYS`（`適用日数`）・`HEADER_STATUS`（`状態`）、`STATUS_*` の文言 3 種、`SYNC_LOCK_TIMEOUT_MS` を追加する。
- `src/Config.js` — `openConfigSheet()` と `resolveColumns(header)` を `readArchiveRules` から切り出して公開する。`labelKey_` を `labelKey` として公開する。行の分類と明示ルールの決定を純粋関数 `collectExplicitRules(values, columns)` に集約し、`readArchiveRules`（読取）と `planSheetSync`（表示）の両方がこれを使う。`readArchiveRules` を旧形式／新形式の両対応にし、戻り値を `ConfigReadResult` に変える。
- `src/Main.js` — `archiveLabeledThreads` の冒頭で `syncLabelSheet()` を呼ぶ（失敗はログして継続）。`ConfigReadResult.invalidLabels` をログに出す。手動エントリ `syncLabels()` を追加する。
- `src/appsscript.json` — 変更なし（`LockService` は追加スコープ不要）。

## System Flows

### 日次実行

```mermaid
sequenceDiagram
    participant T as Trigger
    participant M as archiveLabeledThreads
    participant S as syncLabelSheet
    participant C as readArchiveRules
    participant A as archiveRule
    T->>M: 起動
    M->>S: 同期
    alt 同期成功
        S-->>M: SyncResult
        M->>M: 同期完了ログ
    else 同期失敗
        S-->>M: throw
        M->>M: 同期失敗ログ そのまま継続
    end
    M->>C: ルール読取
    C-->>M: rules と invalidLabels
    M->>M: 無効行ログ
    M->>M: rules が 0 件なら終了
    M->>M: listUserLabelNames と expandRules
    M->>A: 既存の予算配分でルールごとに処理
```

### 同期の内部手順

```mermaid
flowchart TB
    Start[syncLabelSheet] --> Lock[スクリプトロック取得]
    Lock --> Open[openConfigSheet で読取]
    Open --> Hdr{対象 列あり}
    Hdr -- なし --> Mig[planMigration で対象列を作成して書込]
    Mig --> Reread[シートを読み直す]
    Hdr -- あり --> Gm[listUserLabelNames]
    Reread --> Gm
    Gm --> Plan[planSheetSync]
    Plan --> Write[追記 と 自動列の上書き と チェックボックス設定]
    Write --> Unlock[ロック解放]
```

- 移行（`対象` 列の作成）と同期を分け、移行後はシートを読み直す。列の挿入で列番号がずれるため、計画を 1 回で立てると扱いが複雑になる。
- ロックは `finally` で必ず解放する。ロックを取れなかった場合は同期の失敗として throw する。

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | 未登録ラベルを末尾に追記 | SheetSync | `planSheetSync`.appendNames, `syncLabelSheet` | 同期の内部手順 |
| 1.2 | 大文字小文字を区別しない照合 | SheetSync, Config | `labelKey` | — |
| 1.3 | 既存行の対象・日数を変えない | SheetSync | 書き込み範囲の制約 | 同期の内部手順 |
| 1.4 | 行の削除・並べ替えをしない | SheetSync | 書き込み範囲の制約 | — |
| 1.5 | 存在しないラベルに状態を表示 | SheetSync | `STATUS_MISSING` | — |
| 1.6 | 再び存在したら状態を消す | SheetSync | `planSheetSync`.statuses（毎回全行を再計算） | — |
| 1.7 | システムラベルを追記しない | Archiver | `listUserLabelNames`（`getUserLabels`） | — |
| 1.8 | 改名時は旧行が存在しない扱い・新名を追記 | SheetSync | 1.1 と 1.5 の組み合わせ | — |
| 2.1 | 5 列構成 | Constants, SheetSync | `HEADER_*`, 自動列ヘッダの補完 | — |
| 2.2 | 対象列はチェックボックス | SheetSync | チェックボックスの入力規則（`setDataValidation`） | 同期の内部手順 |
| 2.3 | 利用者列とシステム列の区別 | SheetSync | 書き込み範囲の制約 | — |
| 2.4 | ヘッダ名で列を識別 | Config | `resolveColumns` | — |
| 2.5 | 適用日数の表示 | SheetSync | `planSheetSync`.appliedDays（`expandRules` を再利用） | — |
| 2.6 | 設定なしなら適用日数は空 | SheetSync | `planSheetSync`.appliedDays | — |
| 2.7 | 存在しないラベルの適用日数は空 | SheetSync | `planSheetSync`.appliedDays | — |
| 2.8 | 自動列は次回同期で更新 | SheetSync | 毎回全行を再計算して上書き | — |
| 3.1 | チェックあり・有効日数の行のみ明示ルール | Config | `readArchiveRules`（新形式） | 日次実行 |
| 3.2 | 未チェックは継承対象から外さない | Config, Main | 未チェック行はルールにも除外にもしない | — |
| 3.3 | 親の明示ルールで子孫が対象に | Main, Config | `expandRules`（既存） | 日次実行 |
| 3.4 | 子の明示ルールが優先 | Config | `expandRules`（既存） | — |
| 3.5 | チェックありで日数無効はログ | Config, Main | `ConfigReadResult.invalidLabels`, 無効行ログ | 日次実行 |
| 3.6 | 未チェック行の日数は無視 | Config | `readArchiveRules`（新形式） | — |
| 3.7 | 重複は明示ルールになる行のうち上を優先 | Config, SheetSync | `collectExplicitRules`（読取と表示で共有）, `STATUS_DUPLICATE` | — |
| 3.8 | チェック 0 件なら終了 | Main | 既存の 0 件短絡 | 日次実行 |
| 4.1 | 旧形式を検出して移行 | SheetSync | `syncLabelSheet`（`対象` ヘッダの有無） | 同期の内部手順 |
| 4.2 | 既存の値を変えない | SheetSync | 列の挿入のみ（既存セルに書き込まない） | — |
| 4.3 | 有効行をチェック済みに | SheetSync | `planMigration` | — |
| 4.4 | 無効行は未チェックで値を保持 | SheetSync | `planMigration` | — |
| 4.5 | 移行後に同期 | SheetSync | 読み直し → `planSheetSync` | 同期の内部手順 |
| 4.6 | 移行前後で対象と日数が同一 | Config, SheetSync | 旧/新形式とも `validateRow` で判定 | — |
| 4.7 | 移行完了ログ | SheetSync, Main | `SyncResult.migratedCheckedCount`, 移行完了ログ | — |
| 4.8 | 新形式では再移行しない | SheetSync | `対象` ヘッダの有無で判定 | — |
| 5.1 | 読取前に同期 | Main | `archiveLabeledThreads` の手順 0 | 日次実行 |
| 5.2 | 手動で同期のみ実行 | Main | `syncLabels` | — |
| 5.3 | 同期完了ログ | Main | 同期完了ログ（`SyncResult`） | — |
| 5.4 | 冪等 | SheetSync | 決定的な計画と書き込み範囲の制約 | — |
| 6.1 | 日次では同期失敗でも継続 | Main | `archiveLabeledThreads` の手順 0 の catch | 日次実行 |
| 6.2 | 手動同期の失敗は失敗終了 | Main | `syncLabels`（ログ後に再 throw） | — |
| 6.3 | ID 未指定・シート不在は中止 | Config | `openConfigSheet`（現行どおり throw） | — |
| 6.4 | ラベル名・保持日数の列なしは中止 | Config | `resolveColumns` の検証 | — |
| 6.5 | 既存のログ書式 | Main | `logLine` | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| Constants（追加） | Constants | 列ヘッダ・状態文言・ロック待ち時間 | 2.1, 1.5 | なし | — |
| ConfigService（変更） | Config | シートを開く・列解決・行の分類（明示ルールの唯一の決定元）・旧/新形式の読取 | 2.4, 3.1〜3.7, 4.6, 6.3, 6.4 | SpreadsheetApp (P0) | Service |
| SheetSyncService（新規） | SheetSync | 移行と同期の計画、シートへの書き込み | 1.1〜1.8, 2.1〜2.3, 2.5〜2.8, 3.7, 4.1〜4.8, 5.4 | ConfigService (P0), listUserLabelNames (P0), SpreadsheetApp (P0), LockService (P1) | Service, Batch |
| Main（変更） | Main | 日次実行への同期組み込み・手動同期・ログ | 3.3, 3.5, 3.8, 4.7, 5.1〜5.3, 6.1, 6.2, 6.5 | SheetSyncService (P0), ConfigService (P0) | Batch |

### Constants

追加する定数（UPPER_SNAKE_CASE、`HEADER_` / `STATUS_` 接頭辞）:

| 定数 | 値 |
|------|----|
| `HEADER_TARGET` | `対象` |
| `HEADER_APPLIED_DAYS` | `適用日数` |
| `HEADER_STATUS` | `状態` |
| `STATUS_MISSING` | `Gmail に存在しない` |
| `STATUS_INVALID_DAYS` | `保持日数が無効（対象外）` |
| `STATUS_DUPLICATE` | `重複（別の行の設定を適用）` |
| `SYNC_LOCK_TIMEOUT_MS` | `30000` |

既存の `HEADER_LABEL`（`ラベル名`）と `HEADER_DAYS`（`保持日数`）はそのまま使う。

### Config

#### ConfigService（変更）

| Field | Detail |
|-------|--------|
| Intent | 設定シートを開き、列を解決し、旧/新形式からルールを読み取る |
| Requirements | 2.4, 3.1, 3.2, 3.4, 3.5, 3.6, 3.7, 4.6, 6.3, 6.4 |

**Responsibilities & Constraints**
- シートを開く処理・列の解決・行の分類を `SheetSync` と共有する（シート仕様と「どの行が明示ルールか」の唯一の定義元）。読取と表示で判定を二重に持たない。
- シートへの書き込みは行わない。Gmail とログ関数には依存しない。

**Contracts**: Service [x]

##### Service Interface
```javascript
/**
 * @typedef {Object} ColumnMap   1 行目ヘッダから解決した 0 始まりの列番号。見つからなければ -1。
 * @property {number} target      対象
 * @property {number} label       ラベル名
 * @property {number} days        保持日数
 * @property {number} appliedDays 適用日数
 * @property {number} status      状態
 */

/**
 * @typedef {'explicit'|'invalid'|'duplicate'|'none'|'blank'} RowClass
 *   explicit  明示ルールとして採用された行
 *   invalid   対象にチェックがあるが保持日数が無効な行（新形式のみ）
 *   duplicate 同じ照合キーの別の行が explicit として採用されている行
 *   none      明示設定なし（未チェック、または旧形式で日数が無効）
 *   blank     ラベル名が空の行
 */

/**
 * @typedef {Object} ExplicitRuleSet
 * @property {ArchiveRule[]} rules        explicit 行のルール（行順、照合キーで一意）
 * @property {string[]}      invalidLabels invalid 行のラベル名（行順）
 * @property {RowClass[]}    rowClasses   データ行ごとの分類（values の 2 行目以降と同じ長さ）
 */

/**
 * @typedef {Object} ConfigReadResult
 * @property {ArchiveRule[]} rules        ExplicitRuleSet.rules と同じ
 * @property {string[]}      invalidLabels ExplicitRuleSet.invalidLabels と同じ
 */

/** Script Property が指す設定シートを返す。ID 未設定・シート不在は throw（6.3、現行の文言を維持）。 */
function openConfigSheet() {} // @returns {GoogleAppsScript.Spreadsheet.Sheet}

/** ヘッダ行（trim 比較）から ColumnMap を返す純粋関数。 */
function resolveColumns(header) {} // @param {Array<*>} header @returns {ColumnMap}

/** 照合キー（小文字化）。既存の labelKey_ を公開名に改める。 */
function labelKey(labelName) {} // @param {string} labelName @returns {string}

/**
 * データ行を分類し、明示ルールを決める純粋関数（読取と同期表示の唯一の判定元）。
 * 1 巡目（行順）:
 * - ラベル名が空 → blank。
 * - 候補判定: 旧形式（target が -1）は全行が候補、新形式は 対象 === true の行のみ候補（3.1, 3.6）。
 *   候補でない → none。
 * - validateRow が無効 → 新形式は invalid、旧形式は none（現行どおり黙ってスキップ）。
 * - 有効で、同じ照合キーの explicit がまだ無い → explicit（明示ルールになる行のうち上を優先、3.7）。
 *   既にある → duplicate。
 * 2 巡目: explicit が存在する照合キーを持つ、explicit 以外の行（none / invalid）を duplicate に変える。
 *   invalidLabels は 2 巡目の後に invalid のまま残った行から作る（同じラベルが別の行で有効なら警告しない）。
 * 旧形式と、それを planMigration で移行した新形式とで rules が一致する（4.6）。
 */
function collectExplicitRules(values, columns) {} // @param {Array<Array<*>>} values ヘッダ込み全値 @param {ColumnMap} columns @returns {ExplicitRuleSet}

/**
 * 設定シートを読み、ConfigReadResult を返す。
 * - label か days が -1 → throw（6.4、スキーマ不一致）。
 * - それ以外は collectExplicitRules の rules と invalidLabels をそのまま返す（3.1, 3.5, 3.6, 3.7, 4.6）。
 */
function readArchiveRules() {} // @returns {ConfigReadResult}
```
- Preconditions: Script Property `CONFIG_SPREADSHEET_ID` が設定されている。
- Postconditions: 同じシート内容に対して、旧形式と、それを移行した新形式とで `rules` の集合（ラベル名と日数）が一致する（4.6）。重複の採用規則は旧形式の現行挙動（有効な行のうち先勝ち）と同じである。
- Invariants: `対象` 列の判定は `=== true` のみとする（チェックボックスセルは boolean を返すため）。

**Implementation Notes**
- Integration: `findHeaderColumn_` は `resolveColumns` の内部で引き続き使う。
- Validation: 既存のテスト（列順・ヘッダ trim・シート名の上書き）は `rules` を通して引き続き成り立つよう書き換える。
- Risks: 戻り値の形が変わるため、Main と Main のテストのフェイクを同時に直す。

### SheetSync

#### SheetSyncService（新規 `src/SheetSync.js`）

| Field | Detail |
|-------|--------|
| Intent | ラベル一覧と設定シートの差分を計画し、利用者の列に触れずにシートを更新する |
| Requirements | 1.1〜1.8, 2.1〜2.3, 2.5〜2.8, 3.7, 4.1〜4.8, 5.4 |

**Responsibilities & Constraints**
- 書き込みが許されるのは次の 4 種類だけ。(a) 末尾への新規行の追記、(b) `適用日数`・`状態` 列のデータ行の上書き、(c) 欠けている自動列ヘッダ（`適用日数`・`状態`）の右端への追加、(d) 移行時の `対象` 列の挿入とその値の設定。既存行の `対象`・`ラベル名`・`保持日数` セルには書き込まない（1.3, 1.4, 2.3, 4.2）。
- 計画関数は純粋関数とし、同じ入力に同じ出力を返す（5.4）。

**Dependencies**
- Inbound: Main — 日次実行と手動同期から呼ばれる (P0)
- Outbound: ConfigService — `openConfigSheet` / `resolveColumns` / `validateRow` / `collectExplicitRules` / `expandRules` / `labelKey` (P0)
- Outbound: ArchiveService — `listUserLabelNames` (P0)
- External: `SpreadsheetApp`（`getDataRange` / `getRange` / `setValues` / `insertColumnBefore` / `newDataValidation().requireCheckbox()` / `setDataValidation`）(P0)、`LockService.getScriptLock` (P1)

**Contracts**: Service [x] / Batch [x]

##### Service Interface
```javascript
/**
 * @typedef {Object} MigrationPlan
 * @property {boolean[]} checks       データ行ごとの対象値（validateRow が有効なら true、4.3/4.4）
 * @property {number}    checkedCount true の件数（4.7）
 */

/**
 * @typedef {Object} SyncPlan
 * @property {string[]}         appendNames 末尾に追記するラベル名（Gmail 上の表記、Gmail の取得順、1.1）
 * @property {Array<number|''>} appliedDays 既存データ行＋追記行の適用日数（2.5〜2.7）
 * @property {string[]}         statuses    既存データ行＋追記行の状態（'' は正常）
 * @property {string[]}         missingHeaders 右端に追加する自動列ヘッダ（適用日数・状態のうち欠けているもの）
 * @property {number}           missingCount 状態が STATUS_MISSING の行数（5.3）
 */

/**
 * @typedef {Object} SyncResult
 * @property {boolean} migrated
 * @property {number}  migratedCheckedCount 移行で対象にした行数（未移行なら 0）
 * @property {number}  appendedCount
 * @property {number}  missingCount
 */

/** 旧形式（対象列なし）のデータ行から移行時の対象値を決める純粋関数。 */
function planMigration(values, columns) {} // @param {Array<Array<*>>} values ヘッダ込み全値 @param {ColumnMap} columns @returns {MigrationPlan}

/** 新形式の全値と Gmail ラベル一覧から同期計画を作る純粋関数。 */
function planSheetSync(values, columns, gmailLabelNames) {} // @param {Array<Array<*>>} values @param {ColumnMap} columns @param {string[]} gmailLabelNames @returns {SyncPlan}

/** ロック取得 → 必要なら移行 → 同期計画 → 書き込み。失敗は throw（呼び出し側が扱う）。 */
function syncLabelSheet() {} // @returns {SyncResult}
```

`planSheetSync` の計算規則:
1. `collectExplicitRules(values, columns)` で行の分類と明示ルールを得る。読取（`readArchiveRules`）と同じ関数を使うため、表示と実際のアーカイブ対象が一致する。
2. 明示ルールを `expandRules(rules, gmailLabelNames)` で展開し、照合キーから日数への対応表を作る（2.5, 3.3, 3.4）。
3. 各既存データ行の適用日数: `blank` の行、および Gmail ラベルの照合キーの集合に無い行は `''`（2.7）。それ以外は対応表の値、表に無ければ `''`（2.6）。重複行も同じラベルなので、採用された行と同じ日数が表示される。
4. 各既存データ行の状態（優先順）: `blank` → `''`、`duplicate` → `STATUS_DUPLICATE`（3.7）、Gmail に無い → `STATUS_MISSING`（1.5）、`invalid` → `STATUS_INVALID_DAYS`（3.5 の可視化）、それ以外 → `''`。毎回全行を再計算するため、Gmail に戻ったラベルの状態は空に戻る（1.6）。
5. Gmail ラベルのうち、既存行の照合キーに無いものを `appendNames` に入れる（Gmail 側の大文字小文字違いの重複も照合キーで一意化する、1.2）。追記行の適用日数は手順 2 の表で決まり（親が明示ルールなら継承値が表示される）、状態は `''`。

##### Batch / Job Contract
- Trigger: `archiveLabeledThreads` の冒頭、または手動エントリ `syncLabels`。
- Input / validation: `openConfigSheet()` のシート。`resolveColumns` で `label` か `days` が -1 なら throw（6.4）。`target` が -1 なら移行する（4.1）。
- Output / destination: 設定シート。書き込み順は次のとおり。
  1. 移行時: `insertColumnBefore(1)` → A 列の 1 行目〜最終行に `[対象, ...MigrationPlan.checks]` を 1 回で書き込む → シートを読み直して列を再解決する。
  2. `missingHeaders` を右端の列に追加し、列を再解決する。
  3. `appendNames` を最終行の下に一括で書く（対象 `false`、ラベル名、保持日数 `''`）。ラベル名にはすべて先頭に `'` を付けて書く。これにより、数式（`=` などで始まる名前）にも、数値や日付への自動変換（`2024`、`007`、`2024-01` など）にもならず、文字列として格納される。`getValues()` では `'` を除いた元の名前が返る。セルの表示形式（`@`）は変更しない（書式なしテキストのセルでは `'` が文字として残るため、`'` と併用しない）。
  4. `適用日数` 列と `状態` 列のデータ行（2 行目〜最終行）を一括で上書きする。
  5. `対象` 列のデータ行に、チェックボックスの入力規則（`SpreadsheetApp.newDataValidation().requireCheckbox().build()`）を `setDataValidation` で設定する（2.2）。`insertCheckboxes()` は範囲の全セルの値を `false` にするため使わない（利用者のチェックや移行結果が消える）。入力規則の設定はセルの値を変えない。
- Idempotency & recovery: 2 回目以降は `appendNames` と `missingHeaders` が空になり、自動列には同じ値が書かれ、チェックボックスは再適用しても値が変わらない（5.4）。途中で失敗した場合も、次回の同期で同じ計画を再計算して不足分を補う。移行は、列を挿入した直後にヘッダ `対象` とチェック値を 1 回の `setValues` で書き込む。挿入と書き込みの間で失敗した場合は空の列が残り、次回は `対象` ヘッダが無いため再移行され、空の列が 1 つ増える（アーカイブ結果に影響せず、利用者が削除できる）。

**Implementation Notes**
- Integration: ロックは `LockService.getScriptLock().waitLock(SYNC_LOCK_TIMEOUT_MS)` で取得し、`finally` で `releaseLock()` する。
- Validation: 計画関数を網羅的に単体テストする。`syncLabelSheet` は書き込み呼び出しを記録するシートのフェイクで検証する。
- Risks: 利用者が同期中に同じ行を編集しても、利用者の列には書き込まないため競合しない。ただし、利用者が同期中に行を挿入・削除すると、自動列の値が 1 回分ずれることがある。次回の同期で直る。

### Main

#### Main（変更）

| Field | Detail |
|-------|--------|
| Intent | 日次実行の冒頭で同期し、手動同期のエントリを提供し、本機能のログを出す |
| Requirements | 3.3, 3.5, 3.8, 4.7, 5.1, 5.2, 5.3, 6.1, 6.2, 6.5 |

**Contracts**: Batch [x]

##### Batch / Job Contract
- `archiveLabeledThreads()` の変更点（既存の手順 1〜6 の前に手順 0 を追加）:
  - 0. `syncLabelSheet()` を try で呼ぶ。成功したら移行・同期のログを出す。失敗したら `⚠️ [エラー]` を出し、`syncFailed = true` を記録して続行する（6.1）。
  - 1. `readArchiveRules()` の戻り値 `{ rules, invalidLabels }` を受け取る。`invalidLabels` の各ラベルについて `ℹ️ [スキップ]` を 1 行ずつ出す（3.5）。構成不備の throw の扱いは現行どおり（6.3, 6.4）。
  - 2 以降は現行のまま（0 件で終了 3.8、`listUserLabelNames` → `expandRules` 3.3、予算配分、サマリ出力）。
  - 終了時の throw: `syncFailed` またはルール単位のエラーがあれば、サマリ出力後に 1 回だけ throw する（トリガー失敗通知を発火させる。tech.md の「継続して最後にまとめて throw」と同じ扱い）。メッセージは原因を併記する（例: `ラベル一覧の同期に失敗しました / 2件のルールでエラーが発生しました（詳細は実行ログを参照）。`）。チェック 0 件で早期に終了する経路（3.8）でも、`syncFailed` なら return の代わりに throw する。構成不備による読取失敗は、現行どおりその場で再 throw する。
- `syncLabels()`（新規、手動エントリ）: `syncLabelSheet()` を呼び、成功したら同じログを出す。失敗したら `⚠️ [エラー]` を出して再 throw する（6.2）。アーカイブ処理は行わない（5.2）。
- ログ（6.5、logging-conventions に追記する）:

| 出来事 | 書式 |
|--------|------|
| 移行完了（4.7） | `✅ [移行完了] 設定シートを新しい形式に移行しました: 対象にチェック N件` |
| 同期完了（5.3） | `✅ [同期完了] ラベル一覧を同期しました: 追加 N件 / Gmail に存在しない M件` |
| 日次実行の同期失敗（6.1） | `⚠️ [エラー] ラベル一覧の同期に失敗しました。現在の設定でアーカイブを続行し、終了時にエラーとして通知します: <errorMessage>` |
| 手動同期の失敗（6.2） | `⚠️ [エラー] ラベル一覧の同期に失敗しました: <errorMessage>` |
| 保持日数が無効な行（3.5） | `ℹ️ [スキップ] ラベル「X」は対象にチェックがありますが、保持日数が無効なためスキップしました（正の整数を入力してください）。` |

**Implementation Notes**
- Integration: ファイル先頭の依存一覧コメントに `syncLabelSheet` を追加する。`module.exports` に `syncLabels` を追加する。
- Risks: 構成不備のときは同期失敗のログと読取失敗のログが 2 行出る。同期失敗のログは「続行」と明記して区別できるようにする。

## Data Models

### Logical Data Model（設定シート）

| 列（ヘッダ） | 書く主体 | 型 | 説明 |
|--------------|----------|----|------|
| `対象` | 利用者 | boolean（チェックボックス） | `true` で明示ルール候補。追記時は `false` |
| `ラベル名` | システム（追記時のみ） | 文字列 | Gmail 上の表記。追記後は書き換えない |
| `保持日数` | 利用者 | 正の整数（空可） | `対象 = true` の行でのみ意味を持つ |
| `適用日数` | システム | 数値または空 | 同期時点の実効日数（自身または継承） |
| `状態` | システム | 文字列または空 | `STATUS_*` のいずれか、または空 |

- 自然キー: `labelKey(ラベル名)`。同じキーの行が複数ある場合は、明示ルールになる行（チェックあり・日数有効）のうち上の行を採用し、他の行は `重複` と表示する。
- 列の位置は自由（ヘッダ名で解決）。追加の列があっても無視する。
- 旧形式: `ラベル名`・`保持日数` のみ（`対象` 列なし）。読取は全有効行を明示ルールとし、初回の同期で新形式に移行する。

## Error Handling

### Error Strategy
- **構成不備**（ID 未設定・シート不在・`ラベル名`/`保持日数` 列なし）: `openConfigSheet` と `resolveColumns` の検証で throw する。日次実行では同期が失敗したあと読取でも失敗し、現行どおりログを出して再 throw する（トリガー失敗通知、6.3, 6.4）。
- **同期のみの失敗**（Gmail のラベル取得失敗、書き込み失敗、ロック取得のタイムアウト）: 日次実行ではログを出してアーカイブを続行し（6.1）、サマリ出力後に throw してトリガー失敗通知を発火させる。手動同期ではその場で再 throw する（6.2）。
- **利用者の設定ミス**（チェックありで日数無効）: 行をスキップし、`ℹ️ [スキップ]` のログと `状態` 列で知らせる。throw はしない（3.5）。

### Monitoring
- 日次実行のログに `✅ [同期完了]` が出ることで同期の成功を確認できる。同期が失敗した日は `⚠️ [エラー]` が残り、アーカイブを終えた後の throw によりトリガー失敗通知メールが届く。アーカイブは止めずに、失敗には気づける。

## Testing Strategy

### Unit Tests（純粋関数）
- `planMigration`: 有効行は `true`、日数が空・0・負・小数・数字以外の行は `false`、ラベル名が空の行は `false`。`checkedCount` が一致する（4.3, 4.4, 4.7）。
- `planSheetSync`:
  - 未登録ラベルが Gmail の順で追記され、大文字小文字違いだけのラベルは追記されない（1.1, 1.2）。
  - Gmail に無い行は `STATUS_MISSING` で適用日数が空になり、次の計画で Gmail に戻ると状態が空に戻る（1.5, 1.6, 2.7）。
  - 改名（旧名が消えて新名が現れる）で、旧行が `STATUS_MISSING`、新名が追記される（1.8）。
  - 親が明示ルールなら、未チェックの子の行と追記される子の行に親の日数が表示され、子にも明示ルールがあれば子の日数が表示される（2.5, 3.3, 3.4）。
  - 設定なしの行は適用日数が空（2.6）。チェックありで日数無効の行は `STATUS_INVALID_DAYS`。
  - 同期済みの値（計画を反映したシート）を入力にすると、`appendNames` と `missingHeaders` が空で、自動列が入力と同じになる（5.4）。
- `resolveColumns`: 列順に依存せず、ヘッダの前後の空白を無視する（2.4）。
- `collectExplicitRules`（読取と表示で共有する判定、3.7）:
  - 上の行が未チェック・下の行がチェックありで有効 → 下の行が explicit、上の行が duplicate。
  - 上の行がチェックありで日数無効・下の行が有効 → 下の行が explicit、上の行が duplicate で、invalidLabels に入らない。
  - 両方チェックありで有効 → 上の行が explicit、下の行が duplicate。
  - 大文字小文字違いの同名行も同じ扱い。旧形式でも同じ採用規則になる（4.6）。
  - `planSheetSync` が表示する適用日数と、`readArchiveRules` → `expandRules` で得られる日数が、同じシートに対して全ラベルで一致する。
- `readArchiveRules`:
  - 新形式で、チェックありかつ有効な行のみが `rules` に入る。未チェック行の日数は無視される（3.1, 3.6）。チェックありで日数無効の行は `invalidLabels` に入る（3.5）。
  - 同じ内容の旧形式と、それを移行した新形式とで `rules` が一致する（4.6）。
  - `ラベル名` か `保持日数` の列が無い場合は throw する（6.4）。ID 未設定・シート不在の場合は現行どおり throw する（6.3）。

### Integration Tests（GAS フェイク）
- `syncLabelSheet` で旧形式を移行する: `対象` 列が挿入され、有効行が `true` になり、既存の値が変わらず、残りのラベルが追記される（4.1, 4.2, 4.5）。新形式のシートでは列を挿入しない（4.8）。
- `syncLabelSheet` の書き込み範囲: 既存行の `対象`・`ラベル名`・`保持日数` セルへの書き込みが記録されない（1.3, 1.4, 2.3）。
- `archiveLabeledThreads`: `syncLabelSheet` が `readArchiveRules` より前に呼ばれる（5.1）。`syncLabelSheet` が throw してもアーカイブとサマリ出力が行われ、その後に throw される（6.1）。チェック 0 件で同期が失敗した場合も throw される。同期失敗とルールエラーが重なっても throw は 1 回で、メッセージに両方が含まれる。`invalidLabels` がラベルごとに 1 行ログに出る（3.5）。
- `syncLabels`: アーカイブ処理（`readArchiveRules` / `archiveRule`）を呼ばない（5.2）。失敗時はログを出して throw する（6.2）。成功時は同期完了ログが 1 行出る（5.3）。

### 手動検証（実環境、`docs/manual-verification.md` に追加）
- 実際の旧形式シートで `syncLabels` を実行し、チェックの移行・全ラベルの追記・チェックボックスの表示を確認する。
- `=` で始まるラベル名が数式にならず文字列として表示される。
- 同期を 2 回実行してもシートが変わらない（5.4）。

## Migration Strategy

- 移行は初回の同期で自動的に行う（日次実行または `syncLabels`）。利用者の手作業は不要。
- 移行前後で同じルールが得られる（4.6）ため、移行の成否はアーカイブ結果に影響しない。
- ロールバック: `対象` 列・`適用日数` 列・`状態` 列を削除すれば旧形式に戻り、旧コードでもそのまま読める（旧コードは `ラベル名`・`保持日数` をヘッダ名で解決するため）。
- デプロイ順序の制約はない。新コードのデプロイ後、最初の日次実行で移行される。すぐに確かめたい場合は `syncLabels` を手動で実行する。
