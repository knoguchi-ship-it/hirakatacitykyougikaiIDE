# 【5. データ・インターフェース定義書】

枚方市介護支援専門員連絡協議会 会員システム
版数: 3.3 ／ 初版: 2026-09-03 ／ 最終更新: 2026-12-20

> **本書の位置づけ**: **データ構造の規約と、内外のインターフェース契約**の正本。
> 業務ルールは RD、技術構成は TRD、画面は UI/UX 定義書、作業範囲は SOW が正本であり、**本書には再掲しない**。
> **列の一覧は書き写さない**。テーブルと列の正本は `gas-src/01_core_schema.gs` の `テーブル定義` / `マスタ定義` であり、
> 人が読む形は自動生成された [`docs/portal/tables.html`](../portal/tables.html) と [`docs/03_DATA_MODEL.md`](../03_DATA_MODEL.md) の ER 図。
> 本書が定めるのは**そこに書けない規約**（キー・命名・型・削除・API 契約）である。

## 改訂履歴

| 版 | 日付 | 変更内容 |
|---|---|---|
| 3.3 | 2026-12-20 | §15.11: 管理者権限の追加・変更・削除と宛名リストの出力に監査ログを足した（operator 判断・`docs/340` §14.4）。会員の物理削除は鍵の中で行う（`docs/340` §11） |
| 3.2 | 2026-12-20 | §15.8〜§15.11 を新設: 会員・職員の管理、年会費・支払い・役員・組織、研修の登録とメール、設定・権限・マスタ・名簿の書式の書き込みに操作ID と 1 回の一括書き込みを当てた（`docs/340` §11〜§14）。§15 の見出しを「全機能に適用済み」へ |
| 3.1 | 2026-12-20 | §15.7 を新設: 振込口座と活動報告・経費請求の書き込み 10 本（会員 `saveMyBankAccount`・`submitClaim`・`deleteMyClaim`・`uploadClaimAttachment`・`removeClaimAttachment`、管理 `saveAdminBankAccount`・`deleteAdminBankAccount`・`approveClaim`・`rejectClaim`・`adminDeleteClaim`）を **`operationId` 必須**にし、本体の行と操作記録を 1 回の一括書き込みで書く。結果の要約に口座番号・金融機関・名義・金額・内容・却下理由・ファイル名・URL を入れない。添付のアップロードはファイルを非公開で作ってから書き、書けた後で公開にする。添付の削除は書けた後でゴミ箱へ（`docs/340` §10） |
| 3.0 | 2026-12-20 | §15.6: 公開の入会申込（`submitMemberApplication`）・変更申請（`submitPublicChangeRequest`。退会申請を含む）と、会員本人の退会申請（`withdrawSelf`）・情報変更（`updateMemberSelf`）を **`operationId` 必須**にした。申請の行（会員本人の操作は会員の行・職員の行）と操作記録を鍵の中で 1 回の一括書き込みで書き、同じ操作ID の 2 回目は書かずに最初の結果を返す（申請が 2 件にならない）。受付メール・Chat・キャッシュの消去は書けた後で鍵の外・新しく書いたときだけ（`docs/340` §9.5・段 4 の 6 回目） |
| 2.9 | 2026-12-20 | §15.6: 情報変更の申請（`MEMBER_UPDATE`）の承認も **`operationId` 必須**にし、これで承認は全申請種別が操作ID 必須になった（「受け取るが使わない」扱いを無くした。知らない申請種別は書かずに断る）。会員の行・会員のログインID・職員の追加・除籍・情報変更（職員のログインID を含む）・申請の状態・操作記録を 1 回の一括書き込みで書く。反映できない職員の項目は**書く前（計画の段階）に**見つけて飛ばし、`warnings` で知らせて残りを書く。書き込みそのものは全部か無しか。メール・Chat・監査ログは書けた後で鍵の外（`docs/340` §9.5・段 4 の 5 回目） |
| 2.8 | 2026-12-20 | §15.6: 入会の申請（`MEMBER_APPLICATION`）の承認も **`operationId` 必須**にした。会員の行・職員の行（事業所会員）・認証アカウントの行・申請の状態・操作記録を 1 回の一括書き込みで書き、初期パスワードを載せた認証情報メール・承認メール・Chat は書けた後で鍵の外。結果の要約は会員ID と職員の人数だけ（ログインID・パスワード・氏名を入れない）。以前の応答の `result.loginId`・`result.staffCredentials` は返さない（`docs/340` §9.5・段 4 の 4 回目） |
| 2.7 | 2026-12-20 | §15.6: 変更申請の承認（`approveAdminChangeRequest`）に操作ID を当て始めた。**退会の申請（`WITHDRAWAL`）は `operationId` 必須**で、会員の行・認証アカウントの停止（即時退会）・申請の状態・操作記録を 1 回の一括書き込みで書き、監査ログ・メール・Chat は書けた後で鍵の外。ほかの申請種別は `operationId` を受け取るが使わない（作り直すまで今どおり・画面は常に送ってよい）（`docs/340` §9.5・段 4 の 2 回目） |
| 2.6 | 2026-12-19 | §15.6 を新設: 変更申請の却下（`rejectAdminChangeRequest`）は `operationId` 必須・申請の行と操作記録を 1 回で書く・却下メールは書けた後で鍵の外。承認（`approveAdminChangeRequest`）はまだ操作ID を使わない（`docs/340` §9.5・段 4 の 1 回目） |
| 2.5 | 2026-12-19 | §15.5 を新設: 公式 LINE の書き込みへの適用（`saveLinePostRequest` の新規・`transitionLinePostRequest`・`deleteLinePostRequest` は `operationId` 必須。下書きの編集・添付のアップロード・保存先の設定は対象外とその理由）（`docs/340` §8・段 3） |
| 2.4 | 2026-12-19 | §15 を新設: 操作ID と操作記録（対象の操作・`operationId` の受け渡し・結果の照会・`T_操作記録`）。全機能の二重送信と応答の喪失を同じ形で扱う（TRD §3.3 W3・`docs/340` D1・D4）。**未実装** |
| 2.3 | 2026-12-02 | §14 を新設: 研修の公開取消（取消用メールの送信・リンクでの取消）と外部申込者の確認待ちの回収の API 契約・列の追加予定。**未実装**（RD BR-23・BR-24・`docs/339`） |
| 2.2 | 2026-12-01 | §5.7: 埋め込みが無いときの `getPublicTrainings` も研修の完成品を置く（応答は変えない・`docs/332` §14.12） |
| 2.1 | 2026-11-29 | §5.7 公開ポータルの埋め込み `window.__PUBLIC_BOOT__`・action `refreshPublicBoot`・`getPublicTrainingThumbnails` を追加。§5.3 の公開の action 数を実数（13）に直した（以前の 18 は古い値）。実装の前に更新（`docs/332` §14） |
| 2.0 | 2026-11-29 | §13 Drive の保存先の設定（研修・LINE は公開用の共有ドライブ・開けなければ止める・機密側が公開ドライブを指したら止める）と、保存先を設定する action 2 本の契約を追加（`docs/337`） |
| 1.9 | 2026-11-02 | 日付の区切りは日本時間と明記（受付の締切日が日本時間 13:59 に終わっていた不具合・RD BR-22） |
| 1.8 | 2026-11-01 | 会員IDの採番を 1 始まりの 8 桁に（v376.139）。旧い例（0 始まり）を差し替え |
| 1.7 | 2026-09-20 | メール配信状態の保存キーと旧設定の読み替え契約、Chat 通知の `threadKey` 導出を追記（v376.95.1） |
| 1.6 | 2026-09-10 | 公開退会申請の方式コードと、承認前／承認時の保存・状態遷移契約を追加 |
| 1.4 | 2026-09-05 | **§3.1 受理する形式と保存する形式**を新設（正規化を伴う項目の規約が全文書に無かったため）|
| 1.3 | 2026-09-04 | 申込ID の採番統一（v376.72）を反映。U-24 を解決済みへ |
| 1.2 | 2026-09-04 | 整合確認（`docs/267` §4）を実施。節番号の参照ずれを修正。admin の action 数を実測（114→118）へ更新。未確定事項を SOW §8 への参照に一本化し、複合インデックスの相互参照を解消 |
| 1.1 | 2026-09-04 | 置かない節とその正本の所在を明記（§9）|
| 1.0 | 2026-09-03 | 初版 |

---

> 本書のデータ規約には `DI-xx` の ID を振らない。**節番号で一意に参照**でき、
> 実装の担保はコード側の機械検査（`test:er-sync` / `test:single-source`）にあるため（`docs/267` §0.2）。

## 1. データの全体像

| 区分 | 数 | 命名 | 役割 |
|---|---|---|---|
| 業務テーブル | 28 | `T_◯◯` | 会員・研修・年会費・請求・ログなど |
| マスタ | 17 | `M_◯◯` | コード値（会員種別・状態など） |
| アーカイブ | 13 | `<元の名前>_archive` | 削除された行の保管先 |
| 合計 | **58 シート** | | |

物理的には **業務用スプレッドシート**と**ログ用スプレッドシート**の 2 ファイルに分かれる（TRD 第1部 §3）。

## 2. キーの規約

### 2.1 主キー

業務テーブルは原則として**先頭列に `◯◯ID` を持ち、それが主キー**である。
例外は `T_システム設定`（`設定キー`）と `T_共有メモ`（`キー`）で、キー文字列そのものが主キーになる。

**行番号を業務上のキーにしてはならない**（並べ替え・削除で変わるため。`AGENTS.md` §4.8 の NG パターン）。

### 2.2 採番方式（現状の実測）

| 対象 | 方式 | 例 |
|---|---|---|
| 会員ID | UUID をハッシュした **1 始まりの 8 桁の数字**（10000000〜99999999・v376.139）。以前は約 1 割が 0 始まりで、保存時に先頭の 0 が消えた。既存の 8 桁未満の 30 件はそのまま（operator 決定・`docs/317` §10.4） | `48315720` |
| 研修ID | `T` ＋ UUID 先頭 8 桁（大文字） | `T3F9A2C10` |
| 申込ID | `AP-` ＋ UUID 先頭 10 桁（大文字）。**採番は `generateTrainingApplyId_` の 1 関数に集約**（v376.72） | `AP-3F9A2C10BD` |
| 規程ID | `REG-` ＋ 連番 3 桁 | `REG-001` |
| 職員ID | `S` ＋ ミリ秒タイムスタンプ | `S1756900000000` |
| その他の多く | UUID そのまま | |

**会員ID だけは衝突しうる**（8 桁に縮めているため）。実装は生成後に既存を確認し、衝突したら 1 回だけ引き直す。

> **v376.72 で採番を統一した**（U-24 は解決済み）。それ以前は同じ `T_研修申込.申込ID` に **3 通りの形式**が
> 入っていた（会員セルフ = `AP-` ＋ 10 桁 ／ 外部申込 = 素の UUID ／ 管理の名簿手動追加 = `AP-` ＋ 8 桁）。
> **既存データは振り直していない**ため、古い 2 形式の ID も引き続き有効である
> （取消・照合はいずれも完全一致で引くため影響しない）。回帰は `npm run test:training-apply-id` が固定する。

### 2.3 外部キー（主要な関連）

| 子 | 親 | 列 |
|---|---|---|
| `T_事業所職員` | `T_会員` | 会員ID |
| `T_認証アカウント` | `T_会員` / `T_事業所職員` | 会員ID・職員ID（会員ID は必ず入る。事業所職員のアカウントは事業所の会員ID ＋ 職員ID） |
| `T_研修申込` | `T_研修` / `T_会員` / `T_事業所職員` / `T_外部申込者` | 研修ID ＋ 申込者区分コードで参照先が決まる |
| `T_研修申込`（照合） | `T_会員` / `T_事業所職員` | 外部申込の `照合会員ID` / `照合職員ID`（BR-21）。**申込者ではなく「会員料金の対象か」の印**。参照先が後で退会・退職しても書き換えない（申込時点の照合結果） |
| `T_年会費納入履歴` | `T_会員` | 会員ID |
| `T_支払い明細` | `T_支払い` / `T_請求` | 支払いID・請求ID |
| `T_役員` / `T_振込口座` / `T_請求` / `T_支払い` | `T_会員` / `T_事業所職員` | 会員ID か 職員ID のどちらか一方（役員まわり 4 表。受取人・請求者は役職者本人） |
| `T_変更申請` | `T_会員` | 会員ID（新規入会は空） |

**参照整合性はデータベースが保証しない**（スプレッドシートのため）。アプリ側で担保する。
関連の全体像は ER 図（自動生成）を見ること。

## 3. 値の規約

| 項目 | 規約 |
|---|---|
| 日時 | **ISO 8601 の文字列**（`new Date().toISOString()`）。タイムゾーンは UTC 表記 |
| 日付 | `YYYY-MM-DD` の文字列。**日付の区切りは日本時間**で解釈する（開始日はその日の 0:00、締切日はその日の 23:59）。Apps Script の実行環境の時刻（America/New_York）や `setHours` で区切らない（2026-11-02・RD BR-22・`src/shared/trainingRules.mjs`） |
| 真偽値 | `true` / `false`（`削除フラグ` `有効フラグ` など） |
| コード値 | **英大文字のスネークケース**（`INDIVIDUAL` `BUSINESS_ADMIN` `WITHDRAWN` など）。表示名は `M_◯◯` 側に持つ |
| 金額 | 数値（円） |
| 空値 | **空文字**。`null` を書き込まない |
| 郵便番号・電話 | 検証パターンは `src/shared/validators.ts` が正本（受理と保存の規則は §3.1）|

**コード値と表示名を 2 か所に書かない**。判定はコード、表示はマスタから引く。

### 3.1 受理する形式と保存する形式（正規化を伴う項目）

**「どの形式を受け付けるか」と「どの形式で保存するか」は別の規約**である。
値そのもの（桁数・文字集合）はコードが正本なので書き写さないが、**この 2 段構えの規約は本書が正本**とする。

| 項目 | 受理する形式 | 保存する形式 | 正規化の実装 |
|---|---|---|---|
| カナ（`セイ` / `メイ` / `フリガナ`） | ひらがな・半角カナ・全角カタカナ（長音・中黒・全角スペースを含む） | **全角カタカナ** | 画面 `src/utils/kanaNormalize.ts` ／ GAS `normalizeAndValidateKana_` |
| 郵便番号 | ハイフンの有無どちらも | **`123-4567`（ハイフンあり）** | `normalizePostalCode()`（`src/shared/validators.ts`）|
| 介護支援専門員番号 | 公開申込は**半角数字 8 桁**。管理画面は **1〜10 桁の英数字**（`HN` / `HS` 等の接頭辞を持つ既存会員があるため緩和） | 入力のまま | 正規化なし |
| 電話番号・FAX | 数字・`+`・ハイフン・括弧・全角長音／マイナスを許容し 6 桁以上 | 入力のまま | 正規化なし |
| メールアドレス | 簡易形式（`x@y.z`）。**到達性は送信結果で判断する** | 入力のまま | 正規化なし |
| 事業所番号 | 半角英数字 10 文字 | 入力のまま | 正規化なし |
| 退会方式 | `FISCAL_YEAR_END` または `IMMEDIATE` | `T_変更申請.申請内容JSON.withdrawalMethod` にコード値で保存 | `submitPublicChangeRequest_` の許可リスト検証 |

**規約**

1. **受理は緩く、保存は 1 つに揃える。** 利用者に表記を強制せず、DB では表記ゆれを持たない
2. **正規化は保存の直前にサーバ側で必ず行う。** 画面側の正規化は表示を合わせるための補助であり、
   それだけに頼らない（`AGENTS.md` §6。実際に v376.73 で入会承認だけがサーバ側正規化を欠いていた）
3. **正規化できない値は保存しない。** カナに漢字・英数字が混じる等、変換しても保存形式にならない値は
   エラーで拒否する。読み取り側も同じ正規化を通すため、保存してしまうと**読み出しで例外になり画面が開かなくなる**
4. **変更する場合**は `src/shared/validators.ts`（画面）と `gas-src/*.gs` の各関数内ローカル定義（サーバ）を
   **同時に**更新する。GAS 側に regex を集約しないのは build pruner の制約による（`AGENTS.md` §3 の正本レジストリ）。
   `npm run test:single-source` が画面側の二重定義を、`npm run test:member-application` が申込経路の検証を固定する
5. **公開退会の方式**は、画面から `submitPublicChangeRequest` へ渡し、変更申請の JSON にのみ保持する。承認前に会員データ・認証状態を変更してはならない。承認時に `FISCAL_YEAR_END` は `WITHDRAWAL_SCHEDULED`、`IMMEDIATE` は `WITHDRAWN` と認証無効化へ遷移させる

## 4. 削除の扱い

3 段階ある。**どれに当たるかをテーブルごとに決めており、混ぜない**。

| 方式 | 対象 | 挙動 |
|---|---|---|
| 論理削除 | ほとんどの業務テーブル | `削除フラグ = true`。行は残る |
| **アーカイブ移動** | 13 テーブル（`ARCHIVE_SOURCE_TABLES`） | `<名前>_archive` へ移し、元から消す。移送先には **アーカイブID / 削除バッチID / アーカイブ日時**の 3 列が加わる |
| 物理削除 | `T_ログイン履歴` | 復元しない。個人の接続元 IP を残さないため |

アーカイブは**会員削除に連動して 13 テーブルを一括で移す**（cascade）。同じ削除操作は同じ削除バッチIDでまとまる。

## 5. 内部インターフェース（画面 ⇄ サーバー）

### 5.1 単一エンドポイント

呼び出しは **`processApiRequest(action, payload)` の 1 本だけ**である。画面は `ApiClient`
（`src/services/api.ts`。メソッド数の正本はコード）越しにしか呼ばず、**`google.script.run` を直接触らない**
（GCP へ移すときに差し替えるため。`AGENTS.md` §4.8）。

### 5.2 応答の形

**必ず JSON 文字列**で返す。形は 2 つだけ。

```
成功: {"success": true,  "data": <任意>}
失敗: {"success": false, "error": "<理由>"}
```

`ApiClient` 側で `success` を見て、false なら例外に変換する。**画面は生の応答を解釈しない**。

### 5.3 認可（境界ごとに受け付ける action が違う）

配信している 3 つのアプリは、**そもそも受け付ける action の一覧が別**である。

| 境界 | 受け付ける action | 認証 |
|---|---|---|
| public | **13**（`PUBLIC_ALLOWED_ACTIONS`・2026-11-29） | なし |
| member | **19**（`MEMBER_ALLOWED_ACTIONS`） | セッショントークン |
| admin | **118**（`ADMIN_ACTION_PERMISSIONS`・2026-09-04 実測）＋ ログイン用 2（`checkAdminBySession`・`refreshAdminBoot`） | Google アカウント ＋ メニュー権限 |

一覧に無い action は `unsupported_action` で落ちる（**許可リスト方式・拒否が既定**）。
**件数は機能追加のたびに増える。正本は上記の定数**であり、`npm run security:split-boundary` と
`npm run test:menu-registry` が逸脱を検出する。

### 5.4 定型のエラー

| `error` | 意味 |
|---|---|
| `unsupported_action` | その境界では受け付けていない |
| `unauthorized` | 管理セッションが無い |
| `insufficient_permission` | メニュー権限が足りない |
| `member_unauthorized` | 会員のセッショントークンが無い |
| `member_session_expired` | セッションが切れた |

上記以外は例外のメッセージがそのまま入る。

### 5.5 なりすまし対策（重要な契約）

会員用の action では、**クライアントが申告した会員ID・職員ID・ログインIDを信用しない**。
サーバーがセッショントークンから解決した値で**上書きしてから**処理に渡す。
他人の ID を送っても他人のデータには届かない。

### 5.6 管理画面の初期データの埋め込み（2026-11-15・TRD §1.3.1・`docs/332` §13）

管理 split の doGet は、閲覧者が管理者なら HTML の先頭に `window.__ADMIN_BOOT__` を差し込む。画面はこれがあれば起動の API を呼ばない。

```
{ v: 1,
  auth: <checkAdminBySession の応答と同じ形（masters を含む）>,
  init: { dashboard, settings, pendingChangeRequestCount } | null,
  initVersion: "<dashboard の世代>:<settings の世代>" | null,
  initBuiltAtMs: <init の完成品のうち古い方の作った時刻> | null,
  initStale: <どちらかに古い印が付いている> }
```

- `init` は `getAdminInitData` を呼べる人（`isActionAllowedForSession_`）で、完成品が両方あるときだけ。件数は `getAdminChangeRequests` を呼べる人だけ（それ以外は `null`）
- 画面は `v` と形を確かめ、合わなければ使わず、今までの API の経路で起動する。値は 1 回だけ取り出して消す
- 埋め込みが無い（管理者でない・完成品が無い・失敗・止めるスイッチ `ADMIN_BOOT_DISABLED`）ときも、今までの経路で動く

**action `refreshAdminBoot`**（管理のログイン用 action・`checkAdminBySession` と同じ区分）

| 項目 | 内容 |
|---|---|
| 入力 | `{ knownInitVersion: string, renderedMs?: number }`（画面が持つ版。無ければ空。`renderedMs` は埋め込みで描くまでの画面の計時で、常時計測のログにだけ使う・0〜600000 の数値以外は捨てる）。それ以外は無視する |
| 処理 | `checkAdminBySession_({ recordLogin: true })` で認証しログイン成功を記録 → マスタ → `getAdminInitData` を呼べる人だけ、完成品 `dashboard`・`settings` を DB の最終更新日時も含めて確かめて必要なら作り直し、定期ジョブの死活を評価する |
| 出力 | `{ auth, init, initVersion, initUnchanged }`。版が `knownInitVersion` と同じなら `init: null`・`initUnchanged: true`（中身を送らない） |
| 失敗 | 画面は 404 にせず、「最新の内容を確認できませんでした」と出す（UI/UX SCR-20） |

### 5.7 公開ポータルの埋め込みと取り直し（2026-11-29・TRD §1.3.1・`docs/332` §14）

公開 split の doGet は、公開プロジェクトの完成品があれば HTML の先頭に `window.__PUBLIC_BOOT__` を差し込む。画面はこれがあれば起動の API を呼ばない。
閲覧者を確かめる処理は無く、全員に同じ中身（今の読み取り API が匿名に返しているものと同じ）。

```
{ v: 1,
  settings: <getPublicPortalSettings の data と同じ形>,
  trainings: <getPublicTrainings の data と同じ形（doGet の時刻で受付中に絞った後）>,
  settingsVersion: "<publicSettings の世代>",
  trainingsVersion: "<絞った後の研修一覧の要約値（SHA-256 の先頭 16 字）>",
  builtAtMs: <2 つの完成品のうち古い方の作った時刻> }
```

- 研修 1 件のキーは `getPublicTrainings` の応答と同じ（申込者数・研修状態コード・項目設定 JSON の生の値は入れない。項目設定で無効の欄は空）
- 規程は公開フラグの行だけ・`updatedBy` なし（`listRegulations_(db, true)`）。マスタは許可した 6 表・コード・名称・順だけ
- 画面は `v` と形を確かめ、合わなければ使わず今までの API の経路で起動する。値は描画の前に 1 回だけ取り出して消す
- 埋め込みが無い（完成品が無い・壊れている・失敗・止めるスイッチ `PUBLIC_BOOT_DISABLED`）ときも、今までの経路で動く
- 今までの経路の `getPublicPortalSettings`・`getPublicTrainings`（公開 split）は、読んだ正本から完成品 `publicSettings`・`publicTrainings` を置く（無い・中身が違うときだけ）。応答の形と中身は変えない。これで最初の訪問の後から埋め込みが始まる（2026-12-01）

**action `refreshPublicBoot`**（公開・読み取りのみ）

| 項目 | 内容 |
|---|---|
| 入力 | `{ knownSettingsVersion: string, knownTrainingsVersion: string, renderedMs?: number }`。版は 64 字以内・英数と `:`・`-` だけ（違えば「知らない版」として扱う）。`renderedMs` は常時計測のログにだけ使う（0〜600000 の数値以外は捨てる）。**それ以外は無視する**（「作り直せ」の指定は受け付けない） |
| 処理 | `T_研修` を毎回読み、候補が完成品と違うときだけ `publicTrainings` を書き直す → その時刻で受付中に絞る。`publicSettings` は TRD §3.2.1 の規則のときだけ作り直す |
| 出力 | `{ settings, settingsVersion, trainings, trainingsVersion }`。版が画面と同じ方は `null`（中身を送らない） |
| 失敗 | 画面は埋め込みのまま表示を続ける。`?t=` の判断を待っているときだけ「研修を確認できませんでした。再読み込みしてください。」（UI/UX SCR-02） |

**action `getPublicTrainingThumbnails`**（公開・読み取りのみ・`docs/338` J4）

| 項目 | 内容 |
|---|---|
| 入力 | なし（何を送っても無視する） |
| 処理 | `T_研修` を 1 回読み、削除でない・受付中・案内状の項目が有効な研修の `案内状サムネイルURL` のサムネイルを読む（1 時間のキャッシュは `getFileThumbnail` と同じ）。上限 20 枚・合計約 4 MB（超えた分は入れない） |
| 出力 | `{ thumbnails: { <案内状サムネイルURL>: <data URL> } }`（読めなかったものはプレースホルダの画像） |
| 画面 | 研修一覧を開いたとき 1 回だけ呼ぶ。応答に無い URL（取り直しで後から増えた研修など）と、まとめ取りが失敗したときだけ 1 枚ずつの `getFileThumbnail` で取る |

## 6. 外部インターフェース

| 相手 | 用途 | 契約 |
|---|---|---|
| **Gmail** | メール送信 | 出口は `deliverMail_` の 1 本だけ。4 段のガードと未解決マージタグの除去を必ず通す。送信元は登録済みエイリアスのみ |
| **Google Drive** | 研修案内 PDF・請求添付・一括メールの添付 | ファイルは URL で参照する。Drive の共有設定に権限制御を依存させない |
| **Cloud Run** | パスワードハッシュ（現在無効） | ID トークンで認証。詳細は TRD 第1部 §5 |

### 6.1 メールのマージタグ

差し込み文字列の**カタログは `src/shared/mailTemplates.ts` が正本**（14 カテゴリ）。
置換は `renderMergeTags_` の 1 本で行い、**解決できなかったタグは送信前に除去する**
（利用者に `{{会員種別}}` のまま届かないようにするため。v376.66/.67 の障害対応）。

### 6.2 CSV 出力（データ出力）

| 項目 | 仕様 |
|---|---|
| 文字コード | **UTF-8（BOM 付き）**。Excel でそのまま開けること |
| 区切り | カンマ。値に `"` 改行 カンマ を含む場合は `"` で囲み `"` を 2 つに重ねる |
| 1 回の上限 | **20,000 行**。超えたら打ち切り、打ち切ったことを画面に出す |
| 出せないもの | `T_認証アカウント` と **そのアーカイブ**（パスワードハッシュを含むため）。ログ・監査系は **MASTER のみ** |
| 記録 | 出力するたびに監査ログへ「誰が・どのテーブルを・何件」を残す |

**CSV の取り込み（インポート）は現在提供しない**（operator 判断・2026-09-03。再開時の対象範囲は台帳 `docs/261` T-07）。

## 7. スキーマを変えるときの手順

**同じターンで**次をすべて行う（`AGENTS.md` §3・§4.6）。

1. `gas-src/01_core_schema.gs` の `テーブル定義` / `マスタ定義` を更新する（**列の正本**）
2. **`DB_SCHEMA_VERSION` を上げる**。これを忘れると**新しいシートが作られず、画面が黙って空になる**（v376.65 で実際に起きた）
3. 必要なら `docs/er-metadata.json` に型・キー・関連を足す
4. `npm run build:docs-portal` で ER 図とテーブル設計書を再生成する
5. `npm run test:er-sync` を通す

## 8. GCP 移行後のデータ表現

Firestore へのマッピング原則（1 シート＝1 コレクション、`◯◯ID` をドキュメント ID、行番号を使わない、
数式を持たない）は **TRD 第2部 §11 が正本**。本書には再掲しない。

本書の規約のうち、**移行後も変えないもの**は次のとおり。

- 主キーの値そのもの（移行で振り直さない）
- コード値（`INDIVIDUAL` などの文字列）
- 日時の ISO 8601 表記
- 削除の 3 方式と、アーカイブの 3 列
- API の応答の形（`success` / `data` / `error`）と、なりすまし対策の契約

## 9. 本書に置かない節と、その正本

テンプレート（`docs/267`）の一部の節は**意図的に置いていない**。正本が別にあり、
書き写すと必ず古くなるため。省略した節と、代わりに見るべき場所は次のとおり。

| 置かない節 | 正本 | 変更したときの手順 |
|---|---|---|
| テーブルごとの列定義（型・NULL・制約） | `gas-src/01_core_schema.gs` の `テーブル定義` / `マスタ定義` | §7 の 5 手順。`docs/portal/tables.html` と ER 図が自動再生成される |
| 個別 API の Request / Response JSON（メソッド数の正本はコード） | `src/services/api.ts` の `ApiClient` 型定義（コンパイラが検査） | 型を直す。応答の形（§5.2）とエラーコード（§5.4）は本書が正本 |
| 入力バリデーションの値（桁数・パターン） | `src/shared/validators.ts` | 値を直す。`npm run test:single-source` が二重定義を検出する |
| 画面ごとの入力フォーム定義 | UI/UX 定義書（画面の構成）＋ 上記 `validators.ts`（規則） | — |
| 公開ポータルの本人確認で使える照合項目 | `src/shared/publicIdentity.ts`（画面）と `gas-src/50_public_portal.gs` の `getPublicIdentityCredentials_`（サーバー） | 両方を直す。`npm run test:public-identity` が食い違いを検出する |
| 公開ポータルから変更できる項目（種別ごと） | `gas-src/50_public_portal.gs` の `PUBLIC_UPDATE_ALLOWLIST_BY_TYPE_` | 表に種別を足す。三項演算子で分岐しない（種別追加時に取りこぼす）|

**この一覧に無い節を黙って省略しない。** 省くときは、ここに理由と正本を追記する。

## 10. 未確定・申し送り

**未確定事項の正本は SOW §8**。本節はそのうち本書に影響するものへの索引である（`docs/267` §4-7）。

| SOW ID | 内容 | 本書での所在 | 対応 |
|---|---|---|---|
| U-24 | **`T_研修申込.申込ID` の採番が 2 通り**（`AP-` と 素の UUID） | §2.2 | 新規採番を片方へ寄せる。既存データは振り直さない |
| U-19 | Firestore の複合インデックス一覧 | §8 | 移行の設計時に確定し、**TRD 第2部 §11.2 へ追記**する（本書には置かない） |
| U-02 | 監査ログ・ログイン履歴の保管期間 | §4 | **現在定めていない**。運用判断 |
| U-23 | 会員IDの 8 桁化を将来も維持するか（衝突の可能性を残す設計） | §2.2 | 移行時に再検討 |

## 11. メール配信状態

`MAIL_DELIVERY_STATE` をメール配送の唯一の正本とする。値は `STOPPED`（停止）、`LIVE`（通常送信）、`REDIRECT`（テスト集約）。
旧 `MAIL_GLOBAL_ENABLED` と `MAIL_DELIVERY_MODE` はロールバック互換のため同期保持するが、新規画面・新規実行判定は参照しない。
既存環境で正本キーが未保存の間だけは旧キーから読み替え、新しい管理画面で保存した時点で正本キーと旧互換キーを同期する。

## 12. Google Chat 通知設定

`T_システム設定` に次を保持する。いずれも管理者設定であり、会員データではない。

| 設定キー | 型 | 既定 | 用途 |
|---|---|---|---|
| `CHAT_MEMBERSHIP_NOTIFICATION_ENABLED` | boolean文字列 | `false` | 全体の安全停止スイッチ |
| `CHAT_MEMBERSHIP_REQUEST_ENABLED` | boolean文字列 | `true` | 受付通知 |
| `CHAT_MEMBERSHIP_FINAL_ENABLED` | boolean文字列 | `true` | 確定通知 |
| `CHAT_MEMBERSHIP_ANOMALY_ENABLED` | boolean文字列 | `true` | 要確認通知 |
| `CHAT_MEMBERSHIP_REQUEST_BODY` | string | 既定本文 | 受付通知テンプレート |
| `CHAT_MEMBERSHIP_FINAL_BODY` | string | 既定本文 | 確定通知テンプレート |
| `CHAT_MEMBERSHIP_ANOMALY_BODY` | string | 既定本文 | 要確認通知テンプレート |

Webhook URL は **この表・DB・API 応答・ログの対象外**であり、各実行環境の Script Properties のみで管理する。
受付・確定を紐付ける `threadKey` は `membership-request-<申請ID>` から実行時に導出し、DBへ保存しない。

## 13. Drive の保存先の設定（2026-11-29・`docs/337`）

`T_システム設定` に次を保持する。値はフォルダの ID で、秘密ではない。

| 設定キー | 置き場 | 開けない・未設定のとき |
|---|---|---|
| `TRAINING_FILE_FOLDER_ID` | 公開用の共有ドライブ内のフォルダ（`協議会基幹システム/<本番｜ステージング>/研修案内状`）。研修案内 PDF とサムネイル | 作らずに止める |
| `LINE_POST_ASSETS_FOLDER_ID` | 公開用の共有ドライブ内のフォルダ（`協議会基幹システム/<本番｜ステージング>/LINE投稿資材`）。公式 LINE 投稿の添付 | 作らずに止める（以前は黙ってマイドライブ直下に作り直した） |
| `CLAIM_ATTACHMENT_FOLDER_ID` | 機密側。**公開用の共有ドライブの中を指していたら止める** | 今どおり（`docs/337` J4 で別途） |
| `BULK_MAIL_AUTO_ATTACH_FOLDER_ID` | 機密側。**公開用の共有ドライブの中を指していたら止める** | 今どおり（自動添付なし） |

研修・LINE の 2 つは、設定画面のボタンが管理 action で標準の場所に設定する（手で ID を入れる欄も研修には残す）。

| action | 境界 | 権限 | payload | 応答 `data` |
|---|---|---|---|---|
| `setupTrainingFileFolder` | admin | 今どおり（`training-manage`） | なし | `{ folderId, folderUrl, location, previousFolderId, unchanged, created }` |
| `setupLinePostAssetsFolder` | admin | `admin-settings`（MASTER／ADMIN） | なし | 同上 |

- `location` は人が読む場所（`【システム】公開データ / 協議会基幹システム / 本番 / 研修案内状` など）、`created` はこの操作で作った段の名前の配列、`unchanged` は値が前と同じで何も書かなかったとき `true`。
- 同じ名前のフォルダが 2 つある・公開ドライブの中に無い・監査ログに前の値を残せない、のいずれでも `success: false` で止め、設定を変えない。
- Drive の URL からファイル ID を取り出す処理の正本は `src/shared/driveFile.mjs`（`extractDriveFileId`・`buildDriveDownloadUrl`）。GAS 側は build が `extractDriveFileId_` として注入する。

## 14. 研修の公開取消と外部申込者の確認（未実装・2026-12-02・`docs/339`）

業務ルールは RD BR-23・BR-24。ここでは**実装の前に決めておく契約**だけを書く。action 名は実装時に確定し、本節を直す。

### 14.1 列の追加（正本は実装時の `テーブル定義`）

| テーブル | 追加する内容 | 値 |
|---|---|---|
| `T_外部申込者` | 同一人物の確認の状態 | 空（確認不要）／確認待ち／別の人として確定。コードは M_ マスタで持つ（直書きしない・`docs/309` §8.4） |
| `T_外部申込者` | 確認の相手（同じメールアドレスの既存の外部申込者ID） | 確認待ちのときだけ |
| `T_研修申込` | **列は足さない**。取消のとき既存の `取消日時` を書き、理由は既存の `備考` に管理者の取消と同じ書式で足す（「本人取消（公開）: 理由」） | 管理者の取消（`cancelRosterEntry_`）は「管理者キャンセル(操作者): 理由」を `備考` に足している。同じ置き場にそろえ、名簿の「取消情報」でそのまま読めるようにする（2026-12-02 ステージングで確認） |

既存の行は空のまま（確認不要・理由なし）として読む。列が無いシートには書かずに止める（fail-closed・BR-18）。

### 14.2 公開 action（匿名）

| 用途 | payload | 応答 `data` |
|---|---|---|
| 取消用メールの送信 | `{ trainingId, email }` | **申込の有無にかかわらず同じ**（`{ accepted: true }`）。メールを送れない設定のときだけ `success: false` と事務局への案内 |
| リンク先の表示 | `{ token }` | `{ training: { id, title, date }, applications: [{ key, name }] }`。`key` は申込ID を出さない使い捨ての参照 |
| リンクでの取消 | `{ token, key, reason }` | `{ canceled: true }` |

- 鍵（`token`）は推測できない乱数で、**1 回限り・有効期限つき**。研修・メールアドレスに結び付けてサーバー側（キャッシュ）にだけ置き、DB に保存しない
- 取消の時点で BR-22（取消を許す研修・当日中）と申込の状態を確かめ直す
- メールアドレスは前後の空白を除き小文字にそろえて照合する
- 送信の回数の上限は、公開申込の送信枠と同じ仕組みで数える
- 公開の許可リスト（`PUBLIC_ALLOWED_ACTIONS`）と機能一覧（`docs/288`）へ登録する。**現行の `cancelTrainingExternal` は同じリリースで外す**

### 14.3 管理 action（確認待ちの回収）

| 用途 | payload | 応答 `data` |
|---|---|---|
| まとめる／別の人として確定 | `{ externalApplicantId, decision: 'MERGE' \| 'SEPARATE' }` | `{ merged: boolean, targetExternalApplicantId }` |

- 権限: その外部申込者の申込がすべて自分の研修にある研修登録者、または管理者以上。満たさなければ止める
- まとめると同じ研修に有効な申込が 2 件になるときは `success: false` で止め、何も書かない
- 記録（いつ・誰が・どの ID からどの ID へ）を残す

### 14.4 メール

取消用のリンクと取消の確認の 2 種を足す。件名・本文は既存の研修受付メールと同じく設定から変えられる形にし、
リンクの欠けた本文では送らない（認証コードのメールと同じ安全ガード）。受付メールの既定本文の「申込IDは取消の際に必要」は同時に直す。

## 15. 操作ID と操作記録（2026-12-19・TRD §3.3 W3・`docs/340` D1・D4・**全機能に適用済み（2026-12-20・ローカル・未リリース）**: 共通部品（段 1）・公式 LINE（§15.5）・変更申請と公開の受付と会員本人の操作（§15.6）・振込口座と請求（§15.7）・会員・職員の管理（§15.8）・年会費・支払い・役員・組織（§15.9）・研修の登録とメール（§15.10）・設定・権限・マスタ・名簿の書式（§15.11）。対象外は各小節に理由を書いた）

二重送信と「応答が届かなかった」を、全機能で同じ形で扱うための契約。会員種別の移行（`docs/316` §6）の形を全機能へ広げる。

### 15.1 対象の操作

| 当てる | 当てない |
|---|---|
| 行を足す操作（申込・登録・依頼の作成・添付の追加など） | 1 行の上書き保存で、同じ内容を 2 回書いても結果が同じもの（設定・マスタ・書式の保存など） |
| 複数の表に書く操作 | 読むだけの action（接頭辞 `PREVIEW_READ_ACTION_PREFIXES`） |
| 状態を進める操作（承認・却下・取消・送信・削除など） | 保守ツール（`_APPLY`・`/dbops` の手順と operator の承認で守る・D5） |

### 15.2 受け渡し

- 画面は操作ごとに操作ID を作り、payload の **`operationId`** で送る（UUID。作り方は会員種別の移行の `newConversionOperationId` を共通部品へ移したもの）。同じ操作の送り直しには同じ操作ID を使う
- サーバーは、対象の action で `operationId` が無いときは受け付けない（fail-closed）。形が UUID でないときも受け付けない
- サーバーは**完了の記録を本体と同じ 1 回の一括書き込み**に入れる（TRD §3.3 W2）。同じ操作ID の完了の記録があれば、本体を実行せずに記録した結果を返す
- 応答の `data` に `operationId` を含める

### 15.3 結果の照会

- 画面は**通信が失敗したとき（`GasTransportError`）だけ**、操作ID で結果を 1 回照会する。照会は読むだけの action（名前は `get` で始める）で、本体を送り直さない
- 見つかれば前の結果で画面を進める。見つからなければ「結果を確認できませんでした（操作ID: …）」と示して止める（記録が見つからないだけでは未実行と断定しない）
- 照会は、記録した境界（public・member・admin）と同じ境界からだけ答える。会員の操作は同じ会員のセッションからだけ答える

### 15.4 操作記録の表（`T_操作記録`）

- 1 操作 1 行。持つもの: 操作ID（主キー）・action・境界・実行者（種類の印つき: `A:` 管理者のログインID・`S:` 職員ID・`M:` 会員ID。公開は空。他の表の ID をそのまま指さないので列名に「ID」を付けない）・結果の要約・実行日時
- **結果の要約に個人情報を入れない**。画面を進めるのに要る ID（申込ID など）と件数・状態だけ
- 列の正本は `テーブル定義['T_操作記録']`（§7 の手順）。保持は **90 日**で、日次ジョブ `dailyWithdrawalPolicyTrigger` が物理削除する（`purgeExpiredOperationRecords_` → `takeRowsByMatch_`。実行日時が読めない行は消さない）
- 部品: サーバーは `gas-src/06_core_operation.gs`（`normalizeOperationId_`・`runRecordedOperation_`・`getOperationResult_`・`operationActorOf_`）、画面は `src/shared/operationOutcome.ts`（`submitWithOutcomeCheck`・`createSubmitGuard`）と `src/shared/useSubmitGuard.ts`。照会の action は `getOperationResult`（3 境界）。検査: `npm run test:operation-record`・`test:operation-outcome`
- 会員種別の移行は、今の `T_人物統合ログ` の完了記録を当面使い続ける（移すかは段 5 で決める）

### 15.5 適用済みの action（公式 LINE・2026-12-19・`docs/340` §8）

| action | `operationId` | 結果の要約（`結果JSON`） | 応答 `data` |
|---|---|---|---|
| `saveLinePostRequest`（`id` なし＝新規） | **必須** | `{ id, status }` | `{ item, id, status, operationId, alreadyApplied, notification? }`。`notification` は「投稿依頼をする」で新しく書いたときだけ |
| `saveLinePostRequest`（`id` あり＝下書きの編集） | 使わない（1 行の上書き・§15.1 の対象外） | 記録しない | `{ item, id }` |
| `transitionLinePostRequest` | **必須** | `{ id, status }` | `{ id, status, operationId, alreadyApplied, item?, notification? }`。同じ操作ID の 2 回目（`alreadyApplied: true`）は `item` と `notification` を返さず、通知メールも送らない |
| `deleteLinePostRequest` | **必須** | `{ ok, id }` | `{ ok, id, operationId, alreadyApplied }` |
| `uploadLinePostAttachment` | 使わない（DB に書かない。Drive のファイルと 1 回の書き込みにできない） | — | 今どおり |
| `setupLinePostAssetsFolder` | 使わない（2 回押しても同じフォルダ・値が変わらなければ書かない） | — | 今どおり（§13） |

- 3 本とも、表 `T_LINE投稿依頼` に定義の列が欠けている・同じ投稿依頼ID が 2 行ある・該当が無い・削除済み、のどれでも書かずに止める
- 画面は通信が失敗したときだけ `getOperationResult` で照会し、見つかれば `結果JSON` で進める（新規の照会で戻ったときは `item` が無い。一覧を読み直して見せる）

### 15.6 適用済みの action（変更申請・公開の受付・会員本人の操作・2026-12-19〜20・`docs/340` §9.5）

| action | `operationId` | 結果の要約（`結果JSON`） | 応答 `data` |
|---|---|---|---|
| `rejectAdminChangeRequest` | **必須** | `{ success, requestId }` | `{ success, requestId, operationId, alreadyApplied }`。同じ操作ID の 2 回目（`alreadyApplied: true`）は却下メールを送らない。却下メールを送れなかったときは `mailFailed: true` を足す（却下は済んでいる・TRD §3.3 W5） |
| `approveAdminChangeRequest`（申請種別が退会 `WITHDRAWAL`。即時・年度末の両方） | **必須** | `{ success, requestId, result: { withdrawalMethod, withdrawnDate }, warnings: [], memberMailHeld: false }` | 結果の要約に `operationId`・`alreadyApplied` を足したもの。同じ操作ID の 2 回目（`alreadyApplied: true`）は監査ログ・メール・Chat をもう一度出さない。書けた後のメールを送れなかったときは `mailFailed: true`、監査ログを書けなかったときは `auditLogFailed: true` を足す（承認は済んでいる・TRD §3.3 W5・§3.3 の別のスプレッドシートの表） |
| `approveAdminChangeRequest`（申請種別が職員の除籍 `STAFF_REMOVE`・職員の追加 `STAFF_ADD`。2026-12-20） | **必須** | 除籍: `{ success, requestId, result: { staffRemoved, staffRemoveSkipped }, warnings, memberMailHeld }`。追加: `{ success, requestId, result: { staffAdded, staffAddSkipped }, warnings, memberMailHeld }`。`warnings` は反映できなかった内容があるときだけ件数だけの 1 行（氏名を入れない）、`memberMailHeld` はそのとき `true` | 結果の要約に `operationId`・`alreadyApplied` を足したもの。新しく書いたときだけ、`warnings` を職員の氏名つきの詳しい内容（書けた後の案内メールを送れなかったことを含む）に、`memberMailHeld` をそれに合わせた値に置き換える。同じ操作ID の 2 回目（`alreadyApplied: true`）は記録した要約を返し、案内メール・承認メール・Chat をもう一度出さない。承認メールを送れなかったときは `mailFailed: true` を足す。以前の `result.staffAddResults`（職員ごとの職員ID・ログインID）は返さない（画面は使っていない） |
| `approveAdminChangeRequest`（申請種別が入会 `MEMBER_APPLICATION`。2026-12-20） | **必須** | `{ success, requestId, result: { created: true, memberId, staffCount }, warnings: [], memberMailHeld: false }`。`staffCount` は事業所会員で作った職員の人数（個人・賛助は 0）。**ログインID・初期パスワード・氏名・メールアドレスを入れない** | 結果の要約に `operationId`・`alreadyApplied` を足したもの。新しく書いたときだけ、`result` に書けた後の認証情報メールの数（`emailsSent`・`emailsSuppressed`）を足し、認証情報メールか承認メールを送れなかったときは `mailFailed: true` を足す（承認は済んでいる・TRD §3.3 W5）。同じ操作ID の 2 回目（`alreadyApplied: true`）は記録した要約を返し、認証情報メール・承認メール・Chat をもう一度出さない。以前の `result.loginId`・`result.staffCredentials`（職員ごとの氏名・ログインID・メールアドレス）・`result.transitionSummary` は返さない（画面は使っていない） |
| `approveAdminChangeRequest`（申請種別が情報変更 `MEMBER_UPDATE`。2026-12-20） | **必須** | `{ success, requestId, result: { memberUpdated, loginIdChanged, staffAdded, staffAddSkipped, staffRemoved, staffRemoveSkipped, staffUpdateCount, staffUpdateSkipped, staffLoginIdChanges, staffEmailNotifications }, warnings, memberMailHeld }`。`result` は真偽と件数だけ（氏名・メールアドレス・ログインID・番号を入れない）。`warnings` は反映できなかった内容があるときだけ件数だけの 1 行、`memberMailHeld` はそのとき `true` | 結果の要約に `operationId`・`alreadyApplied` を足したもの。新しく書いたときだけ、`warnings` を詳しい内容（書けた後の職員追加の案内メールを送れなかったことを含む）に、`memberMailHeld` をそれに合わせた値に置き換える。同じ操作ID の 2 回目（`alreadyApplied: true`）は記録した要約を返し、メール・Chat・監査ログをもう一度出さない。書けた後のメール（会員情報変更の確認・ログインID 変更・承認）を送れなかったときは `mailFailed: true`、監査ログを書けなかったときは `auditLogFailed: true` を足す（承認は済んでいる・TRD §3.3 W5）。以前の `result.staffAddResults` は返さない（画面は使っていない） |
| `approveAdminChangeRequest`（上の 5 つ以外の申請種別） | — | 記録しない | 書かずに `{ success: false, error: 'この申請種別は承認できません（…）' }` で断る（2026-12-20。以前は何も反映せずに `APPROVED` にしていた。公開の受付が作る申請種別は上の 5 つだけ） |
| `submitMemberApplication`（公開の入会申込・2026-12-20） | **必須** | `{ queued: true, success: true, requestId }` | 結果の要約に `operationId`・`alreadyApplied` を足したもの。同じ操作ID の 2 回目（`alreadyApplied: true`）は申請の行を足さず、受付メール・Chat をもう一度出さない。受付メールを送れなかったとき（設定の文面が無いなど）は `mailFailed: true` を足す（受付は済んでいる） |
| `submitPublicChangeRequest`（公開の会員情報の変更申請・退会申請・2026-12-20） | **必須** | `{ success: true, requestId }` | 同上。入力の誤り・本人確認の期限切れなどで断るときは、今までどおり何も書かずに `{ success: false, error }` を返す（`operationId` の確認は入力の確認の後。無い・形が違うときも `{ success: false, error }`） |
| `withdrawSelf`（会員マイページの退会申請＝年度末退会の予約・2026-12-20） | **必須** | `{ scheduled: true, memberId, withdrawnDate }` | 結果の要約に `operationId`・`alreadyApplied` を足したもの。同じ操作ID の 2 回目は、会員がもう退会予約済みでも「既に退会申請済みです」と断らずに最初の結果を返し、Chat をもう一度出さない。別の操作ID で 2 回目を送ると、今までどおり「既に退会申請済みです」で断る |
| `updateMemberSelf`（会員マイページの会員情報・職員情報の保存・2026-12-20） | **必須** | `{ updated: true, memberId }` | 同上（2 回目は書かず、Chat をもう一度出さない）。同じ職員ID が 2 回入った保存は何も書かずに断る（以前は後の値が勝っていた） |

- 却下は、申請の行の差分セル（申請状態コード・処理日時・処理者メールアドレス・処理備考・更新日時）と操作記録を 1 回の一括書き込みで書く。これらの列が `T_変更申請` に無いときは書かずに止める
- 退会の承認は、会員の行（`saveMemberCore_` が保存するときと同じ値。会員状態・退会日・即時退会では退会処理日と削除フラグ・更新日時など、元の行との差分セル）、即時退会ではその会員の認証アカウント全部の有効フラグ（`false`）と更新日時、申請の行の差分セル（申請状態コード `APPROVED`・処理日時・処理者メールアドレス・処理備考・更新日時）、操作記録を 1 回の一括書き込みで書く。会員の検証（`validateMemberPayload_` ほか）に通らない・表や列が無いときは書かずに止める
- 職員の除籍の承認は、申請の職員（氏名と介護支援専門員番号で在籍職員を 1 人に特定できたもの）ごとに、職員の行（職員状態コード `LEFT`・退会日・職員権限コード `STAFF`・更新日時の差分セル）とその職員の認証アカウントの有効フラグ（`false`）・更新日時、申請の行の差分セル、操作記録を 1 回の一括書き込みで書く（`removeStaffFromOffice_` と `disableAuthAccountsByStaffId_` に書き込み計画を渡し、管理画面の除籍と同じ値）。特定できなかった職員は書かずに `warnings` に入れる（今どおり）。代表者が対象に含まれる・同じ職員を 2 回除籍しようとする・表や列が無いときは書かずに止める。役員の自動退任は今どおり行わない（管理画面の除籍と同じ）
- 職員の追加の承認は、申請の職員ごとに、職員の行（`T_事業所職員` の追加）と認証アカウントの行（`T_認証アカウント` の追加。ログインID は介護支援専門員番号から採番し、同じ申請で先に採番したものとも重ねない）、申請の行の差分セル、操作記録を 1 回の一括書き込みで書く（`addApprovedStaffMember_` と `ensureStaffAuthAccount_` に書き込み計画を渡す）。職員数の上限を超える・介護支援専門員番号が既存の会員・職員と重なる申請は、今どおり何も書かずに断る。1 人ずつの検証（必須項目・上限・番号の重なり。同じ申請で先に追加する職員との重なりを含む）に通らない職員は書かずに `warnings` に入れる（今どおり）。職員ID は同じ申請の中で重ねない。案内メール（職員本人・代表者）は書けた後・鍵の外で、ログイン用アカウントまで予約できた職員にだけ送る
- 入会の承認は、会員の行（`T_会員` の追加）、事業所会員では申込の職員ごとに職員の行（`T_事業所職員` の追加）と認証アカウントの行、個人・賛助会員では会員の認証アカウントの行（`T_認証アカウント` の追加）、申請の行の差分セル、操作記録を 1 回の一括書き込みで書く（`createMemberApplicationDirectLocked_` に書き込み計画を渡し、以前と同じ検証・同じ値。行はシートの見出しの順に並べる）。会員種別・発送方法・郵送先区分がマスタに無い・介護支援専門員番号や事業所番号が既存の会員・職員と重なる・職員の必須項目や代表者の人数・職員数の上限に合わない・表や列が無いときは、何も書かずに止める（以前と同じ文面）。ログインID は介護支援専門員番号から採番し（賛助会員で番号が無ければ 9 で始まる 9 桁）、同じ申請で先に採番したものとも重ねない。職員ID も同じ申請の中で重ねない。**一括書き込みが拒否されたら会員は作られず、申請は審査待ちのまま**なので、承認し直しても会員は 2 人にならない。書けた後に承認し直すと「すでに処理済み」で断る
- 入会の承認の初期パスワードは、一括書き込みの計画の中で作ってハッシュだけを認証アカウントの行に入れる。平文は鍵を手放して書けた後に送る認証情報メール（個人・賛助は `CREDENTIAL_EMAIL`、事業所は代表者 `BIZ_REP_EMAIL`・職員 `BIZ_STAFF_EMAIL`。送るかどうかは今どおり設定が決める）にだけ使い、操作記録・応答・ログに出さない。書き込みの結果が不明で止まったとき・同じ操作ID の 2 回目は認証情報メールを送らない（平文は残らないので、届いていなければ管理画面の資格情報発行で出し直す）
- 情報変更の承認（2026-12-20）は、次を計画に積み、申請の行の差分セル・操作記録と 1 回の一括書き込みで書く。順番は以前と同じ（会員 → 会員のログインID → 職員の追加 → 除籍 → 情報変更）
  - 会員の行: 許可リスト（`publicUpdateAllowlistFor_`）を通した空でない項目だけを `updateMember_` → `saveMemberCore_` に計画つきで渡す（管理画面の保存と同じ検証・同じ値の差分セル）。**会員の検証に通らないときは何も書かずに止める**（以前も会員を最初に書いていたので、止まると何も書かれていなかった）
  - 会員のログインID: 個人会員で介護支援専門員番号を変えたら会員の認証アカウントのログインID を番号から採番し（使われていれば先頭に数字）、事業所会員で事業所番号を変えたらログインID を事業所番号にする（`updateAuthAccountLoginId_` に計画を渡す）。事業所番号が別のアカウントと重なるときは書かず、書けた後に Chat（`LOGIN_ID_COLLISION`）で知らせる（今どおり・承認メールは止めない）
  - 職員の追加・除籍: 職員の追加・除籍の承認と同じ（`applyApprovedStaffAdds_`・`changeRequestRemoveStaff_` に計画を渡す）。職員数の上限・番号の重なり・代表者の除籍は今どおり何も書かずに断る
  - 職員の情報変更: 申請の職員ごとに、職員の行（姓・名・セイ・メイ・氏名・フリガナ・メールアドレス・介護支援専門員番号・更新日時の差分セル。`updateStaff_` に計画を渡し、管理画面の職員の保存と同じ検証・同じ値）と、番号が変わったときはその職員の認証アカウントのログインID（`syncStaffLoginIdToCmNumber_` に計画を渡す）
- 情報変更の承認で**反映できない職員の項目は、書く前（計画の段階）に見つけて飛ばし**、`warnings` で知らせて残りを書く（以前と同じ「一部を反映しない」動き）。対象: 在籍の職員として見つからない（同じ申請で除籍する職員を含む）・同じ職員が 2 回書かれた 2 回目・保護対象の番号（8 桁の数字でない番号）の変更・`updateStaff_` の検証に通らない・職員のログインID を同じ申請の中でもう変えた認証アカウント（事業所番号への変更と重なったときなど）。飛ばしたものは 1 セルも計画に積まない。**書き込みそのものは全部か無しか**（一括書き込みが拒否されたら会員・職員・認証・申請のどれも変わらず、申請は審査待ちのまま）。以前は 1 人ずつその場で書き、途中で止まると「一部の職員だけ変わって申請は審査待ち」が残った
- 情報変更の承認では職員の権限・状態を変えない（申請に無い）。`updateStaff_` は計画つきでは権限・状態の変更を受け付けない（旧代表者の降格・認証の停止と復旧・役員の自動退任 `autoRetireOfficerByStaffId_` は計画に積まない）。役員の自動退任は管理画面で職員を退職にしたときだけ今どおりその場で行う
- 同じ申請の中で採番・変更したログインID は、後の採番で重ねない（計画の中の行はまだシートに無いので、計画が持つ一覧で数える）。同じ申請の中で手放したログインID は、その申請の中では使わない（先頭に数字を付けた ID になる）
- 情報変更の承認が書けた後（鍵の外・新しく書いたときだけ）: キャッシュの消去 → 監査ログ（`saveMemberCore_` の監査の項目。情報変更の許可リストには会員状態・日付が無いので通常は書く項目が無い）→ 事業所番号の重なりの Chat → 職員追加の案内メール → 職員のログインID 変更・連絡先変更のメール → 反映できなかった内容が無ければ会員情報変更の確認メール → 会員のログインID 変更のメール（ログインID が変わったとき）→ 反映できなかった内容が無ければ承認メール → Chat の確定通知（と要確認）
- 入会の承認は監査ログを書かない（以前と同じ）
- 職員の除籍・追加の承認は、今も監査ログを書かない（管理画面の除籍・承認の職員追加と同じ。足すかは段 5 で決める）
- 退会の承認の監査ログ（会員状態・退会日などの変わった項目・操作 `ADMIN_EDIT`）は一括書き込みが済んでから書く。書けなかったら Chat の要確認（`ANOMALY`）で知らせ、承認は取り消さない
- 承認・却下は同じ鍵（`withChangeRequestDecisionLock_`）で 1 件ずつ処理する。鍵は承認・却下の関数の中で取る（承認は `approveChangeRequestWithLock_`）。却下メールと、承認（全申請種別）のキャッシュの消去・監査ログ・メール・Chat は鍵を手放してから行う
- 断るとき（申請ID が無い・申請が見つからない・すでに処理済み・鍵が取れない）は、今までどおり `success: false` と `error` で返す。処理済みの申請は、別の操作ID なら「すでに処理済み」で断り、同じ操作ID なら前の結果を返す
- 公開の受付 2 本（2026-12-20）: 受付中か・会員種別・連絡先・送信回数の上限（`consumePublicSubmissionQuota_`）・入力の確認は今までどおりの順で行い、その後に `operationId` を確かめる。送信回数の上限は同じ操作ID の送り直しでも数える（研修の公開申込と同じ）。鍵（スクリプトの鍵）の中で操作記録を確かめ、`T_変更申請` の行（申請状態 `PENDING`）と操作記録を 1 回の一括書き込みで書く。入会申込の `申請内容JSON.applicationPayload` に `operationId` は入れない。受付メール（`sendApplicationReceiptMail_`）と Chat の受付通知は鍵を手放して書けた後に、新しく書いたときだけ出す。以前は鍵が無く、申請の行を書いてすぐ同じ流れでメールを送っていた（応答が届かずに送り直すと申請が 2 件になり、受付メールの文面の設定が無いと行は残ったまま失敗を返していた）
- 会員本人の退会申請（2026-12-20）: パスワードの再確認は鍵の前（今までどおり）。鍵の中で操作記録を確かめ、会員の状態・代表者（事業所会員）を確かめて、会員の行の差分セル（会員状態コード `WITHDRAWAL_SCHEDULED`・退会日・更新日時）と操作記録を 1 回の一括書き込みで書く。以前は行全体をその場で上書きしていた。キャッシュの消去と Chat の確定通知は鍵を手放して書けた後に、新しく書いたときだけ
- 会員本人の情報変更（2026-12-20）: 鍵の中で操作記録を確かめ、本人の照合・職員の権限による許可リスト・職員の扱い（今までどおり）を通して、会員の行（`saveMemberCore_` と同じ検証・同じ値の差分セル）と、事業所会員の職員の行（`syncBusinessStaffRows_` と同じ値。既存の行は差分セル、新しい職員は行の追加、送られなかった職員は除籍の印）と、操作記録を 1 回の一括書き込みで書く。以前は会員の行と職員の行を 1 行ずつその場で書き、途中で止まると一部だけ保存されていた。監査ログは今までどおり書かない（会員本人の操作は管理者の監査の項目を変えない）。キャッシュの消去と Chat の確定通知は鍵を手放して書けた後に、新しく書いたときだけ
- 会員本人の退会申請の取消（`cancelWithdrawalSelf`）は §15.8（2026-12-20）。振込口座・請求は §15.7

### 15.7 適用済みの action（振込口座・活動報告と経費請求・2026-12-20・`docs/340` §10）

10 本とも **`operationId` 必須**。応答 `data` は結果の要約に `operationId`・`alreadyApplied` を足したもの。同じ操作ID の 2 回目（`alreadyApplied: true`）は書かず、キャッシュの消去・Drive の操作もしない。

| action（境界） | 結果の要約（`結果JSON`） | 応答 `data` に足すもの |
|---|---|---|
| `saveMyBankAccount`（member）・`saveAdminBankAccount`（admin） | `{ accountId, created }`。**口座番号・金融機関・支店・名義・備考を入れない** | — |
| `deleteAdminBankAccount`（admin） | `{ deleted: true, accountId }` | — |
| `submitClaim`（member。新規と申請中の編集の両方） | `{ claimId, created }`（金額・内容・添付を入れない） | — |
| `deleteMyClaim`（member）・`adminDeleteClaim`（admin） | `{ deleted: true, claimId }` | — |
| `approveClaim`（admin） | `{ approved: true, claimId }` | — |
| `rejectClaim`（admin） | `{ rejected: true, claimId }`（却下理由を入れない） | — |
| `uploadClaimAttachment`（member） | `{ fileId, mimeType, uploadedAt, claimId }`（`claimId` は請求の保存前なら空。**ファイル名・URL を入れない**） | `name`・`url`（Drive のファイルから作る）。公開の設定に失敗したら `sharingFailed: true` |
| `removeClaimAttachment`（member） | `{ removed: true, fileId }` | ゴミ箱へ移せなかったら `fileTrashFailed: true` |

- 口座: その人（会員ID か職員ID。役員まわりの人物の規則 `officerPersonRef_`）の削除されていない口座が無ければ行を足し、あれば差分セルを書く。書く列（口座ID・会員ID・職員ID・金融機関名・金融機関コード・支店名・支店コード・口座種別・口座番号・口座名義カナ・備考・削除フラグ・作成日時・更新日時）が `T_振込口座` に無いときは書かずに止める。会員の保存は現役役員でなければ断る（今どおり）
- 請求: 書く列（請求ID・会員ID・職員ID・役職コード・組織コード・種別コード・請求金額・活動日・活動内容・添付ファイルURL・請求状態・削除フラグ・更新日時、承認・却下では承認者メール・承認日時・却下理由）が `T_請求` に無い・同じ請求ID が 2 行あるときは書かずに止め、要確認通知（`ANOMALY`）に出す。`請求種別`・`業務分類コード`・`単価`・`数量` は列があるときだけ書く（今どおり）
- 状態の確認（役員か・本人の請求か・申請中か・支払い済みでないか・添付が請求のフォルダのファイルか）は計画の中で行う。断るときは今までどおり例外の文面で返す（何も書かない）
- 添付のアップロード: ファイルは確認がすべて済んでから**非公開で**作り、請求の行の添付の列（請求の保存前は操作記録だけ）を 1 回で書き、鍵を手放して書けた後に「リンクを知っている全員が見られる」にする。書く前に止まった・一括書き込みが拒否されたときはファイルをゴミ箱へ移す。結果が不明なときはファイルを消さず、操作ID とファイルID だけを要確認通知で知らせる。同じ操作ID の 2 回目は新しく作らず、記録したファイルを返して公開の設定を確かめ直す
- 添付の削除: この請求の添付一覧にあるファイルだけを対象にし（今どおり）、行から外して書けた後・鍵の外でゴミ箱へ移す（以前は書く前に移していた）
- 画面は通信が失敗したときだけ `getOperationResult` で照会する（会員は同じ会員のセッションで）。アップロードを照会で戻したときは記録にファイル名・URL が無いので、選んだファイルの名前で表示し、リンクは一覧を読み直すまで開けない

### 15.8 適用済みの action（会員・職員の管理と会員本人の退会の取消・2026-12-20・`docs/340` §11）

8 本とも **`operationId` 必須**。応答 `data` は結果の要約に `operationId`・`alreadyApplied` を足したもの。同じ操作ID の 2 回目（`alreadyApplied: true`）は書かず、キャッシュの消去・監査ログ・Chat も出さない。別の操作ID で処理済みの対象に送ると、今までどおりの文面で断る（「既に退会済みです」など）。

| action（境界） | 結果の要約（`結果JSON`） | 応答 `data` に足すもの |
|---|---|---|
| `updateMember`（admin） | `{ updated: true, memberId }` | 監査ログを書けなかったら `auditLogFailed: true` |
| `updateStaff`（admin） | `{ updated: true, staffId, memberId, status, role }`（`status`・`role` は保存後の職員状態コード・職員権限コード） | — |
| `updatePersonsBatch`（admin） | `{ updatedCount }`（**以前の配列から変えた**。画面は読んでいない） | 監査ログを書けなかったら `auditLogFailed: true` |
| `removeStaffFromOffice`（admin） | `{ removed: true, memberId, staffId, withdrawnDate }` | — |
| `withdrawMember`（admin） | `{ withdrawn: true, memberId, withdrawnDate }` | — |
| `scheduleWithdrawMember`（admin） | `{ scheduled: true, memberId, withdrawnDate }` | — |
| `cancelScheduledWithdraw`（admin） | `{ cancelled: true, memberId }` | — |
| `cancelWithdrawalSelf`（member） | `{ canceled: true, memberId }` | — |

- 結果の要約に氏名・メールアドレス・介護支援専門員番号・ログインID を入れない（ID・状態コード・日付・件数だけ）
- `updateMember`: 会員の行（`saveMemberCore_` と同じ検証・同じ値の差分セル）と、職員を送ったときは事業所会員の職員の行（`syncBusinessStaffRows_` と同じ値。既存の行は差分セル・新しい職員は行の追加・送られなかった職員は除籍の印）と、操作記録を 1 回の一括書き込みで書く。同じ職員ID が 2 回入った保存は何も書かずに断る（以前は後の値が勝った）。監査ログ（会員状態・入会日・退会日・退会処理日・ステータスメモの変わった項目）と Chat の確定通知は鍵を手放して書けた後
- `updateStaff`: 本人の職員の行（同じ検証・同じ値の差分セル）、代表者にしたときは同じ事業所の旧代表者の職員権限コード `ADMIN`、職員状態を `LEFT` にしたときはその職員の認証アカウントの停止と現職の役員の退任日（`T_役員`）、在籍に戻したときは認証アカウントの復旧、操作記録を 1 回の一括書き込みで書く。確認（在籍職員が自分のみの代表者の降格・除籍など）に落ちたら何も書かない（以前は旧代表者の降格を先に書いていた）
- `updatePersonsBatch`: 全員分（最大 100 件）の会員の行・職員の行と、退会（会員）・退職（職員）にした人の認証アカウントの停止、操作記録を 1 回の一括書き込みで書く。1 人でも確認に落ちたら何も書かずに「N 件目を保存できませんでした: …（どの行も保存していません）」で断る（以前は「それより前の N 件は保存済みです」）。同じ人が 2 回入った保存も断る
- `withdrawMember`: 会員の行（会員状態 `WITHDRAWN`・退会日・削除フラグ（`midYearWithdrawal`）・更新日時の差分セル）とその会員の認証アカウント全部の停止を 1 回で書く。`scheduleWithdrawMember`・`cancelScheduledWithdraw` は会員の行（会員状態・退会日・更新日時）だけ
- `cancelWithdrawalSelf`: パスワードの再確認は鍵の前（今までどおり）。会員が退会予定か・事業所会員は代表者かを鍵の中で確かめ、会員の行（会員状態 `ACTIVE`・退会日を空・更新日時）と操作記録を 1 回で書く
- 画面は通信が失敗したときだけ `getOperationResult` で照会する（会員は同じ会員のセッションで）。送り直しには同じ操作ID を使う（内容か対象が同じ間）

操作ID を当てない action（`docs/340` §11.3・§11.4）:

| action | 扱い |
|---|---|
| `executeDeleteMember`（admin） | 操作ID を使わない（行の移動と別のスプレッドシートの削除を含み、1 回の一括書き込みにできない。2 回目は対象が無く書く前に断る）。応答は今どおり。対象の確かめから行の移動までを管理プロジェクトのスクリプトの鍵の中で行う（2026-12-20 operator 判断） |
| `adminResetMemberPassword`（admin） | 操作ID を使わない（結果の新しいパスワードを記録できない）。鍵の中で認証アカウントの行の差分セルを 1 回の一括書き込みで書く（記録なし）。応答は今どおり `{ loginId, newPassword, resetAt }`（平文は応答だけ） |
| `adminUnlockMemberAccount`・`adminIssueMemberCredential`（admin） | 操作ID を使わない（上書き／鍵の中の 1 人 1 件の確認で 2 行にならない）。応答は今どおり。監査ログは鍵の外 |

### 15.9 適用済みの action（年会費・支払い・役員・組織・2026-12-20・`docs/340` §12）

境界はすべて admin。操作ID を当てたものは **`operationId` 必須**で、応答 `data` は結果の要約に `operationId`・`alreadyApplied` を足したもの。同じ操作ID の 2 回目（`alreadyApplied: true`）は書かず、キャッシュの消去・監査ログもしない。

| action | `operationId` | 結果の要約（`結果JSON`） | 応答 `data` に足すもの |
|---|---|---|---|
| `saveAnnualFeeRecord` | **必須** | `{ id, memberId, year, status, confirmedDate, amount, created }`（**備考を入れない**） | 新しく書いたときは今までと同じ年会費の行（`displayName`・`note`・`updatedAt` など）。2 回目・照会は要約だけ（画面は備考を送った値で補う） |
| `saveAnnualFeeRecordsBatch` | **必須** | `{ savedCount, withdrawnCount, withdrawnMemberIds }`（会員ID と件数だけ） | 新しく書いたときは `savedRecords`（今までと同じ行の配列）。退会の監査ログを書けなかったら `auditLogFailed: true` |
| `savePayment` | **必須** | `{ paymentId, lineCount, paidClaimCount }`（**金額・口座・摘要を入れない**） | 新しく書いたときは `totalAmount` |
| `deletePayment` | **必須** | `{ deleted: true, paymentId, revertedClaimCount }` | — |
| `assignOfficer` | **必須** | `{ officerId }` | — |
| `resignOfficer` | **必須** | `{ resigned: true, officerId, resignationDate }` | — |
| `updateOfficerLinkage` | **必須** | `{ updated: true, officerId, counts }`（`counts` は表ごとの付け替えた行の数） | — |
| `deleteOrganization`・`deleteOfficerRole`・`deletePaymentType`・`deleteWorkCategory` | **必須** | `{ deleted: true, organizationCode }`・`{ deleted: true, roleCode }`・`{ deleted: true, typeCode }`・`{ deleted: true, categoryCode }` | — |
| `updateOfficerRecord` | 使わない（編集フォームの値で 1 行を上書き・§15.1 の対象外） | 記録しない | 今どおり `{ updated, officerId }` |
| `saveOrganization`・`saveOfficerRole`・`savePaymentType`・`saveWorkCategory` | 使わない（マスタの保存・コードで探して無ければ足し、あれば上書き。鍵の中なので 2 回届いても行は 1 つ・§15.1 の対象外） | 記録しない | 今どおり `{ organizationCode }` などに `created` を足す |

- 年会費の 1 件: 年会費の行（`T_年会費納入履歴`。無ければ追加・あれば差分セル）・更新履歴の行（`T_年会費更新履歴`・操作種別 `CREATE`／`UPDATE`）・操作記録を 1 回の一括書き込みで書く
- 年会費の一括: 全件を確かめてから、年会費の行・更新履歴（退会は操作種別 `WITHDRAW`）・前年度末退会の会員の行（`updateMember_` に計画を渡す。会員状態 `WITHDRAWN`・退会日は前年度末・退会処理日は今日）・その会員の認証アカウントの有効フラグ（`false`）・操作記録を 1 回で書く。1 件でも確かめに通らない（会員が無い・対象年度の年会費の対象外・同じ会員と年度が 2 回・同じ会員の退会が 2 回）ときは何も書かない。退会の監査ログは書けた後に書き、書けなければ Chat の要確認（`ANOMALY`）で知らせる（保存は取り消さない・TRD §3.3）
- 支払いの登録: 支払いの行（`T_支払い`）・明細の行（`T_支払い明細`）・明細の請求の状態（`T_請求` の `請求状態` を `支払い済み`）・操作記録を 1 回で書く。明細の請求は、1 行だけあり・削除されておらず・`承認済み` で・受取人と同じ役員のものでなければ何も書かずに断る。同じ請求が 2 明細に入っていても断る。合計金額と明細の合計が違えば断る（今どおり）
- 支払いの削除: 支払いの行と、その明細の行の削除フラグ・更新日時、明細の請求のうち今 `支払い済み` のものを `承認済み` に戻す差分セル、操作記録を 1 回で書く
- 役員の退任: 退任済みの行は「この役員はすでに退任しています」で断る。退任日を省いたら今日（日本時間）
- 紐づけの変更: 役員まわり 4 表（`T_役員`・`T_振込口座`・`T_請求`・`T_支払い`）のその人の行の会員ID・職員ID・更新日時を、操作記録と 1 回で書く
- マスタ（`M_組織マスタ`・`M_役職マスタ`・`M_支払い種別マスタ`・`M_業務分類`）: 保存は削除済みのコードを「このコードは削除済みのため使えません。別のコードを指定してください。」で断る。削除は削除済み・無いものを「削除対象の…が見つかりません」で断る。使われていないかの確認は今どおり
- 書く列が表に無い・同じ ID（同じ会員と年度・同じ支払いID・同じ請求ID・同じ役員ID・同じコード）の行が 2 行あるときは、1 セルも書かずに止め、要確認通知（`ANOMALY`）に出す
- 画面は通信が失敗したときだけ `getOperationResult` で照会する。操作ID は `api.ts` が内容ごとに持つ（同じ内容の送り直しは同じ操作ID・受け付けられたら新しく）

### 15.10 適用済みの action（研修の登録・メールの送信・メールの書式・2026-12-20・`docs/340` §13）

応答 `data` は今までの形に `operationId`・`alreadyApplied` を足したもの（操作ID を当てた action だけ）。同じ操作ID の 2 回目（`alreadyApplied: true`）は書かず、メールを送らず、キャッシュの消去・Drive の操作もしない。

| action（すべて admin） | `operationId` | 結果の要約（`結果JSON`） | 応答 `data` |
|---|---|---|---|
| `saveTraining`（`id` なし＝新規） | **必須** | `{ trainingId, created: true }` | 今どおり（研修の内容と受付の状態）に `operationId`・`alreadyApplied`。2 回目は記録した研修ID で同じ形を返す |
| `saveTraining`（`id` あり＝変更） | 使わない（1 行の上書き・§15.1 の対象外） | 記録しない | 今どおり |
| `softDeleteTraining` | **必須** | `{ trainingId, applicantCount, deleted: true, alreadyDeleted? }` | 同じものに `operationId`・`alreadyApplied` |
| `restoreTraining` | **必須** | `{ trainingId, restored: true, alreadyActive? }` | 同上 |
| `uploadTrainingFile`・`setupTrainingFileFolder` | 使わない（DB に書かない・§15.5 の LINE と同じ） | — | 今どおり |
| `regenerateThumbnailForTraining` | 使わない（1 行の上書き） | — | 今どおり。書けたか確かめられなかったときは `thumbnailGenerationStatus: 'failed'`・`reason: 'write_unknown'` |
| `generateTrainingEmail` | 使わない（DB に書かない） | — | 今どおり |
| `sendTrainingMail` | **必須** | 送る前: `{ status: 'SENDING', total, trainingId, notFound }`。送り終えたら `{ status: 'DONE' \| 'PARTIAL', total, sent, suppressed, failed, unsent, trainingId, notFound }`（件数だけ。**宛先・氏名・件名・本文を入れない**） | `{ sent, suppressed, suppressedReason, notFound, errors, unsent, unsentNames, retryKeys, status, operationId, alreadyApplied, resultRecordFailed? }`。`retryKeys` は申込ID |
| `sendBulkMemberMail` | **必須** | 同上（`trainingId`・`notFound` の代わりに `excluded`。送り終えたら `deliveryMode` も） | 今どおり（`sent`・`total`・`errors`・`autoAttachMissed`・`logId`・`deliveryMode`・`suppressedCount`・`excludedCount`）に `unsent`・`unsentNames`・`retryKeys`（宛先キー）・`status`・`operationId`・`alreadyApplied`・`resultRecordFailed?`。`logId` は操作ID と同じ |
| `sendTrainingReminder` | `dryRun: false` のときだけ**必須**（下見は読むだけ） | `sendTrainingMail` と同じ形（`notFound` なし） | 今どおりに `failedCount`・`errors`・`status`・`unsent`・`operationId`・`alreadyApplied`・`resultRecordFailed?`（1 通の失敗で止めず、残りを送る） |
| `saveMailTemplate`・`saveCredentialEmailTemplate`（`id` なし＝新規） | **必須** | `{ id, created: true, savedAt }`（件名・本文を入れない） | 今どおり（書式の内容）に `operationId`・`alreadyApplied` |
| 同（`id` あり＝変更） | 使わない（1 行の上書き） | 記録しない | 今どおり |
| `deleteMailTemplate`・`deleteCredentialEmailTemplate` | **必須** | `{ deletedId }` | 同じものに `operationId`・`alreadyApplied` |
| `saveBulkMailTemplate`（`id` なし＝新規） | **必須** | `{ id, created: true, savedAt }` | 今どおり（`{ id, name, subject, body, savedAt }`）に `operationId`・`alreadyApplied` |
| 同（`id` あり＝変更） | 使わない（同じ id の上書き） | 記録しない | 今どおり |
| `deleteBulkMailTemplate` | **必須** | `{ deletedId }` | 同じものに `operationId`・`alreadyApplied` |

- メールの送信: 送る前の記録（`SENDING`）を鍵の中で書き、メールは鍵の外で送る。処理の開始から 4 分 30 秒を過ぎたら残りを送らず（`unsent`・`status: 'PARTIAL'`）、記録を件数で書き直す。照会（`getOperationResult`）で `status: 'SENDING'` が返ったら、送信の途中で結果が分からなくなった印で、同じ内容を送り直さない
- 研修の表は、`研修ID`・`研修名`・`開催日`・`研修状態コード`・`削除フラグ`・`更新日時` の列が無い・同じ研修ID が 2 行あるときは書かずに止め、要確認通知（`ANOMALY`）に出す。`開催日` は日時、`開催終了時刻` は時刻のセルとして書く（以前の `setValues` と同じ型）
- 研修の変更は差分セルだけを書き、`申込者数` は書かない（公開・会員の申込が同じ間に書いた数を戻さない）
- 一括メールの書式は `T_システム設定` の `BULK_MAIL_TEMPLATES` の 1 行だけを書く（設定の表の全行を書き戻さない）。書けた後に設定のキャッシュを捨てる
- 画面は操作ID を当てた action で通信が失敗したときだけ `getOperationResult` で照会する

### 15.11 適用済みの action（設定・権限・マスタ・名簿の書式・2026-12-20・`docs/340` §14）

記録つきの action は **`operationId` 必須**。応答 `data` は結果の要約に `operationId`・`alreadyApplied` を足したもの（同じ操作ID の 2 回目は書かず、キャッシュの消去・監査ログもしない）。記録なしの action は応答の形を変えていない。

| action（すべて admin） | `operationId` | 結果の要約（`結果JSON`） | 応答 `data` に足すもの |
|---|---|---|---|
| `saveAdminPermission`（`id` なし＝新規） | **必須** | `{ saved: true, id }`（**Google メールを入れない**） | — |
| `saveAdminPermission`（`id` あり） | 使わない（1 行の上書き・ID 指定の作成も 2 回目は同じ行） | 記録しない | 今どおり `{ saved, id }` |
| `deleteAdminPermission` | **必須** | `{ deleted: true, id }` | — |
| `saveRole`（`roleId` なし＝新規） | **必須** | `{ saved: true, roleId, isNew: true }` | 監査ログを書けなければ `auditLogFailed: true` |
| `saveRole`（`roleId` あり） | 使わない | 記録しない | 今どおり。`auditLogFailed` は同上 |
| `deleteRole` | **必須** | `{ deleted: true, roleId }` | 同上 |
| `duplicateRole` | **必須** | `{ saved: true, roleId, isNew: true }`（新しいロール） | 同上 |
| `saveScreenTextTemplate`（`id` なし＝新規） | **必須** | `{ id, created: true }`（**名前・本文を入れない**） | `templates`（保存後の一覧。2 回目は読み直した一覧） |
| `saveScreenTextTemplate`（`id` あり） | 使わない | 記録しない | 今どおり `{ id, updated, templates }` |
| `deleteScreenTextTemplate` | **必須** | `{ id, deleted: true }` | `templates` |
| `saveRegulation`（`id` なし＝新規） | **必須** | `{ items: [{ id, op: 'create', version: 1 }] }`（題名・本文を入れない） | 応答は今どおり `{ id, version, created }`。照会で戻ったときは記録の `{ items }`（画面からは呼んでいない） |
| `saveRegulation`（`id` あり） | 使わない（同じ内容なら版数も上がらない） | 記録しない | 今どおり |
| `deleteRegulation` | **必須** | `{ id, deleted: true }` | — |
| `saveRegulationsBatch` | **必須** | `{ items: [{ id, op, version?, versionBumped? }] }`（題名・本文を入れない） | 応答は今どおり `{ applied, items }`。照会で戻ったときは記録の `{ items }` だけ（画面は応答を使わず一覧を読み直す） |
| `duplicateRosterTemplateV2` | **必須** | `{ ok: true, id }`（新しい書式の ID だけ。一覧・書式の中身を入れない） | `templates`（2 回目は読み直した一覧） |
| `updateSystemSettings`・`saveSharedMemo`・`saveRosterTemplateV2`・`deleteRosterTemplateV2` | 使わない（キーごと・1 行・1 セルの上書きで 2 回書いても同じ。共有メモは版の確かめで 2 回目を「競合」として止める。書式の ID は画面が作る） | 記録しない | 今どおり |
| `exportTableCsv`・`generateMailingListExcel` | 使わない（読み取り。DB に書かない） | — | 今どおり |

- 書き方: 鍵の中で表を 1 回だけ読み、確かめてから、本体（と記録）を Sheets API の 1 回の一括書き込みで書く（TRD §3.3 W2）。記録なしの action も同じ 1 回の一括書き込み（`commitUnrecordedWrite_`。結果が不明なら「保存できたかを確認できませんでした」で止める）
- 書く列が表に無いときは書かずに止め、要確認通知（`ANOMALY`）に出す。管理者権限・規程で同じ ID の行が 2 行あるときも書かずに止める
- `updateSystemSettings` は `M_会員種別`（年会費）と `T_システム設定`（既存のキーの更新と無いキーの追加）を 1 回で書く。Script Properties（フォルダ ID・後方互換の 2 値）とキャッシュの消去は書けた後・鍵の外。応答の設定は書いた後の値（表を読み直さない）
- 応答に入る一覧（`templates`）は、書く計画に使った表から作る（一括書き込みの後に SpreadsheetApp で読み直さない）
- 監査ログ（`T_監査ログ`）を書くのはロールの 4 種の操作・管理者権限の追加・変更・削除（`ADMIN_PERMISSION_CREATE`／`UPDATE`／`DELETE`・2026-12-20 operator 判断）・CSV の出力・宛名リストの出力（`EXPORT_MAILING_LIST`・件数と条件だけ）。ロールは書けた後・鍵の外で 1 回にまとめて書き、失敗しても保存は取り消さない（TRD §3.3 W2 の例外）。管理者権限も同じ（書けなければ応答に `auditLogFailed: true`・要確認通知）。宛名リストの出力は書けなくてもファイルは渡し、応答に `auditLogFailed: true`
- 画面は通信が失敗したときだけ `getOperationResult` で照会する。照会で戻ったとき記録に一覧が無い action（定型文・書式の複製）は、画面の部品（`api.ts`）が一覧を読み直して返す
