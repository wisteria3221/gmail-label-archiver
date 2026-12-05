# エージェント型 SDLC と仕様駆動開発

エージェント型 SDLC 上での Kiro スタイルの仕様駆動開発（Spec-Driven Development）

## プロジェクト早見表（gmail-label-archiver）

設定スプレッドシートに従って、ラベル付きの Gmail スレッドをアーカイブする Google Apps Script アプリ。詳細は `.kiro/steering/{product,tech,structure}.md` を参照。spec を使わない作業でも、コードを変更する前に `structure.md` を読むこと。

- テスト: `npm test`（`node --test "test/**/*.test.js"` を実行。`test/helpers/` は共有の GAS フェイクで、テストではない）。ビルド・リンタ・npm 依存はなし。
- **`main` への push で即座に GAS へデプロイされる**（GitHub Actions: test → `clasp push --force`）。`main` へ push する前にユーザーに確認すること。
- ローカルから手動で反映する場合は `npx @google/clasp@3 -P .clasp.json.local push`。コミット版の `.clasp.json` の scriptId はプレースホルダーなので、`-P` なしでは push できない。
- コミットには GitHub の noreply メールを使うこと（`git config user.email wisteria3221@users.noreply.github.com`）。個人メールのままだと、メール非公開設定により push が拒否される。
- コード・ワークフロー・docs 中の `(5.1)` や「要件 6.1」は `.kiro/specs/<feature>/requirements.md` の要件番号を指す（どの spec かはファイルの担当機能で判断。`docs/manual-verification.md` の「sync 要件」は `label-sheet-sync`）。
- 振る舞いを変えないリファクタやドキュメント修正は spec なしで進めてよい。機能追加や挙動の変更は kiro のワークフロー（`/kiro-spec-init` 〜 `/kiro-impl`）を使う。
- GAS 特有の注意点:
  - `src/*.js` はすべて 1 つのグローバルスコープを共有する（import なし）。エントリ 4 つ（`archiveLabeledThreads` / `syncLabels` / `setupDailyTrigger` / `removeAllTriggers`）以外のトップレベル関数は、エディタの実行メニューに出さないため末尾を `_` にする。
  - 各 src ファイルの末尾には `module.exports` ガードを置き、テストはそれを `require` して `globalThis` に載せる。src ファイルを追加したら、それに依存するファイルを読み込むテストにも配線すること（`Integration.test.js` は全ファイルをレイヤ順に読み込む）。
  - ログは `logLine_` 経由で出す（`console.log` のみ。`Logger.log` は二重出力になるため使わない）。

## プロジェクトコンテキスト

### パス
- Steering: `.kiro/steering/`
- Specs: `.kiro/specs/`

### Steering と Specification の違い

**Steering**（`.kiro/steering/`）- プロジェクト全体のルールとコンテキストで AI を導く
**Specs**（`.kiro/specs/`）- 個々の機能の開発プロセスを形式化する

### 進行中の仕様
- 進行中の仕様は `.kiro/specs/` を確認する
- 進捗確認には `/kiro-spec-status [feature-name]` を使う

## 開発ガイドライン
- 思考は英語で行い、応答は日本語で生成する。プロジェクトファイルに書き出す Markdown（requirements.md、design.md、tasks.md、research.md、検証レポートなど）は、すべてその仕様で設定された言語（spec.json.language を参照）で書かなければならない。

## 最小ワークフロー
- フェーズ 0（任意）: `/kiro-steering`、`/kiro-steering-custom`
- ディスカバリー: `/kiro-discovery "idea"` — 進め方を決め、複数 spec のプロジェクトでは brief.md と roadmap.md を書き出す
- フェーズ 1（仕様化）:
  - 単一 spec: `/kiro-spec-quick {feature} [--auto]`、または段階的に:
    - `/kiro-spec-init "description"`
    - `/kiro-spec-requirements {feature}`
    - `/kiro-validate-gap {feature}`（任意: 既存コードベース向け）
    - `/kiro-spec-design {feature} [-y]`
    - `/kiro-validate-design {feature}`（任意: 設計レビュー）
    - `/kiro-spec-tasks {feature} [-y]`
  - 複数 spec: `/kiro-spec-batch` — roadmap.md のすべての spec を、依存関係の段階ごとに並列で作成する
- フェーズ 2（実装）: `/kiro-impl {feature} [tasks] [--review required|inline|off]`
  - タスク番号なし: 自律モード（タスクごとのサブエージェント + 独立レビュー + 最終検証）
  - タスク番号あり: 手動モード（選んだタスクをメインのコンテキストで実行。完了前のレビューは必須のまま）
  - `--review off` はタスク単位のレビューを省略する。意図的な場合にだけ使い、最終の品質ゲートとして `/kiro-validate-impl {feature}` を残すこと
  - `/kiro-validate-impl {feature}`（単独での再検証）
- 進捗確認: `/kiro-spec-status {feature}`（いつでも使える）

## スキルの構成
スキルは `.claude/skills/kiro-*/SKILL.md` にある
- 各スキルは `SKILL.md` を持つディレクトリ
- スキルは会話のコンテキストにアクセスできる状態でインラインに実行される
- スキルは効率のため、並列の調査をサブエージェントに任せることがある
- スキルのディレクトリには追加のファイル（テンプレート、例など）を置ける
- `kiro-review` — レビュー担当のサブエージェントが使う、タスク単位の敵対的レビュー手順
- `kiro-debug` — デバッグ担当のサブエージェントが使う、根本原因を優先するデバッグ手順
- `kiro-verify-completion` — 成功や完了を主張する前に、新しい証拠で確かめるためのゲート
- ユーザーが明示的に求めたスキルと、タスクの領域（デザイン、アクセシビリティ、UX を含む）に関係するスキルを使う。
- まず説明やメタデータからスキルを選び、選んだスキルとタスクに必要な参照資料だけを読む。
- ホストとプロジェクトの明示的なルールに従い、必須のワークフロー上のチェックを省かない。タスクが小さいという理由だけで関係するスキルを飛ばさない。

## 開発ルール
- 3 フェーズの承認ワークフロー: 要件 → 設計 → タスク → 実装
- 各フェーズで人によるレビューが必要。`-y` は意図的に早送りする場合にだけ使う
- steering を最新に保ち、`/kiro-spec-status` で整合性を確認する
- ユーザーの指示に正確に従い、その範囲内では自律的に動く。必要なコンテキストを集め、依頼された作業をこの実行のうちに最後までやり切る。質問するのは、不可欠な情報が欠けているときか、指示が決定的に曖昧なときだけにする。

## Steering の設定
- spec と実装の作業では、`.kiro/steering/` から下記のコア steering ファイルを読み込む。変更されていないファイルは読み直さず、今あるコンテキストを使う。
- 追加の steering は、プロジェクトのルールで必要なときかタスクに関係するときだけ読み込む。
- 既定のファイル: `product.md`、`tech.md`、`structure.md`
- カスタムファイルにも対応（`/kiro-steering-custom` で管理）
