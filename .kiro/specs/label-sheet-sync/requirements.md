# Requirements Document

## Project Description (Input)

### 誰が困っているか
gmail-label-archiver を個人運用しているユーザー本人（設定スプレッドシートの管理者）。

### 現状
アーカイブ対象のラベル名を設定シートに手入力している。手間がかかるうえ、ラベル名の誤記（タイプミス・大文字小文字・階層区切りの誤り）でルールが効かない恐れがある。

### 何を変えるか
Gmail の全ユーザーラベルを設定シートへ自動同期し、ユーザーはチェックボックスでアーカイブ対象を選ぶ方式に変更する。

### 合意済み事項
1. **列構成**: `対象`（チェックボックス・ユーザー編集）／`ラベル名`（自動）／`保持日数`（ユーザー編集）／`適用日数`（自動。親から継承した分も含む実効値）／`状態`（自動。例: 「Gmail に存在しない」）。
2. **親子ラベル**: 親ラベルにチェックすると子孫ラベルも自動で対象になり、最も近いチェック済み祖先の保持日数を継承する（既存 `expandRules` の最長一致と同じ）。チェック無しの行は「明示設定なし」であり除外ではない。子にもチェック＋日数を入れると子の設定が優先される。除外機能は不要。
3. **初回移行**: 既存シートに `対象` 列が無い場合、既存の `ラベル名`／`保持日数` 行を引き継ぐ。有効な行はチェックあり、日数が無効な行はチェック無しで日数値を保持する。その後、残りの全ラベルをチェック無しで追加する。
4. **同期タイミングと挙動**: 同期は日次アーカイブ実行の冒頭で自動実行し、手動で単独実行もできる。既存行のチェック・日数は変更しない。新規ラベルは末尾に追記するのみで並べ替えはしない。Gmail から消えたラベルの行は削除せず `状態` 列に印を付ける。ラベル名の照合は大文字小文字を区別しない。
5. **ラベル改名**: ラベル名で紐付けたままとする（旧名の行は「Gmail に存在しない」となり、新名の行がチェック無しで追加される）。
6. **エラー時**: 同期のみが失敗した場合は `⚠️ [エラー]` ログを出し、既存シートの内容でアーカイブを継続する。チェックありだが保持日数が無効な行はログで知らせる。
7. **制約**: スクリプトはスタンドアロン（`SpreadsheetApp.openById`）であり、カスタムメニューは使わない。

## Introduction

gmail-label-archiver の設定シートを「ラベル名の手入力」から「Gmail の全ユーザーラベルが自動で並んだ一覧にチェックを付ける」方式へ切り替える機能。システムが Gmail のラベル一覧を設定シートへ同期し、利用者はアーカイブしたいラベルの `対象` にチェックを入れて `保持日数` を書くだけで済む。これにより、ラベル名の手入力の手間と誤記によるルール不発を無くす。

親子ラベルの継承（親を指定すると子孫も対象になり、子の明示設定が優先される）とアーカイブの判定・実行の挙動は、既存 spec `gmail-label-archiver` のまま変えない。本機能が変えるのは「設定シートの形と、そこからルールを読み取る方法」と「シートへの同期」である。

本ドキュメントでは、システムの主体を **Gmail Label Archiver** と呼ぶ。

## Boundary Context

- **In scope**: Gmail の全ユーザーラベルの設定シートへの同期（新しいラベルの追記・消えたラベルの印付け・自動列の更新）/ チェックボックスによる対象ラベルの選択と、そこからのルール読み取り / 旧形式シート（`ラベル名 | 保持日数`）から新形式への初回の自動移行 / 日次アーカイブ実行の冒頭での自動同期と手動での単独同期 / 同期失敗時と設定不備時のログ出力
- **Out of scope**: 親を対象にしたまま特定の子ラベルだけを除外する機能 / ラベル改名への追従（名前で紐付けたままにする）/ スプレッドシート上のカスタムメニューやボタン / 設定シートの行の自動削除・並べ替え / アーカイブの判定条件・実行予算・トリガー挙動の変更
- **Adjacent expectations**: 設定スプレッドシートの指定方法（Script Property）と、シート名の既定値は既存のまま利用する。アーカイブ処理そのもの（抽出・再判定・スター保護・予算配分・重複防止）は既存 spec `gmail-label-archiver` の要件 2・3・5・6 に従い、本機能はそこへ渡すルールの作り方だけを変える。

## Requirements

### Requirement 1: Gmail ラベル一覧の設定シートへの同期
**Objective:** As a Gmail ユーザー, I want Gmail の全ユーザーラベルが設定シートに自動で並ぶ, so that ラベル名を手入力せずに済み、誤記でルールが効かなくなることが無い

#### Acceptance Criteria
1. When 同期が実行される, the Gmail Label Archiver shall Gmail の全ユーザー作成ラベルを取得し、設定シートにまだ行が無いラベルを `対象` 未チェック・`保持日数` 空の新しい行として設定シートの末尾に追記する
2. The Gmail Label Archiver shall 設定シートの `ラベル名` と Gmail のラベル名の照合を大文字小文字を区別せずに行い、表記違いだけのラベルを別の行として追記しない
3. The Gmail Label Archiver shall 同期時に既存行の `対象` と `保持日数` の値を変更しない
4. The Gmail Label Archiver shall 同期時に既存行を削除せず、行の並び順を変更しない
5. If 設定シートの行のラベル名が Gmail に存在しない, then the Gmail Label Archiver shall その行を残したまま、その行の `状態` に「Gmail に存在しない」旨を表示する
6. When 以前 Gmail に存在しなかったラベルが再び Gmail に存在するようになった, the Gmail Label Archiver shall 次回の同期でその行の `状態` から「Gmail に存在しない」旨の表示を消す
7. The Gmail Label Archiver shall Gmail のシステムラベル（受信トレイ・スター付き等）を設定シートに追記しない
8. When ラベルの名前が Gmail 上で変更された, the Gmail Label Archiver shall 旧名の行を「Gmail に存在しない」行として扱い、新しい名前の行を `対象` 未チェックで追記する

### Requirement 2: 設定シートの列構成
**Objective:** As a Gmail ユーザー, I want 自分が編集する列とシステムが書き込む列が分かれている, so that どこを編集すればよいか迷わず、実際に効いている設定をシート上で確認できる

#### Acceptance Criteria
1. The Gmail Label Archiver shall 設定シートを `対象`・`ラベル名`・`保持日数`・`適用日数`・`状態` の 5 列で構成する
2. The Gmail Label Archiver shall `対象` 列をチェックボックスとして提供する
3. The Gmail Label Archiver shall `対象` と `保持日数` を利用者が編集する列とし、`ラベル名`・`適用日数`・`状態` をシステムが書き込む列とする
4. The Gmail Label Archiver shall 各列を 1 行目のヘッダ名で識別し、列の並び順に依存しない
5. When 同期が実行される, the Gmail Label Archiver shall 各行の `適用日数` に、その行のラベルに実際に適用される保持日数（自身の明示設定、または親ラベルから継承した値）を書き込む
6. While ある行のラベルに明示設定も継承される設定も無い, the Gmail Label Archiver shall その行の `適用日数` を空にする
7. While ある行のラベルが Gmail に存在しない, the Gmail Label Archiver shall その行の `適用日数` を空にする
8. When 利用者が同期後に `対象` や `保持日数` を編集した, the Gmail Label Archiver shall `適用日数` と `状態` を次回の同期時に更新する（それまでは最後に同期した時点の内容のままとする）

### Requirement 3: チェックボックスからのアーカイブルール読み取り
**Objective:** As a Gmail ユーザー, I want チェックを入れて日数を書いたラベルだけがアーカイブ対象になる, so that 対象の追加・解除をチェックの付け外しだけで行える

#### Acceptance Criteria
1. When アーカイブ処理が設定シートを読み取る, the Gmail Label Archiver shall `対象` にチェックがあり、かつ `保持日数` が正の整数である行だけを明示ルールとして扱う
2. The Gmail Label Archiver shall `対象` が未チェックの行を「明示設定なし」として扱い、その行のラベルを親ラベルからの継承の対象から外さない
3. When ある親ラベルの行が明示ルールである, the Gmail Label Archiver shall その配下の子孫ラベルを、`対象` が未チェックであっても、最も近い明示ルールの祖先の保持日数でアーカイブ対象に含める
4. When ある子孫ラベルの行も明示ルールである, the Gmail Label Archiver shall 親ラベルからの継承値ではなくその行の保持日数を適用する
5. If ある行の `対象` にチェックがあるが `保持日数` が空・数値でない・0 以下・整数でない, then the Gmail Label Archiver shall その行を明示ルールとして扱わず、その行のラベル名を含むログを出力し、残りの行の処理を継続する
6. If `対象` が未チェックの行の `保持日数` に値がある, then the Gmail Label Archiver shall その値を無視し、ログも出力しない
7. If 同じラベル名（大文字小文字違いを含む）の行のうち、明示ルールの条件（`対象` にチェックあり・`保持日数` が有効）を満たす行が複数ある, then the Gmail Label Archiver shall 上の行を優先し、設定シートの表示とアーカイブ対象を同じ判定で決める
8. While `対象` にチェックがある行が 1 件も無い, the Gmail Label Archiver shall アーカイブ処理を行わずに正常終了する

### Requirement 4: 旧形式シートからの初回移行
**Objective:** As a Gmail ユーザー, I want 今使っている設定がそのまま新しいシートに引き継がれる, so that 手作業で設定を移し替えずに新方式へ切り替えられる

#### Acceptance Criteria
1. When `対象` 列が無く `ラベル名` と `保持日数` 列がある設定シートに対して同期が実行される, the Gmail Label Archiver shall そのシートを新形式へ移行する
2. When 旧形式シートを移行する, the Gmail Label Archiver shall 既存の各行のラベル名と保持日数の値を変更せずに残す
3. When 旧形式シートを移行する, the Gmail Label Archiver shall 保持日数が正の整数でありラベル名が空でない既存行の `対象` をチェック済みにする
4. When 旧形式シートを移行する, the Gmail Label Archiver shall 保持日数が無効な既存行の `対象` を未チェックにし、保持日数の値はそのまま残す
5. When 旧形式シートを移行する, the Gmail Label Archiver shall 移行後に要件 1 の同期を行い、残りの全ユーザーラベルを `対象` 未チェックで追記する
6. The Gmail Label Archiver shall 移行前と移行後で、アーカイブ対象になるラベルと適用される保持日数を同一に保つ
7. When 移行が完了した, the Gmail Label Archiver shall 移行したことと、チェック済みにした行数をログに出力する
8. While 設定シートが既に新形式である, the Gmail Label Archiver shall 移行を再度行わない

### Requirement 5: 同期の実行タイミング
**Objective:** As a Gmail ユーザー, I want 新しく作ったラベルが自動で一覧に現れる, so that 同期操作を意識せずに済む

#### Acceptance Criteria
1. When 日次のアーカイブ処理が開始される, the Gmail Label Archiver shall 設定シートからルールを読み取る前に同期を実行する
2. When 利用者が同期を手動で実行する, the Gmail Label Archiver shall アーカイブ処理を行わずに同期だけを実行する
3. When 同期が完了した, the Gmail Label Archiver shall 追記したラベル数と「Gmail に存在しない」行の数をログに出力する
4. The Gmail Label Archiver shall 同期を何度繰り返しても、Gmail のラベル構成と利用者の編集が変わらない限り設定シートの内容を変えない

### Requirement 6: 同期失敗と設定不備の扱い
**Objective:** As a Gmail ユーザー, I want 同期だけが失敗してもアーカイブが止まらない, so that 一時的な不具合で受信トレイの整理が滞らない

#### Acceptance Criteria
1. If 日次のアーカイブ処理の冒頭で同期が失敗した, then the Gmail Label Archiver shall エラーログを出力し、その時点の設定シートの内容でアーカイブ処理を継続する
2. If 利用者が手動で実行した同期が失敗した, then the Gmail Label Archiver shall エラーログを出力し、実行を失敗として終了する
3. If 設定スプレッドシートの指定が無い、または設定シートが存在しない, then the Gmail Label Archiver shall 既存どおり構成不備として処理を中止する
4. If 設定シートに `ラベル名` 列または `保持日数` 列が無い, then the Gmail Label Archiver shall 構成不備としてエラーログを出力し処理を中止する
5. The Gmail Label Archiver shall 本機能で追加するログを既存のログ形式（絵文字＋タグ＋日本語の 1 行）に揃える
