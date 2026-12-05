# Research & Design Decisions

## Summary
- **Feature**: `label-sheet-sync`
- **Discovery Scope**: Extension（既存 gmail-label-archiver の設定シート読取の拡張）
- **Key Findings**:
  - ラベル一覧取得（`listUserLabelNames`）と親子展開（`expandRules`）は既に存在し、`適用日数` の算出にそのまま再利用できる。新規に必要なのは「シートの差分計画（純粋）」と「シートへの書き込み（GAS 依存）」のみ。
  - `readArchiveRules` を「`対象` 列があれば新形式、無ければ旧形式」として両対応にすると、同期（移行）が失敗した日でも旧シートのままアーカイブを継続でき（6.1）、移行前後のルール同一性（4.6）も同じ判定関数 `validateRow` で保証できる。
  - Config.js は Main.js の `logLine` を参照できない（一方向依存）。チェックありだが日数無効の行（3.5）は読取結果として返し、ログ出力は Main 側で行う。

## Research Log

### 既存の拡張ポイント
- **Context**: どこを変えればチェックボックス方式にできるか。
- **Sources Consulted**: `src/Config.js`（`validateRow` / `readArchiveRules` / `findHeaderColumn_` / `expandRules` / `labelKey_`）、`src/Archiver.js`（`listUserLabelNames`）、`src/Main.js`（`archiveLabeledThreads`）、`test/*.test.js`。
- **Findings**:
  - 列はヘッダ名で解決済み（`findHeaderColumn_`）。列追加・並び替えに強い既存パターンがある。
  - `archiveRule` 以降は `{ labelName, retentionDays }[]` しか受け取らないため、アーカイブ処理側の変更は不要。
  - `readArchiveRules` の呼び出し元は `archiveLabeledThreads` のみ。戻り値の形を変えても影響範囲は Main と Config のテストに限られる。
  - テストは `globalThis` 上の GAS サービスをフェイクで差し替える方式。`SpreadsheetApp` フェイクは `getDataRange().getValues()` のみ。書き込み系 API を使う場合はフェイクの拡張が必要。
- **Implications**: 差分計画を純粋関数に切り出し、書き込みは薄い GAS ラッパに閉じ込めることで、テストの大半を純粋関数で済ませる。

### GAS API の挙動確認
- **Context**: チェックボックス・列挿入・排他の API 選定。
- **Sources Consulted**: Apps Script リファレンス（`Range.insertCheckboxes`、`Sheet.insertColumnBefore`、`Range.setValues`、`Range.getValues`、`LockService.getScriptLock`、`GmailApp.getUserLabels`）。
- **Findings**:
  - **（実装中に訂正）** `Range.insertCheckboxes()` は公式リファレンスに「Sets the value of all cells in the range to false.」とあり、既存の値を `false` に上書きする。初版のこの記述（既存値を保持する）は誤りだった。値を変えずにチェックボックスにするには、`SpreadsheetApp.newDataValidation().requireCheckbox().build()` を `Range.setDataValidation(rule)` で設定する。
  - チェックボックスセルの `getValues()` は boolean（`true`/`false`）を返す。
  - `Sheet.insertColumnBefore(1)` で先頭に列を挿入でき、既存列は右へずれる（値は保持）。
  - `setValues` に `=` で始まる文字列を渡すと数式として解釈される。先頭に `'` を付けると文字列として格納され、`getValues()` では `'` を除いた値が返る。
  - `LockService.getScriptLock()` は追加の OAuth スコープなしで使える。
  - `GmailApp.getUserLabels()` はユーザー作成ラベルのみを返す（システムラベルを含まない）。
- **Implications**: 1.7 は既存の `listUserLabelNames` で満たされる。ラベル名を書き込むときは数式化を防ぐエスケープが必要（Risks 参照）。トリガー実行と手動同期の同時実行で行が二重に追記されるのをスクリプトロックで防ぐ。

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A. 同期ロジックを Config.js に追加 | 読取と同期を同一ファイルに置く | ファイル数が増えない | Config が Gmail（`listUserLabelNames`）に依存し一方向依存が崩れる。責務が肥大 | 不採用 |
| B. 新規 `SheetSync.js` を Archiver と Main の間に置く | 差分計画（純粋）＋書き込み（GAS）を 1 ファイルに | 既存レイヤ規約（下位のみ参照）を守れる。テスト対象が明確 | ファイルが 1 つ増える | **採用** |
| C. 毎回シート全体を書き直す | 既存行も含め全セルを再出力 | 実装が単純 | 利用者の編集中の値を上書きする恐れ（1.3 違反リスク） | 不採用 |

## Design Decisions

### Decision: `readArchiveRules` を旧形式・新形式の両対応にする
- **Context**: 6.1（同期失敗時は既存シートの内容で継続）と 4.6（移行前後で対象と日数が同一）。
- **Alternatives Considered**:
  1. 新形式のみ対応し、旧形式は構成不備として中止する
  2. `対象` 列の有無で旧形式／新形式を判定して両対応する
- **Selected Approach**: 2。`対象` 列が無ければ「有効行はすべて明示ルール」（現行と同じ）、あれば「`対象 === true` かつ有効な行のみ」。
- **Rationale**: 初回移行が失敗した日も現行どおりアーカイブでき、移行の成否がアーカイブ結果に影響しない。
- **Trade-offs**: 読取の分岐が 1 つ増える。旧形式読取は移行完了後には使われないが、残しても害はない。
- **Follow-up**: 旧形式・新形式それぞれで同じシート内容から同じルールが得られることをテストする。

### Decision: 同期は「差分計画（純粋）→ 最小書き込み」の 2 段階
- **Context**: 1.3・1.4（既存行のチェック・日数・順序を変えない）、5.4（冪等）。
- **Selected Approach**: `planSheetSync(values, labelNames)` が追記行・`適用日数` 列・`状態` 列の値を計算し、ラッパは「末尾への追記」「`適用日数`/`状態` 列の上書き」「`対象` 列へのチェックボックス設定」の 3 種類だけを書き込む。`対象`・`ラベル名`・`保持日数` の既存セルには書き込まない。
- **Rationale**: 利用者が編集する列にシステムが一切書き込まないことで、編集中の値を壊さない。計算部分を純粋関数にして網羅的にテストできる。
- **Trade-offs**: 書き込み API 呼び出しが数回に分かれる（数百ラベルでも数回で、性能上問題なし）。

### Decision: 移行は別ステップとして先に行い、移行後のシートで通常の同期を行う
- **Context**: 4.1〜4.5。
- **Selected Approach**: `対象` ヘッダが無ければ、先頭に `対象` 列を挿入して各行のチェックを書き込み（`validateRow` で有効な行のみ `true`）、シートを読み直してから通常の同期を行う。
- **Rationale**: 列挿入で列位置が変わるため、移行と同期を 1 つの計画にまとめると列インデックスの扱いが複雑になる。読み直しで単純化する。

### Decision: 同期の汎化（generalization）
- **Context**: 「移行時の追記」と「毎回の同期の追記」は同じ処理である。`適用日数` の算出はアーカイブ時のルール展開と同じ計算である。
- **Selected Approach**: 追記は 1 つの同期処理に統一し、移行は「`対象` 列の作成」だけに限定する。`適用日数` は `expandRules` を再利用して算出し、アーカイブ時と表示の計算を一致させる。
- **Rationale**: 計算を二重に持たないことで、表示と実際の挙動のずれを防ぐ。

### Decision: Build vs Adopt
- 外部ライブラリは導入しない（steering: 外部依存なし）。チェックボックスは Sheets 標準のチェックボックス入力規則（`requireCheckbox`）を採用する。`insertCheckboxes` は値を `false` に上書きするため使わない。

### Decision: 簡素化（simplification）
- 同期処理の戻り値に取得済みラベル一覧を載せて Main で再利用する案は不採用。`getUserLabels` は軽量で、2 回呼んでも実害がなく、同期失敗時の分岐が増えるだけのため、Main は従来どおり `listUserLabelNames` を呼ぶ。
- `状態` は文字列の固定語彙（4 種）とし、enum 的な定数を Constants.js に置く。

### Decision: `状態` 列の表示内容（要件で明示されていない部分は設計判断）
- `Gmail に存在しない`（1.5）に加え、利用者の誤設定に気づけるよう `保持日数が無効（対象外）`（3.5 の行）と `重複（別の行の設定を適用）`（3.7 で採用されなかった同名行）を表示する。優先順位は 重複 → Gmail に存在しない → 保持日数が無効。

### Decision（設計レビューで修正）: 行の分類を 1 つの関数に集約する
- **Context**: 初版では重複の判定が読取（有効な行のうち先勝ち）と表示（単純な先勝ち）で異なり、上の行が未チェック・下の行がチェックありのとき、表示は対象外なのに実際は下の行の日数でアーカイブされた。
- **Selected Approach**: `collectExplicitRules(values, columns)` を Config に置き、読取と同期表示の両方がこれを使う。採用規則は「明示ルールの条件を満たす行のうち上を優先」で、旧形式の現行挙動と同じ（4.6 を保つ）。要件 3.7 の文言もこれに合わせて明確化した。

### Decision（設計レビューで修正）: 日次実行の同期失敗は、アーカイブ後に throw する
- **Context**: 初版では同期の失敗はログのみで throw せず、トリガー失敗通知が届かなかった。tech.md の「継続して最後にまとめて throw」の方針から外れていた。
- **Selected Approach**: 同期失敗を記録してアーカイブとサマリ出力を行い、最後に 1 回だけ throw する（ルール単位のエラーと合算）。利用者の確認済み。

### Decision（実装中に修正）: 追記するラベル名は常に `'` を付けて書く
- **Context**: タスク 3.3 のレビューで、数値・日付に見えるラベル名（`2024`、`2024-01`）がシートの自動変換で数値や日付になり、次回の同期で照合できず毎日重複追記されること、`@` 書式と `'` エスケープを併用すると書式なしテキストのセルに `'` が文字として残ることが指摘された。
- **Selected Approach**: 表示形式は変えず、追記するラベル名すべての先頭に `'` を付ける。`'` は自動書式のセルで「文字列として扱う」印として取り除かれ、`getValues()` は元の名前を返す。数式化と自動変換の両方を 1 つの方法で防ぐ。
- **Follow-up**: 実環境で `@Action` / `=SUM(A1)` / `2024` / `007` / `2024-01` を追記し、読み戻した値が元の名前と一致し、2 回目の同期で追記されないことを確認する（手動検証手順に追加）。

## Risks & Mitigations
- ラベル名が `=` などで始まると数式に、数値・日付に見えると自動変換される — 追記時は常に先頭へ `'` を付けて文字列として格納する（実環境で確認する）。
- 数値だけのラベル名（例: `2024`）は `getValues()` で数値になる — 照合前に `String()` で文字列化する（既存の `validateRow` と同じ扱い）。
- 同期とアーカイブの両方で構成不備（スプレッドシート ID 未設定など）が起きると、`⚠️ [エラー]` が 2 行出る — 同期失敗のログは「同期をスキップして続行」と明記し、続く読取失敗のログと区別できるようにする。根本原因が同じでも、出来事としては 2 件なので許容する。
- トリガー実行中に手動同期を実行すると二重追記の恐れ — スクリプトロックで同期を直列化する。ロック取得に失敗したら同期失敗として扱う（日次実行ではアーカイブを継続）。

## References
- Apps Script `Range.insertCheckboxes()` — https://developers.google.com/apps-script/reference/spreadsheet/range#insertcheckboxes
- Apps Script `Sheet.insertColumnBefore(columnPosition)` — https://developers.google.com/apps-script/reference/spreadsheet/sheet#insertcolumnbeforecolumnposition
- Apps Script `LockService` — https://developers.google.com/apps-script/reference/lock/lock-service
- Apps Script `GmailApp.getUserLabels()` — https://developers.google.com/apps-script/reference/gmail/gmail-app#getuserlabels
- 既存 spec: `.kiro/specs/gmail-label-archiver/`（要件 1・6、ConfigService / ArchiveService の契約）
