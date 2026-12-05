# Research & Design Decisions

## Summary
- **Feature**: `gmail-label-archiver`
- **Discovery Scope**: New Feature（greenfield、ただしスコープは限定的）
- **Key Findings**:
  - Google Apps Script の `GmailApp` / `SpreadsheetApp` / `ScriptApp`（時間トリガー）のみで全要件を満たせる。外部依存・課金なし。
  - Gmail 検索演算子による事前絞り込み（`label: in:inbox -is:starred older_than:`）と、コード側の権威的判定（最新メッセージ日時・スター有無）を組み合わせることで、要件 2.2 / 2.6 を正確に満たせる。
  - アーカイブ実行は受信トレイから外す操作のため、検索条件 `in:inbox` により未処理分は次回実行で自然に再取得される。よって「件数上限＋次回持ち越し」（要件 5.1）は専用の状態管理なしで実現できる。

## Research Log

### Gmail 検索・アーカイブ API（GmailApp）
- **Context**: ラベル＋経過日数＋スター除外で対象スレッドを抽出し、受信トレイから外す方法を確定する。
- **Sources Consulted**: Google Apps Script `GmailApp` / `GmailThread` リファレンス（既知の確立した API）。
- **Findings**:
  - `GmailApp.search(query, start, max)` は Gmail 検索演算子をそのまま受け付ける。1 回あたり最大 500 件取得。
  - `GmailApp.moveThreadsToArchive(threads)` は受信トレイから外す（INBOX ラベル除去）。**1 回あたり最大 100 スレッド**のため分割呼び出しが必要。
  - `GmailThread.getLastMessageDate()` でスレッド内最新メッセージ日時を取得でき、要件 2.2 の「最新メッセージ日時基準」を権威的に判定可能。
  - `GmailThread.hasStarredMessages()` でスレッド内のスター有無を判定でき、要件 2.6 を権威的に判定可能。
  - 検索演算子 `older_than:Nd` は「いずれかのメッセージが N 日より古い」を意味し近似的。よって検索は事前絞り込みに用い、最終判定はコード側（`getLastMessageDate`）で行う。
  - `older_than` の粒度は日単位（`d`）。保持日数は整数日として扱う。
- **Implications**: 検索クエリは効率のための事前フィルタ、コード側チェックを正本とする二段構えにする。

### ラベル名の表記（検索演算子）
- **Context**: ラベル名に空白や階層（`/`）が含まれる場合の検索クエリ表現。
- **Findings**: `label:"<ラベル名>"` のように二重引用符で囲めば空白入りラベルも安全に指定できる。ネストラベルは `親/子` 形式で表現される。
- **Implications**: クエリ生成時はラベル名を常に二重引用符で囲む。

### 時間トリガー（ScriptApp）
- **Context**: 1 日 1 回の自動実行と重複登録防止。
- **Findings**:
  - `ScriptApp.newTrigger('<fn>').timeBased().everyDays(1).atHour(<h>).create()` で日次トリガーを作成。
  - `ScriptApp.getProjectTriggers()` で既存トリガーを列挙でき、同一ハンドラ関数のトリガーを削除してから作成することで重複を防止できる。
- **Implications**: セットアップ関数は「既存の同一ハンドラトリガーを全削除 → 1 件作成」を冪等に行う。

### 設定スプレッドシートの参照方式
- **Context**: スクリプトがどの設定シートを読むかを決める方式（要件 1）。
- **Findings / Alternatives**:
  - 案A: コンテナバインドスクリプト + `getActiveSpreadsheet()` — 設定シートにスクリプトが付随。手軽だが特定シートに密結合し、clasp standalone 管理と相性が悪い。
  - 案B: スタンドアロンスクリプト + Script Properties に `CONFIG_SPREADSHEET_ID` を保持し `openById()` — シートとコードが疎結合で clasp 管理に適し、テスト時も差し替えやすい。
- **Implications**: 案B を採用（下記 Design Decision 参照）。

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| 単一ファイル手続き型 | 全ロジックを 1 ファイルに記述 | 最小構成 | 設定読取・抽出・アーカイブ・トリガーが混在し責務不明瞭 | 却下 |
| 関数モジュール分割（採用） | 設定 / アーカイブ / エントリ・トリガー を別ファイルに分離（GASグローバルスコープ上の論理モジュール） | 責務が明確、レビュー・テスト容易 | GAS はファイル間 import 概念がなくグローバル共有 | 採用。依存方向は規約で担保 |

## Design Decisions

### Decision: 設定参照はスタンドアロン + Script Properties 方式
- **Context**: 要件 1（スプレッドシートで設定管理）と clasp ローカル管理の両立。
- **Alternatives Considered**:
  1. コンテナバインド + `getActiveSpreadsheet()`
  2. スタンドアロン + Script Properties に Spreadsheet ID 保持 + `openById()`
- **Selected Approach**: 案2。Script Properties に `CONFIG_SPREADSHEET_ID`（必須）と `CONFIG_SHEET_NAME`（任意、既定 `settings`）を保持。設定シートはヘッダ行＋`ラベル名 | 保持日数` のデータ行。
- **Rationale**: コードと設定シートが疎結合になり、clasp standalone プロジェクトとして Git 管理しやすい。シート差し替え・複数環境対応も容易。
- **Trade-offs**: 初回に Script Property の設定が必要（セットアップ手順に含める）。
- **Follow-up**: ID 未設定時は明示的なエラーで停止（フェイルファスト）。

### Decision: 抽出は「検索演算子による事前絞り込み + コード側の権威的判定」の二段構え
- **Context**: 要件 2.2（最新メッセージ日時基準）と 2.6（スター除外）を正確に満たす。
- **Selected Approach**: クエリ `label:"<name>" in:inbox -is:starred older_than:<days>d` で候補を絞り、各スレッドを `getLastMessageDate()`（しきい値超過か）と `hasStarredMessages()`（スター無し）でコード側確認してからアーカイブ対象にする。
- **Rationale**: `older_than` / `-is:starred` は近似・効率化に有効だが、スレッド単位の正確な判定はコード側 API が権威的。
- **Trade-offs**: スレッドごとに軽量な API 呼び出しが増えるが、件数上限により実行時間内に収まる。

### Decision: 件数上限と次回持ち越しは検索条件で自然実現
- **Context**: 要件 5.1（実行時間上限対策・持ち越し）。
- **Selected Approach**: 1 ルールあたり / 1 実行あたりの処理スレッド数に上限（`MAX_THREADS_PER_RUN`）を設け、`moveThreadsToArchive` を 100 件単位で分割実行。アーカイブ済みは `in:inbox` に該当しなくなるため、残りは次回実行で再取得される。
- **Rationale**: 専用の進捗状態（カーソル等）を持たずに持ち越しを実現でき、設計が単純。
- **Trade-offs**: 大量滞留時はドレインに複数日要するが、日次運用では許容範囲。

## Risks & Mitigations
- **実行時間上限（消費者アカウント 6 分）超過** — 件数上限 + 100 件バッチ分割で 1 実行を短く保つ。
- **ラベル不在・不正な保持日数行** — 行単位で try/catch・バリデーションし、スキップして他行を継続（要件 1.4 / 1.5 / 2.4 / 5.2）。
- **OAuth スコープ不足でアーカイブ失敗** — マニフェスト `appsscript.json` に必要スコープを明示し、初回認可で付与。
- **誤アーカイブ（必要メールを外す）** — スター除外 + 最新メッセージ日時基準のコード判定で保守的に動作。アーカイブは削除ではなく可逆。

## References
- Google Apps Script `GmailApp` リファレンス（`search`, `moveThreadsToArchive`）— 検索・アーカイブ API の上限と挙動。
- Google Apps Script `GmailThread` リファレンス（`getLastMessageDate`, `hasStarredMessages`）— スレッド単位の権威的判定。
- Google Apps Script `ScriptApp` リファレンス（`newTrigger`, `getProjectTriggers`）— 時間トリガー管理。
- Gmail 検索演算子（`label:`, `in:inbox`, `is:starred`, `older_than:`）— 事前絞り込みクエリ。

---

# Gap Analysis: 親ラベル配下の子孫ラベルへの自動展開（Requirement 6）

## Summary
- **対象**: Requirement 6（親ラベル指定時に配下の全子孫ラベルを同じ保持日数で自動的にアーカイブ対象へ展開）
- **既存資産の適合度**: 高い。既存は「純粋ロジック ＋ 薄い GAS ラッパ ＋ Main オーケストレーション」の明確な層構造で、ルール集合を読み取り後に変換する余地がある。
- **主なギャップ**: (1) Gmail ラベル一覧の列挙手段が無い（`GmailApp.getUserLabels()` 未使用）、(2) ルール展開ロジック（プレフィックス一致・親継承・子個別行優先・重複排除）が無い。
- **主なリスク**: Req 6.8（親子両ラベル付きスレッドの重複アーカイブ・重複計数の防止）。順次処理＋`label: in:inbox` による自然な重複排除に頼れるが、単一実行内での検索インデックス遅延が残リスク。
- **推奨アプローチ**: Option C（ハイブリッド）— 純粋関数 `expandRules()` を Config 層に、ラベル列挙の薄いラッパを Gmail 層に追加し、Main で結線。

## Requirement-to-Asset Map

| 要件 | 既存資産 | 状態 |
|---|---|---|
| 6.1 配下子孫ラベルを抽出対象に追加 | なし（ラベル列挙が存在しない） | **Missing**: `GmailApp.getUserLabels()` ラッパ ＋ 展開ロジック |
| 6.2 判定基準 `<指定ラベル>/` 始まり・多階層網羅 | `buildQuery` がラベル名を二重引用符で囲む（research 既述） | **Missing**: プレフィックス一致の純粋関数 |
| 6.3 完全一致ラベル自身も対象 | 既存ルールの `buildQuery`（`label:"X"` は Gmail 上で子に非マッチ＝自身のみ対象） | **既存で充足**（元ルールを保持すれば足りる） |
| 6.4 非明示の子孫に親の保持日数を継承 | なし | **Missing**: 展開時に親の `retentionDays` を付与 |
| 6.5 子の独立行があれば個別行を優先 | `readArchiveRules` が明示行を返す | **Missing**: 展開時に明示済みラベルを除外（明示行が勝つ） |
| 6.6 子孫が無ければ従来動作 | `archiveLabeledThreads` のループ | **既存で充足**（展開が何も足さなければ元の挙動） |
| 6.7 子孫にも親と同一の抽出条件 | `archiveRule`（受信トレイ存在・経過日数超過・スター除外） | **既存で充足**（子孫がルール化されれば自動適用） |
| 6.8 親子両ラベル付き同一スレッドの重複防止 | `buildQuery` の `in:inbox` ＋ 順次処理 | **Constraint / Research Needed**: 検索インデックス遅延時の重複計数の扱い |

## 現状アーキテクチャ（関連部分）
- `Config.js` `readArchiveRules()` → 検証済み `ArchiveRule[] {labelName, retentionDays}` を返す。`validateRow` は純粋関数。依存は SpreadsheetApp / PropertiesService のみ（GmailApp 非依存）。
- `Archiver.js` `buildQuery`/`isOlderThan`/`hasStar`（純粋）＋ `archiveRule(rule, now, remaining)`（GmailApp 依存の抽出・アーカイブ本体）。
- `Main.js` `archiveLabeledThreads()` がルール取得 → 残予算 `MAX_THREADS_PER_RUN` 管理つきで各ルールを順次処理。
- テストは `test/*.test.js`（`node --test`）。各 `src/*.js` は Node 用 export ガードを持ち純粋関数を単体テスト可能。

重要な既存事実（research 既述）: Gmail では `label:"親"` は子ラベル `親/子` に**マッチしない**（別ラベル扱い）。したがって子孫を対象化するには子孫ラベル名で個別に検索する必要がある。

## 実装アプローチ

### Option A: Config.js を拡張
- `readArchiveRules()` 内（または直後）でラベル列挙と展開を実施。
- ✅ ファイル追加なし。
- ❌ Config 層は現状 GmailApp 非依存。`getUserLabels()` を持ち込むと層の依存方向（設定＝Spreadsheet/Properties）を崩す。純粋性・テスト容易性が低下。

### Option B: 新規コンポーネント（例 `LabelExpander.js`）
- 純粋関数 `expandRules(rules, allLabelNames)` ＋ 薄いラッパ `listUserLabelNames()` を新ファイルに集約。
- ✅ 関心の分離が明快、単体テストが独立。
- ❌ ファイル数増。Gmail 列挙ラッパと既存 `archiveRule`（同じ Gmail 層）が分散する懸念。

### Option C: ハイブリッド（推奨）
- **純粋関数 `expandRules(rules, allLabelNames)` を `Config.js` に追加**（ルール構築＝設定ドメイン、GmailApp 非依存のまま純粋に保てる）。プレフィックス一致・親継承・明示行優先・重複排除を担当。
- **ラベル列挙の薄いラッパ `listUserLabelNames()` を `Archiver.js` に追加**（GmailApp 依存は Gmail 層へ集約。`GmailApp.getUserLabels().map(l => l.getName())` 相当）。
- **`Main.js` で結線**: `rules = expandRules(readArchiveRules(), listUserLabelNames())` を取得後ループへ。
- ✅ 既存の「純粋ロジック＋薄いラッパ＋Main 結線」パターンに完全一致。展開ロジックを純粋関数として単体テスト可能。層の依存方向を維持。
- ❌ 変更が 3 ファイルにまたがる（ただし各々小さい）。

## 設計フェーズへ持ち越す決定事項（Research Needed / Key Decisions）
1. **多重親の優先順位**: ある子孫が複数の指定親に一致する場合（例: `a` と `a/b` の双方を指定、ラベル `a/b/c`）。「最も具体的が勝つ」原則の延長として**最長プレフィックスの親の保持日数を採用**する案を設計で確定。
2. **Req 6.8 の重複防止戦略**: (a) 順次処理＋`in:inbox` による自然排除に依存（実装簡素だが単一実行内の検索インデックス遅延で重複計数の恐れ）、(b) Main で処理済みスレッド ID 集合を保持して明示排除（計数の正確性が高いが `archiveRule` の戻り値/I-F 変更が必要）。設計で (a)/(b) を選択。
3. **展開の重複排除**: 同一子孫ラベルが複数親由来で重複生成されないよう、ラベル名キーで一意化（決定 1 と整合）。
4. **予算との相互作用**: 展開によりルール数（＝検索回数）が増えるが、`MAX_THREADS_PER_RUN` が全体上限を担保。処理順序により予算配分が変わりうる点を設計で明記。
5. **ラベル列挙の網羅性**: `getUserLabels()` はユーザー作成ラベルを返す（システムラベルは別 API）。本機能の対象はユーザーラベルの階層であり整合。設計で前提として明記。

## Effort & Risk
- **Effort: S（1–3 日）** — 既存パターンの延長。純粋関数 1 本＋薄いラッパ 1 本＋Main 結線＋単体テスト。
- **Risk: Low–Medium** — 主リスクは Req 6.8 の検索インデックス遅延（決定 2 で吸収）。`getUserLabels()` は既存 Gmail スコープ内で追加権限不要、1 回の呼び出しで安価。

## 設計フェーズへの推奨
- **推奨アプローチ**: Option C（ハイブリッド）。
- **確定すべき主要判断**: 多重親の最長プレフィックス優先（決定 1）、Req 6.8 の重複防止方式（決定 2）。
- **持ち越すリサーチ項目**: 単一実行内での `moveThreadsToArchive` 後の検索インデックス即時性（決定 2 の (a) 採否に影響）。

---

# Design Synthesis: 親ラベル展開（Requirement 6）

## 確定した設計判断
1. **多重親の優先順位（決定 1 の確定）**: ある子孫ラベルが複数の指定親に一致する場合、**最長プレフィックスの親**（最も具体的な祖先）の保持日数を継承する。「子の個別行が最優先（6.5）」原則の自然な延長。
2. **Req 6.8 重複防止（決定 2 の確定）**: **Option (b) を採用**。`Main` が実行全体で 1 つの処理済みスレッド ID 集合 `seenThreadIds` を保持し、`archiveRule(rule, now, remaining, seenThreadIds)` へ渡す。`archiveRule` は確定対象から `seenThreadIds` 既出のスレッドを除外し、実際にアーカイブしたスレッド ID を追記する。これにより親子両ラベル付きスレッドの重複アーカイブ・重複計数を、検索インデックス遅延に依存せず確実に防止する。`in:inbox`（自然排除）は補助に留める。
3. **配置（層の依存方向維持）**: ルール展開は純粋関数 `expandRules(rules, allLabelNames)` として **ConfigService（Config.js）** に置き、GmailApp に非依存のまま保つ。ラベル列挙は薄いラッパ `listUserLabelNames()` として **ArchiveService（Archiver.js）** に置く。`Main` が `expandRules(readArchiveRules(), listUserLabelNames())` で結線し、Config 層へ Gmail 依存を持ち込まない。
4. **`expandRules` のロジック**: (a) 明示ルール（シート行）を `labelName` キーで保持し常に優先（6.5）。(b) 全ユーザーラベルのうち明示済みでないもので、ある明示ルール `R` の `labelName + "/"` で始まるものを子孫とみなす（6.1/6.2、多階層は前方一致で網羅）。(c) 該当する祖先が複数あれば最長 `labelName` の親を採用（決定 1）。(d) 継承子孫に親の `retentionDays` を付与（6.4）。(e) `labelName` キーで一意化。子孫が無ければ明示ルールのみ返す（6.6）。
5. **OAuth スコープ**: `GmailApp.getUserLabels()` は既存の `https://mail.google.com/` スコープで充足。追加スコープ不要。

## 簡素化・build-vs-adopt
- 新規ファイルは作らず既存 3 ファイル（Config / Archiver / Main）＋ Constants の拡張に留める（既存パターン踏襲で認知負荷最小）。
- 階層区切り `/` は `Constants` に `LABEL_HIERARCHY_SEPARATOR` として一元化。
