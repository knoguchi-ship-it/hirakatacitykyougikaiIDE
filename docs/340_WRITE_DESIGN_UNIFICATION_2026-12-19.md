# 340. 書き込みの設計原則の統一（全機能）（2026-12-19）

枚方市介護支援専門員連絡協議会 会員システム
版数: 1.0 ／ 作成: 2026-12-19 ／ 状態: **設計・仕様書へ反映済み・D1〜D6 決定済み（2026-12-19 operator「推奨通り」）・E1〜E4 決定済み（同日 operator「推奨通り」）・段 1・段 3（公式 LINE）・段 4 の 1 回目（承認のメールの順番・却下・送信中の画面）〜6 回目（公開の受付 2 本・会員本人の退会申請と情報変更）はローカルで実装済み（未リリース）**

> **本書の位置づけ**: 書き込みの設計原則を、公開ポータル・会員マイページ・管理画面の**全機能**で統一するための経緯・現状の事実・棚卸し・進め方。
> **原則そのものの正本は TRD §3.3（W1〜W8）**、画面の送信中の扱いは UI/UX 定義書 §7「送信中の操作」。本書には原則の条文を再掲しない。

## 1. 背景

2026-12-19、ステージングで研修の公開申込を確かめた（`docs/338` 付録 A §4 の #4）。そこで次が見つかった。

- 「申込する」は送信中に押せなくなるが、判定が再描画頼みで、再描画の前の 2 回押しを止められない。**「戻る」は送信中も押せる**
- 申込に操作ID（冪等キー）が無い。応答が届かず再送すると「既に申込済みです」と返り、**申込ID を失う**
- 外部申込者・申込・申込者数を別々に書く。途中で失敗すると**外部申込者だけが残る**。「受付の準備中」の確認が外部申込者を書いた後にある
- 鍵を持ったまま受付メールを送ろうとする
- **申込の送信が 12.2 秒**（開発者ツールと同じ情報で計測。サーバーの処理待ちが 12.2 秒・接続 0 秒・応答 176 バイト）

operator の指摘（2026-12-19）: **ここまで改修した機能と未改修の機能で、設計思想が大きく違う。研修だけでなく LINE など改修前の機能も含め、公開ポータル・管理画面のすべてで統一する。まず文書から。**

## 2. 現状の事実（コードで確かめた・2026-12-19）

### 2.1 改修済みの側にある原則

| 原則 | 出どころ | 実装 |
|---|---|---|
| 確かめてから書く・書く計画・1 回の一括書き込み | `docs/316` §2・§4・§5 | `createSheetWriteTx_`・`txUpdateRow_`・`txAppend_`・`txCommit_`（`gas-src/02_core_data.gs`） |
| 操作ID・完了の記録・結果の照会 | `docs/316` §6 | `src/shared/memberConversionOutcome.ts`・`confirmConversionAppliedViaApi_`・`getMemberConversionResult` |
| 外への作用は DB の後 | `docs/316` §4 の 5 | 会員種別の移行 |
| データ異常の要確認通知 | `docs/316` §5 | `notifyMembershipChatSafely_` の `ANOMALY` |
| 画面の初期表示は完成品・書き込みの最下層で古い印 | `docs/325`・`328`・`332` | `markSnapshotStale_` ほか |

### 2.2 全体への適用状況

- 書き込みをしうる action（読み取りの接頭辞 `PREVIEW_READ_ACTION_PREFIXES` で始まらないもの）は **公開 8・会員 14・管理 84 の計 106 本**（`gas-src/10_api_entry.gs` の 3 つの登録簿から機械的に抽出。読み取りしかしないものも含みうる）
- **一括書き込み（`txCommit_`）を使うのは 1 か所だけ**（会員種別の移行 `convertMemberType`・`gas-src/30_members.gs`）
- **操作ID を使うのも会員種別の移行だけ**
- 研修の書き込み 9 関数は、どちらも使っていない。公開の取消 `cancelTrainingExternal_` と、名簿の追加・ゲスト追加・取消・更新は**鍵も使っていない**（申込だけが鍵を使う）

### 2.3 統一の前提になる制約（新しく分かったこと）

1. **Sheets API を呼ぶ `sheetsApiBatchUpdate_` が保守ツールのファイル（`gas-src/90_ops_maintenance.gs`）にあり、公開・会員の生成物に入っていない。** 一括書き込みを全機能で使うには、共通の層へ移す必要がある。公開・会員の OAuth の範囲（`spreadsheets`・`script.external_request`）は既にあり、範囲を広げる必要はない（2026-12-19 に 3 つの `appsscript.json` を確認）
2. **スクリプトの鍵（`LockService.getScriptLock`）はプロジェクトごとに別。** 公開・会員・管理のプロジェクトからの書き込みは互いに待ち合わせない（`docs/316` §2 の 1 にも記載）。研修の定員のように**3 つのプロジェクトから数が動くもの**は、鍵だけでは定員を守れない（D2）
3. **Sheets API で書いた直後は、同じ実行の SpreadsheetApp が古い内容を返す**（`docs/316` §5・`docs/317` P0 で実測）。書き込みの後で読む今の作り（申込者数の更新など）は、そのまま一括書き込みへ移せない

## 3. 統一の方針

- 原則は **TRD §3.3（W1〜W8）を正本**とし、全 action・定期ジョブに当てる。新しく作る機能は最初から従う。既存の機能は §5 の順で直す
- **部品は 1 つ**: 一括書き込み・操作ID・結果の照会・送信中の画面の扱いを共通部品にし、機能ごとに作り直さない（`AGENTS.md` L2.1 の単一情報源のレジストリに登録する）
- 直すたびに、その機能の**検査を先に書き、直す前のコードで落ちる**ことを確かめる（`AGENTS.md` L3.1 のテストの 3 通り）

## 4. 棚卸し（書き込みの action を領域ごとに）

状態の凡例: **済** = W1〜W3 を満たす ／ **未** = 一括書き込みも操作ID も使っていない（2.2 の事実から確定） ／ W4〜W8 の個別の状況は、直す段で 1 本ずつ確かめる（**未調査**）。

| 領域 | action（公開・会員・管理） | 状態 |
|---|---|---|
| 会員種別の移行 | `convertMemberType` | **済**（W1〜W3。W4・W5 は未調査） |
| 研修（申込・取消・名簿） | 公開 `applyTrainingExternal`・`cancelTrainingExternal` ／ 会員 `applyTraining`・`cancelTraining` ／ 管理 `addRosterEntry`・`addGuestRosterEntry`・`cancelRosterEntry`・`updateRosterEntry`・`saveAttendance`・`saveAttendanceBatch` | 未 |
| 研修（登録・ファイル・メール） | `saveTraining`・`softDeleteTraining`・`restoreTraining`・`uploadTrainingFile`・`regenerateThumbnailForTraining`・`setupTrainingFileFolder`・`sendTrainingReminder`・`sendTrainingMail`・`generateTrainingEmail` | 未 |
| 公式 LINE | `saveLinePostRequest`・`uploadLinePostAttachment`・`transitionLinePostRequest`・`deleteLinePostRequest`・`setupLinePostAssetsFolder` | **済（段 3・2026-12-19・ローカル・未リリース）**。action ごとの判断は §8 |
| 入会・変更申請 | 公開 `submitMemberApplication`・`submitPublicChangeRequest`・`sendPublicOtp`・`verifyPublicOtp`・`verifyMemberIdentityForPublic` ／ 管理 `approveAdminChangeRequest`・`rejectAdminChangeRequest` | **済（段 4・2026-12-19〜20・ローカル・未リリース）**: 承認・却下・公開の受付 2 本。OTP・本人確認の 3 本はシートに書かない（§9.1） |
| 会員本人の操作 | 会員 `memberLogin`・`requestPasswordReset`・`completePasswordReset`・`changePassword`・`updateMemberSelf`・`withdrawSelf`・`cancelWithdrawalSelf`・`saveMyBankAccount`・`submitClaim`・`deleteMyClaim`・`uploadClaimAttachment`・`removeClaimAttachment` | 一部済（段 4 の 6 回目・2026-12-20・ローカル・未リリース）: `updateMemberSelf`・`withdrawSelf`。ログイン・パスワードの 4 本は対象外（§9.2）。残りは未 |
| 会員・職員の管理 | `updateMember`・`updateStaff`・`updatePersonsBatch`・`removeStaffFromOffice`・`withdrawMember`・`scheduleWithdrawMember`・`cancelScheduledWithdraw`・`executeDeleteMember`・`adminResetMemberPassword`・`adminUnlockMemberAccount`・`adminIssueMemberCredential` | 未 |
| 年会費・請求・支払い | `saveAnnualFeeRecord`・`saveAnnualFeeRecordsBatch`・`savePayment`・`deletePayment`・`approveClaim`・`rejectClaim`・`adminDeleteClaim`・`saveAdminBankAccount`・`deleteAdminBankAccount` | 未 |
| 役員・組織 | `assignOfficer`・`resignOfficer`・`updateOfficerLinkage`・`updateOfficerRecord`・`saveOrganization`・`deleteOrganization`・`saveOfficerRole`・`deleteOfficerRole` | 未 |
| メール | `sendBulkMemberMail`・`saveMailTemplate`・`deleteMailTemplate`・`saveBulkMailTemplate`・`deleteBulkMailTemplate`・`saveCredentialEmailTemplate`・`deleteCredentialEmailTemplate` | 未 |
| 設定・権限・マスタ | `updateSystemSettings`・`saveScreenTextTemplate`・`deleteScreenTextTemplate`・`saveAdminPermission`・`deleteAdminPermission`・`saveRole`・`deleteRole`・`duplicateRole`・`savePaymentType`・`deletePaymentType`・`saveWorkCategory`・`deleteWorkCategory`・`saveRegulation`・`saveRegulationsBatch`・`deleteRegulation`・`saveSharedMemo` | 未 |
| 名簿の書式・出力 | `saveRosterTemplateV2`・`deleteRosterTemplateV2`・`duplicateRosterTemplateV2`・`exportTableCsv`・`generateMailingListExcel` | 未（出力は読み取りのみの可能性・未調査） |
| 保守・移行 | `repairDuplicateStaffRecords`・`repairTrainingApplicationApplicantIds`・`repairMemberCareManagerDuplicates`・`backupMigrationTargets`・`seedDemoData` | 対象外の候補（D5） |
| 公開の表示 | `refreshPublicBoot` | 完成品の書き込みだけ（`docs/332` §14）。W2・W3 の対象外の候補 |

定期ジョブ（時間トリガー）は `scripts/menu-registry.mjs` と別の登録になっているため、直す段で一覧にする（未調査）。

## 5. 進め方（案）

| 段 | 中身 | 備考 |
|---|---|---|
| 0 | 仕様書に原則を書く（TRD §3.3・UI/UX §7）。本書 | **本書と同時に反映済み** |
| 1 | 共通部品: `sheetsApiBatchUpdate_` を共通の層へ移す・操作ID の記録と照会を機能に依らない形にする（D1）・送信中の画面の共通部品（W4） | **済（2026-12-19・ローカル・未リリース）**。`T_操作記録`・`gas-src/06_core_operation.gs`・`getOperationResult`（3 境界）・`src/shared/operationOutcome.ts`・`useSubmitGuard.ts`・90 日の削除（日次ジョブ）。公開の `callApi` も通信の失敗を `GasTransportError` にした。会員種別の移行は同じ部品を使う形に寄せた。**本番に出すときはスキーマ整備（`T_操作記録` の作成）が要る** |
| 2 | 研修の申込・取消・名簿（定員が絡む書き込み） | 1 本目の募集（`docs/338`）の前に要る。D2 の決定が前提。**公開の申込・取消は済（2026-12-19・ローカル・未リリース）**: 読むのは 1 回（`getRowsAsObjectsBatch_`）、外部申込者・申込・申込者数・操作記録を 1 回の一括書き込み、受付メールとキャッシュの消去は鍵の外、毎回の区分の補正をやめた、同じ人の 2 件目を受け付ける（BR-23 v2.8）、取消はメールの大文字小文字を問わず取消日時も残す、画面は `useSubmitGuard`（送信・「戻る」・入力欄を止める）と `submitWithOutcomeCheck`。所要時間の内訳を実行ログに出す（`[applyTrainingExternal] ms`）。検査 `test:training-apply-external`。**会員の申込・取消も済（同日）**: `runMemberTrainingWrite_`（操作ID・本人はセッションから・読むのは 1 回・1 回の一括書き込み）。会員の経路は同じ人の重複を今まで通り作らない。画面は `api.applyTraining`／`cancelTraining` が `submitWithOutcomeCheck`、`TrainingApply.tsx` が `useSubmitGuard`（送信中は「閉じる」「戻る」も止める）。**名簿も済（同日）**: 会員の追加・ゲストの追加・取消は `runRosterWrite_`（鍵・操作ID・読むのは 1 回・1 回の一括書き込み。断るときの `{ error }` は以前と同じ）。取消は申込中だけ（以前は取消済みでも取消日時と備考を書き足していた）。ゲストの外部申込者の解決は公開の申込と同じ `txResolveExternalApplicant_`。出欠の一括は 1 回読んで 1 回の一括書き込み（以前は 1 件ごとに全行を読み直し、途中の失敗で一部だけ保存された）。出欠 1 件と事務局メモは 1 行の上書きなので対象外（§15.1）。画面は `TrainingRoster.tsx` の 3 画面が `useSubmitGuard`。**職員の画面も済（同日）**: `StaffTrainingView`（申込・取消。送信中は閉じない）・`MemberForm`（研修の申込）も `useSubmitGuard`。**残り**: D2（プロジェクトをまたぐ定員）、ステージングでの確認 |
| 3 | 公式 LINE | operator 指定（2026-12-19）。**済（2026-12-19・ローカル・未リリース）**。判断は §8 |
| 4 | 入会・変更申請・会員本人の操作（公開・会員の書き込み） | 外から届く書き込み。二重送信が起きやすい。設計と決定は §9（E1〜E4 決定済み）。**1 回目〜6 回目は済（2026-12-19〜20・ローカル・未リリース）**: §9.5。残りは会員本人の退会の取消・振込口座・立替の請求 |
| 5 | 会員・職員の管理・年会費・請求・役員 | 複数表に書くものから |
| 6 | 設定・権限・マスタ・メールの書式 | 1 行の上書き保存が多く、W3 の対象外になるものが多い見込み |

段ごとに「仕様書 → 検査（直す前に落ちる）→ 実装 → ステージングで再テスト」。

## 6. 決めたこと（2026-12-19 operator: 推奨どおり）

反映先: D1・D4 はデータ・IF 定義書 §15、D3 は RD BR-23（v2.8）、D2 は段 2 で実測してから TRD §3.3 W7 に書く。

| No | 事項 | 決定（AI の推奨を採用） |
|---|---|---|
| D1 | 操作ID の完了記録の置き場所。今は会員種別の移行だけが `T_人物統合ログ` に書いている | 新しい表 `T_操作記録`（操作ID・action・結果の要約・日時）を 1 つ作り、全機能が同じ一括書き込みで書く。保持期間を決める（例: 90 日で物理削除） |
| D2 | 定員の守り方。鍵はプロジェクトごとに別で、公開・会員・管理からの申込・取消・名簿の追加は互いに並ばない | 書いた後に Sheets API で数え直し、定員を超えていたら**その申込だけを取り消して「満員」と返す**（補償）。または、定員の数に影響する書き込みをすべて 1 つのプロジェクト経由にする。どちらも実測してから決める。**採用: 補償方式**（鍵を持つ間の実測 2.4〜5 秒を受けて。TRD §3.3 W7） |
| D3 | 同じ人が別のブラウザ・別のセッションから同じ研修に申し込んだとき。operator（2026-12-19）: 意図して送るもので、会員登録も無いので止められない | 二重送信の防止は操作ID（W3）だけで行い、BR-23 の「同じ研修・同じ外部申込者は断る」を外すかを決める（RD の変更） |
| D4 | W3（操作ID）を当てる範囲 | 「行を足す操作」「複数の表に書く操作」「状態を進める操作（承認・取消など）」は必須。1 行の上書き保存で、2 回書いても結果が同じものは対象外 |
| D5 | 保守ツール（`_APPLY`）と移行の action に当てるか | 対象外。保守ツールは `/dbops` の手順と operator の承認で守る |
| D6 | 段 2 以降の順番 | §5 の順 |

## 7. 未確認・推測

- 12.2 秒の内訳（関数の中に時間の記録が無い）。表の全件読みの回数（申込 1 件で 6〜7 回）はコードを読んだ推測
- **公開の研修申込の内訳を実測（2026-12-19・ステージング・2 件・ミリ秒）**: 画面で押してから返るまで 8,765／7,151。サーバーの申込の処理の中は 6,904／5,127 で、内訳は
  受付中の確認 705／616・入力の確認と回数の上限 165／143・鍵の待ち 97／103・表 5 つの読み込み 1,382／1,771・操作記録の照会 257／248・計画 367／341・一括書き込み 917／379・
  キャッシュの消去 157／189・受付メール 2,852／1,333。**鍵を持っている間は約 2.4〜3.0 秒**（D2 の判断材料）。残りの約 2 秒は処理の外（呼び出しの往復と起動）。
  縮める候補（推測）: 受付メールを応答の後へ回す・表の読み込みを Sheets API の 1 回にまとめる・受付中の確認の設定をキャッシュする
- **設定の読み込みを 1 回にした後の再測（同日・3 件）**: 画面で 12,029／10,794／9,504、処理の中 9,456／8,343／6,948。受付中の確認 801／1,302／1,063・読み込み 3,098／3,415／2,072・
  受付メール 2,576／895／1,886。**読み込み（コードは変えていない）が前回の 1.4〜1.8 秒から 2.1〜3.4 秒にぶれており、Google 側の揺れが改善より大きい**。
  設定の写しによる短縮は、この揺れの中では確かめられなかった（読み込みの回数は減っている）。効く手は「API の呼び出しの回数を減らす」こと（1 回の呼び出しが 0.3〜0.7 秒）。
  鍵を持っている間はこの 3 件で約 3.4〜5.0 秒（D2 の判断材料）
- **4 表を 1 回の通信で読み、D2 の数え直しを入れた後（2026-12-20・3 件）**: 画面で 7,772／8,295／8,214、処理の中 5,899／6,050／6,070。読み込み 686／1,605／1,347・
  計画 846／1,061／872・数え直し（D2）463／357／201・受付メール 1,208／721／913・受付中の確認 1,253／769／797・操作記録の照会 428／484／426。
  前回より画面で 1〜4 秒短い（揺れの中）。次に縮められる候補（推測）: 計画の中の見出しの読み込み（SpreadsheetApp で表ごと）・操作記録の全件読み・受付メール（案 1）
- **見出しと操作記録も同じ 1 回の通信で読んだ後（2026-12-20・3 件）**: 画面で **5,255／6,385／6,102**、処理の中 3,741／4,078／4,177。計画 6／2／7（前回 846〜1,061）・
  操作記録の照会 0／1／0（前回 426〜484）・読み込み 621／1,003／1,267・一括書き込み 653／364／490・数え直し 169／180／207・受付メール 958／836／876・受付中の確認 822／649／784。
  **最初の 12.2 秒から約半分**。鍵を持っている間は約 1.3〜2.1 秒。残る大きいものは受付メール（約 0.9 秒・案 1）と受付中の確認（約 0.7 秒）
- D2 の補償方式で、数え直しの間に別の申込が入る場合の扱い
- 106 本のうち、実際には読み取りしかしない action の数
- 定期ジョブの一覧
- 段 3（LINE）: 投稿済みの削除をサーバーでも止めるか・添付の使われないファイルの片付け（§8）。ステージング・本番では未確認

## 8. 段 3: 公式 LINE の判断（2026-12-19）

対象は `gas-src/61_line_post.gs` の書き込み 5 本と、画面 `LinePostConsole.tsx`・`LinePostEditorModal.tsx`・`PublicAssetFolderSetup.tsx`。
直す前の事実: どれも一括書き込みと操作ID を使わず、行の更新は `updateRowByKey_`（1 セルずつ `setValue`）。保存・状態の変更・削除のたびに `T_LINE投稿依頼` を 2〜3 回全件読む。管理権限のある人の削除は、該当の行が無くても黙って成功を返す。削除済みの依頼も状態を変えられる。スクリプトの鍵は使っていない。送信中の判定は再描画頼みで、編集の「キャンセル」は送信中も押せる。

| action | 操作ID（W3） | 一括書き込み（W2） | 外への作用（W5） | 画面（W4） |
|---|---|---|---|---|
| `saveLinePostRequest`（新規） | **当てる**。行を足す操作（§15.1）。2 回届くと依頼が 2 件になる | 依頼の行と操作記録を 1 回で書く | 通知メール（「投稿依頼をする」のとき）は書き込みが済んでから送る。鍵は無い | 編集モーダル全体を止める |
| `saveLinePostRequest`（下書きの編集） | **当てない**。作成中の 1 行の上書きで、2 回書いても結果が同じ（§15.1 の対象外） | 差分セルだけを 1 回で書く（記録なし）。結果が不明なら「確かめてからもう一度」 | なし | 同上 |
| `transitionLinePostRequest` | **当てる**。状態を進める操作（依頼・投稿済み・取り下げ）。依頼の 2 回目は通知メールが 2 通になる | 状態の行と操作記録を 1 回で書く | 依頼の通知メールは書き込みの後。同じ操作ID の 2 回目は送らない | 一覧のボタンを止める |
| `deleteLinePostRequest` | **当てる**。状態を進める操作（削除・§15.1） | 削除フラグの行と操作記録を 1 回で書く | なし | 一覧のボタンを止める |
| `uploadLinePostAttachment` | **当てない**。DB に書かない（Drive にファイルを作るだけ）。記録を DB に書いても Drive と 1 回で書けないので、二重を防げない | 対象外（DB に書かない） | Drive の操作そのもの。依頼の保存とは別の操作で、保存より前に行う（添付の URL を依頼に書くため） | 編集モーダル全体を止める |
| `setupLinePostAssetsFolder` | **当てない**。名前で探して無い段だけ作るので、2 回押しても同じフォルダになる。値が変わらなければ何も書かない | 対象外。監査ログ（ログ用の別のスプレッドシート）→ 設定の 1 行、の順を変えない（前の値を残せなければ保存しない・`docs/337`）。別のスプレッドシートは 1 回の書き込みにまとめられない | Drive のフォルダは設定に保存する値そのものなので、保存より前に作る | ボタンを止める（研修と共通の部品） |

あわせて直したこと（W1・W8）:
- 表 `T_LINE投稿依頼` は 1 回だけ読み、行番号と元の値を持って書く。定義の列が欠けていたら 1 セルも書かずに止める。同じ投稿依頼ID が 2 行あれば止める
- 該当が無い・削除済みの依頼は、編集・状態の変更・削除のどれでも止める（以前は管理権限の削除が黙って成功し、削除済みも状態を変えられた）
- 保存の応答は書いた行から作り、書いた後に表を読み直さない（W2）。通知メールの前に読むのは設定（`T_システム設定`）だけで、この操作では書かない表

残したこと（判断が要る・§7 に追記）:
- 投稿済みの依頼の削除: 画面は出さないが、サーバーは止めていない（今の動きのまま）
- 添付のアップロードで応答が届かず、もう一度上げると、使われないファイルが公開フォルダに残りうる（W3 の対象外にしたため）

## 9. 段 4 の設計: 入会・変更申請・会員本人の操作（2026-12-19・**E1〜E4 決定済み（同日 operator「推奨通り」）・1 回目と 2 回目（退会の承認）・3 回目（職員の除籍・追加の承認）・4 回目（入会の承認）・5 回目（情報変更の承認）は実装済み（§9.5）。**承認の作り直し（E1）は完了**。6 回目（公開の受付 2 本・会員本人の退会申請と情報変更）も実装済み。会員本人の退会の取消・振込口座・立替の請求は未**）

### 9.1 直す前の事実（コードを読んで確かめた）

| action | 実体 | 今の書き込み |
|---|---|---|
| 公開 `submitMemberApplication` | `enqueueMemberApplicationChangeRequest_` | 鍵なし。`T_変更申請` に 1 行（`appendRowsByHeaders_`）。受付メールと Chat 通知を同じ流れで送る。操作ID なし |
| 公開 `submitPublicChangeRequest` | `submitPublicChangeRequest_` | 鍵なし。`T_変更申請` に 1 行。操作ID なし |
| 公開 `sendPublicOtp`・`verifyPublicOtp`・`verifyMemberIdentityForPublic` | — | シートに書かない（キャッシュとトークンだけ） |
| 管理 `approveAdminChangeRequest` | `approveAdminChangeRequest_`（約 390 行）を共有の鍵 `withChangeRequestDecisionLock_` の中で | 申請の種類ごとに、会員の作成（`createMemberApplicationDirectLocked_`・`appendRow` 4 か所）・会員の更新（`updateMember_`）・職員の追加・除籍・更新（`applyApprovedStaffAdds_`・`removeStaffFromOffice_`・`updateStaff_`）・ログインID の変更（`updateAuthAccountLoginId_`）・認証の停止を**それぞれ別に書き**、申請を `APPROVED` にするのは**最後**。職員のログインID 変更・連絡先変更のメールは、`APPROVED` を書く**前**に鍵の中で送る |
| 管理 `rejectAdminChangeRequest` | `rejectAdminChangeRequest_` | 鍵あり。申請 1 行と却下メール |
| 会員 `updateMemberSelf` | `updateMemberSelf_` → `saveMemberCore_` | 鍵なし。会員と職員の 2 表 |
| 会員 `withdrawSelf`・`cancelWithdrawalSelf` | `withdrawSelf_`・`cancelWithdrawalSelf_` | 鍵なし。1 行（パスワードを確かめてから） |
| 会員 `saveMyBankAccount` | `saveBankAccount_` | 鍵なし。無ければ行を足す |
| 会員 `submitClaim`・`deleteMyClaim` | `saveClaim_`・`deleteMyClaim_` | 鍵なし。行を足す／削除の印。Drive のフォルダ |
| 会員 `uploadClaimAttachment`・`removeClaimAttachment` | — | Drive のファイルとセル 1 つ |
| 会員 `memberLogin`・`requestPasswordReset`・`completePasswordReset`・`changePassword` | — | 認証の状態の行と、ログイン履歴（ログ用のスプレッドシート） |

画面: 公開の変更・退会のフォームは `useState` の `busy`（非同期の状態）で止めていて、同期の止め（`useSubmitGuard`）ではない。

**承認の危うさ（最優先）**: 途中で例外が出ると「会員は作られた・更新された（または職員が追加された）が、申請は審査待ちのまま」になる。
2026-10-13 にも同じ形の不具合（代表者の除籍で途中停止 → 再承認で重複エラー）を、事前の検査を足して塞いだ記録がある（コードのコメント）。
入会の申請を承認し直したとき、介護支援専門員番号の重複検査（`findCareManagerRegistrationConflicts_`）が止める見込みだが、
番号を持たない事業所会員・賛助会員で会員が 2 人作られないかは**未確認**。

### 9.2 方針（2026-12-19 決定・§9.3）

| 対象 | 操作ID（W3） | 一括書き込み（W2） | 外への作用（W5） | 画面（W4） |
|---|---|---|---|---|
| 公開の入会申込・変更申請（退会申請を含む） | **当てる**（行を足す） | 申請の行と操作記録を 1 回で（研修の公開申込と同じ `runRecordedOperation_`） | 受付メール・Chat は書けた後・鍵の外 | `useSubmitGuard` と `submitWithOutcomeCheck` に置き換える |
| 承認 | **当てる**（状態を進める・複数の表） | **申請の種類ごとの計画を 1 回の一括書き込みに**（会員・職員・認証アカウント・申請の状態・操作記録をまとめて） | メール・Chat はすべて書けた後・鍵の外 | 承認ボタンを止める |
| 却下 | **当てる**（状態を進める） | 申請の行と操作記録を 1 回で | 却下メールは書けた後 | 同上 |
| 会員本人の退会・退会の取消 | **当てる** | 会員の行（と認証）と操作記録を 1 回で | — | 同上 |
| 会員本人の情報変更 | **当てる**（複数の表・D4） | 会員と職員を 1 回で | Chat は書けた後 | 同上 |
| 振込口座・立替の請求 | **当てる**（行を足す） | 1 回で | — | 同上 |
| 添付のアップロード・削除 | 当てない（Drive・§8 の LINE の添付と同じ扱い） | セル 1 つ | — | 同上 |
| ログイン・パスワードの 4 本 | **当てない**（認証。結果を操作記録に残すと、照会で認証の結果を引き出せてしまう） | 今のまま | — | 送信の止めだけ |

**承認の作り直し方（E1）**: 承認から呼ばれる書き込みの関数（`createMemberApplicationDirectLocked_`・`saveMemberCore_`・`updateStaff_` など）は管理画面の会員管理でも使っているので、
それぞれを「確かめて書き込み計画に積む関数（計画）」と「計画を 1 回で書く薄い包み」に分ける。今の呼び出し元は包みを使えば動きが変わらず、承認は計画だけを集めて 1 回で書く。
分けた計画は段 5（会員・職員の管理）でそのまま使える。
進める順は小さいものから: 退会 → 職員の除籍・追加 → 入会 → 情報変更（最大）。各段で「途中で書き込みに失敗したら何も変わらない」「承認し直すと『処理済み』で止まる」「メールは書けた後だけ」を検査に先に書く。

**先にできる小さな手当て（E3・1 回目で実施・§9.5）**: 作り直しの前に、承認の中のメール（職員のログインID 変更・連絡先変更）を `APPROVED` を書いた後へ移す（W5）。作り直しを待たずに入れられる。

### 9.3 決めたこと（2026-12-19 operator: 推奨どおり）

反映先: E2 は TRD §3.3（W2 の注記）、E4 はデータ・IF §15.1（D4 のまま・変更なし）、E1・E3 は本書 §9.2 の順で実装する。

| No | 事項 | 決定（AI の推奨を採用） |
|---|---|---|
| E1 | 承認を、申請の種類ごとに 1 回の一括書き込みへ作り直すか | **作り直す**（9.2 の順）。代わりに「適用中」の状態を足して途中停止を見えるようにするだけの案もあるが、途中の状態が残ること自体は変わらない |
| E2 | 監査ログは別のスプレッドシート（`T_監査ログ`）にあり、同じ一括書き込みに入らない | **書けた後に書く**。失敗したら Chat に知らせる（業務の書き込みは取り消さない） |
| E3 | 先にできる小さな手当て（メールを状態の確定後へ） | **入れる**（作り直しの前に） |
| E4 | 会員本人の情報変更にも操作ID を当てるか（D4 では複数の表なので必須） | **当てる**（D4 どおり） |

### 9.4 未確認

- ~~入会の承認のし直しで、番号を持たない事業所会員・賛助会員が 2 人作られるか（検査を書いて確かめる）~~ → 4 回目で確かめて塞いだ（§9.5）。直す前は、事業所の申込で代表者がいない・職員数の上限を超えるときも、会員の行を足してから止まっていた
- ~~`updateStaff_` が呼ぶ役員の自動退任（`autoRetireOfficerByStaffId_`）が別の表に書く範囲~~ → 5 回目で確かめた。職員の状態を `LEFT` に変えたときだけ `T_役員` の現職の行（退任日・更新日時）を書く。情報変更の承認は職員の状態・権限を送らないので、承認からは呼ばれない（直す前も同じ）。計画つきの `updateStaff_` は状態・権限の変更を受け付けない（§9.5 の 5 回目）
- ~~公開の 2 本の受付で、今の送信回数の上限（`consumePublicSubmissionQuota_`）と操作ID の順番（研修の公開申込は、操作ID の確認の前に回数を数えている）~~ → 6 回目で研修の公開申込にそろえた（回数は入力の確認の前に数え、同じ操作ID の送り直しも数える）。送り直しは通信が失敗した後に利用者がもう一度押したときだけで、画面は自動で送り直さない（照会する）ので、上限（1 時間に 5 回・変更申請は 30 分に 5 回）に届くことはまず無い

### 9.5 1 回目の実施内容（2026-12-19・ローカル・未リリース）

| 対象 | したこと | 検査 |
|---|---|---|
| 承認のメール（E3・W5） | 職員のログインID 変更・連絡先メール変更のメール（`LOGIN_ID_CHANGED`・`CONTACT_EMAIL_CHANGED`）を、鍵の中で `APPROVED` を書く**前**に送っていた。宛先と本文はそのままで、送るのを `APPROVED` の書き込みとキャッシュの消去の**後**へ移した。承認の書き込み自体（会員・職員・認証を別々に書く）はまだ作り直していない（E1・次回以降） | `test:change-request-write`（直す前のコードで落ちることを確かめた） |
| 却下（W2・W3・W5） | `rejectAdminChangeRequest` は `operationId` 必須。申請の行（状態・処理日時・処理者・備考・更新日時の差分セル）と操作記録を 1 回の一括書き込みで書く（`runRecordedOperation_`）。鍵（`withChangeRequestDecisionLock_`・承認と共有）は却下の関数の中で取り、却下メールは鍵を手放してから、新しく書いたときだけ送る。同じ操作ID の 2 回目は前の結果を返してメールを送らない。別の操作ID で処理済みの申請を却下しようとすると、今までどおり「すでに処理済み」で断る。断るときの形（`{ success: false, error }`）は変えない。列が欠けていたら書かずに止める | 同上 |
| 変更申請管理の画面（W4） | 承認・却下を `useSubmitGuard` で止める（送信中は全申請の承認・却下・備考の入力・再読み込みを止める）。却下は `submitWithOutcomeCheck`（通信が失敗したときだけ `getOperationResult` で照会）。承認は止めるだけ（操作ID は E1 の作り直しで当てる） | 同上（配線） |
| 公開の入会申込・変更申請・退会申請の画面（W4） | `useState` の `busy` をやめ `useSubmitGuard` に。送信中は「戻る」・入力欄も止める（本人確認の部品 `IdentityVerifyStep` も）。サーバーの呼び出しは変えていない（操作ID は次回、公開の受付に当てるとき） | 同上（配線） |

#### 2 回目: 退会の承認（2026-12-20・ローカル・未リリース・E1・E2）

| 対象 | したこと | 検査 |
|---|---|---|
| 承認の入口と鍵 | 入口は `approveChangeRequestWithLock_` を呼ぶ。鍵（`withChangeRequestDecisionLock_`）はその中で取り、入口では取らない（却下と同じ）。本体 `approveAdminChangeRequest_` は鍵の中でだけ呼ぶ。保守ツールの dryRun（入会の承認）も同じ関数を呼ぶ | `test:change-request-write`・`test:decision-integrity` |
| 退会の承認（即時・年度末・W1〜W3） | `operationId` 必須。計画 `changeRequestPlanApproveWithdrawal_` が、会員の行（`updateMember_` → `saveMemberCore_` に書き込み計画 `planTx` を渡し、今までと同じ検証・同じ値の差分セル）・即時退会ではその会員の認証アカウント全部の停止（`disableAuthAccountsByMemberId_` に `planTx`）・申請の行の差分セル（`APPROVED`・処理日時・処理者・備考・更新日時）を予約し、操作記録と 1 回の一括書き込みで書く（`runRecordedOperation_`）。同じ操作ID の 2 回目は前の結果を返す。別の操作ID で処理済みなら今までどおり「この申請はすでに処理済みです（状態）」で断る。会員の検証に通らない・会員が無い・列が無いときは 1 セルも書かない | `test:change-request-write`（直す前のコードで 8 件落ちることを確かめた） |
| 書けた後の作用（W5・E2） | 鍵を手放してから、新しく書いたときだけ: キャッシュの消去（`saveMemberCore_` が消していた 3 つ）→ 監査ログ（`saveMemberCore_` と同じ項目・操作 `ADMIN_EDIT`。書けなければ Chat の要確認で知らせ、応答に `auditLogFailed: true`。承認は取り消さない）→ 退会の確認メール → 承認メール → Chat の確定通知。メールが例外で止まったら応答に `mailFailed: true`。画面は完了の知らせにそれを足す | 同上 |
| ほかの申請種別（3 回目で職員の除籍・追加、4 回目で入会、5 回目で情報変更を必須に変えた。5 回目でこの扱いは無くした） | 操作ID を受け取るが使わない（形も確かめない・記録しない）。作り直すまで、書き込み・メール・Chat は今どおり鍵の中。画面は申請種別を問わず常に操作ID を送る（通信が失敗したときの照会では見つからず「結果を確認できませんでした」で止まる） | 同上 |
| 変更申請管理の画面（W3・W4） | 承認も却下と同じく `submitWithOutcomeCheck` で操作ID をつけて送り、通信が失敗したときだけ `getOperationResult` で照会する。`useSubmitGuard` の止めはそのまま | 同上（配線） |

2 回目で分かったこと・残したこと:

- `saveMemberCore_` は退会の値（状態・退会日など）だけでなく、**今の行を読み直して整えた値で行全体を作る**（フリガナの全角カタカナ化・事業所会員の氏名の空欄化・介護支援専門員番号の大文字化・事業所会員の携帯電話番号を勤務先電話で埋めるなど）。以前は行全体を `setValues` で書いていた。計画では同じ値の行を作り、元の行と違うセルだけを書く（値の型は一括書き込みの決まり `docs/316` P5 で `setValues` と同じ）
- 書けた後の Chat の会員名は `notifyMembershipChatForMember_` が `T_会員` を読み直して作る。一括書き込みの後に同じ実行で読む（TRD §3.3 W2）が、使うのは名前と種別で、退会の承認では変わらない。古い内容が見えても通知の中身は同じ。直すなら段 5 で `60_mail.gs` 側に「読んでおいた会員」を渡せる形を足す
- ログ用のスプレッドシートが未設定（`LOG_SPREADSHEET_ID` が無い）のとき、監査ログは業務の DB の `T_監査ログ` に `SpreadsheetApp` で足される（`getLogSs_` の戻り）。一括書き込みが触らない表なので、古い内容が見える問題は起きない

#### 3 回目: 職員の除籍・追加の承認（2026-12-20・ローカル・未リリース・E1）

| 対象 | したこと | 検査 |
|---|---|---|
| 承認の振り分け | 計画で承認する申請種別を `CHANGE_REQUEST_RECORDED_APPROVAL_TYPES_`（退会・職員の除籍 `STAFF_REMOVE`・職員の追加 `STAFF_ADD`）にまとめ、`changeRequestApproveRecorded_`（2 回目の退会用の関数を一般化）が申請種別ごとの計画を選んで `runRecordedOperation_` に渡す。3 種とも `operationId` 必須。書けた後の作用は `approveChangeRequestWithLock_` が鍵を手放してから申請種別ごとの関数で出す。申請の行の差分セル（状態・処理日時・処理者・備考・更新日時）は承認・却下で `changeRequestPlanDecisionRow_` を共有 | `test:change-request-write` |
| 職員の除籍（W1〜W3） | 計画 `changeRequestPlanApproveStaffChange_` が、申請の職員ごとに `removeStaffFromOffice_` に書き込み計画を渡し（今までと同じ確認・同じ値。職員の行の差分セルと、`disableAuthAccountsByStaffId_` に計画を渡した認証アカウントの停止）、申請の行・操作記録と 1 回の一括書き込みで書く。計画を渡さない呼び方（管理画面の除籍）は今までどおりその場で書きキャッシュを消す。特定できない職員は書かずに知らせる（今どおり）。同じ職員が 2 回書かれた申請は 2 回目を「特定できなかった」として知らせる（直す前の除籍だけの申請と同じ結果。情報変更に含まれる除籍は、直す前は 2 回目で例外になり途中で止まっていた） | 同上（直す前のコードで落ちることを確かめた） |
| 職員の追加（W1〜W3） | 同じ計画が `applyApprovedStaffAdds_` → `addApprovedStaffMember_` → `ensureStaffAuthAccount_` に書き込み計画を渡し、職員の行と認証アカウントの行を予約する（今までと同じ確認・同じ値）。計画では、同じ計画で先に積んだ職員を、1 人ずつの上限の人数・介護支援専門員番号の重なり・職員ID・ログインID の採番に数える（直す前は 1 人ずつ書いてから次を確かめていたので見えていた）。職員ID は `'S' + 時刻` で、計画では続けて積むので同じ計画の中で重ねない | 同上 |
| 書く前に断る確認 | 職員数の上限・番号が既存の会員や職員と重なる・代表者の除籍は `changeRequestStaffPrecheckError_` にまとめ、情報変更の承認（今どおりその場で書く）と職員の除籍・追加の計画の両方が書く前に呼ぶ。断りの文面は変えない | 同上・`test:public-identity` |
| 書けた後の作用（W5） | 鍵を手放してから、新しく書いたときだけ: キャッシュの消去（`removeStaffFromOffice_` が消していた 3 つ）→ 職員追加の案内メール（追加できた職員と代表者。`changeRequestSendStaffAddMails_` に `applyApprovedStaffAdds_` から切り出した）→ 反映できなかった内容が無ければ承認メール → Chat の確定通知（と要確認）。案内メールを送れなかったときは今どおり要確認に積み、承認メールを止める | 同上 |
| 操作記録と応答 | 結果の要約は件数だけ（`staffAdded`・`staffAddSkipped` または `staffRemoved`・`staffRemoveSkipped`）と、反映できなかった内容があるときの件数だけの 1 行（氏名を入れない）。新しく書いたときの応答は `warnings` を職員の氏名つきの詳しい内容に置き換える（データ・IF §15.6） | 同上 |

3 回目で分かったこと・残したこと:

- **監査ログ**: 職員の除籍（管理画面・承認とも）と承認の職員追加は、直す前も監査ログを書いていなかった。E2 の「書けた後に書く」対象が無いので足していない。足すかは段 5（会員・職員の管理）で決める
- **役員の自動退任**: `autoRetireOfficerByStaffId_` は `updateStaff_` が職員を LEFT にしたときだけ呼ぶ。`removeStaffFromOffice_`（管理画面の除籍・承認の除籍）は直す前から呼んでいない。挙動を変えないため今回も呼ばない（§9.4 の未確認のうち、除籍の経路の分だけ確かめた）。除籍でも退任させるべきかは operator の判断が要る
- 書けた後の案内メールは、代表者と事業所名を `T_事業所職員`・`T_会員` から読み直して作る。一括書き込みの後に同じ実行で読む（TRD §3.3 W2）が、使うのは追加の前からある代表者の行と会員の行で、職員の追加では変わらない（申請の職員の権限は今どおり `STAFF` に決まる）
- 同じ操作ID の 2 回目の応答は記録した要約なので、`warnings` は件数だけの 1 行になる。書けた後の案内メールの失敗は記録に入らない（退会の `mailFailed` と同じ）
- 応答の `result` は件数の要約に変わった。以前の `result.staffAddResults`（職員ごとの職員ID・ログインID）は画面が使っていない
- 認証アカウントの行は、以前は `テーブル定義` の列順で `appendRow` していた。計画ではシートの見出しで並べる（`txAppend_`）。ログインID は書式なしテキストで書く（`TEXT_FORMAT_COLUMNS_`）
- 情報変更（`MEMBER_UPDATE`）に含まれる職員の追加・除籍は、まだ今どおりその場で書く。作り直すときは `changeRequestStaffPrecheckError_`・`applyApprovedStaffAdds_`・`changeRequestRemoveStaff_` に同じ計画を渡せばよい

#### 4 回目: 入会の承認（2026-12-20・ローカル・未リリース・E1）

| 対象 | したこと | 検査 |
|---|---|---|
| 承認の振り分け | `CHANGE_REQUEST_RECORDED_APPROVAL_TYPES_` に入会 `MEMBER_APPLICATION` を足した（`operationId` 必須）。計画 `changeRequestPlanApproveMemberApplication_`、書けた後の作用 `changeRequestFinishMemberApplicationApproval_` | `test:change-request-write`（直す前のコードで新しい検査 10 件が落ちることを確かめた） |
| 会員・職員・認証アカウントの作成（W1〜W3） | `createMemberApplicationDirectLocked_` に書き込み計画を渡し、会員の行・職員の行（事業所）・認証アカウントの行を予約する（今までと同じ確認・同じ値）。申請の行の差分セル・操作記録と 1 回の一括書き込みで書く。**計画なしでは呼べない**（呼ぶのは入会の承認だけ。以前の `appendRow` 4 か所は無くした）。行はシートの見出しの順に並べる（以前は `テーブル定義` の列順） | 同上・`test:member-application` |
| 承認し直しで会員が 2 人できる（§9.1） | 一括書き込みが拒否されたら会員は作られず申請は審査待ちのまま。承認し直すと会員は 1 人だけ。書けた後に承認し直すと「すでに処理済み（APPROVED）」で断る。同じ操作ID の 2 回目は会員を作らず前の結果を返す。個人・事業所・賛助（番号なし）で確かめた | 同上 |
| 採番 | ログインID は今どおり `generateCmBasedLoginId_`。既存の一覧に、同じ計画で先に採番したもの（`planTx.plannedLoginIds`・3 回目の職員の追加と共有）を足す。職員ID（`getUuid` の先頭 8 文字）は同じ計画の中で重ねない（重なったら取り直し、5 回で止める）。会員ID は今どおり（1 件だけ） | 同上 |
| 初期パスワードと認証情報メール（W5・データ・IF §15.4） | パスワードは計画の中で作り、ハッシュとソルトだけを認証アカウントの行に入れる。平文は認証情報メール（`CREDENTIAL_EMAIL`・`BIZ_REP_EMAIL`・`BIZ_STAFF_EMAIL`）の文面にだけ使い、鍵を手放して書けた後に `sendMemberApplicationCredentialMails_` で送る。操作記録の結果は `{ created, memberId, staffCount }` だけ（ログインID・パスワード・氏名・メールを入れない）。送れなかったら `mailFailed: true`（以前はログだけ） | 同上（記録と応答に平文・ハッシュ・ソルト・ログインID・番号・メール・氏名が無いこと、メールのパスワードと書いたハッシュが一致すること） |
| 書けた後の作用（W5） | 鍵を手放してから、新しく書いたときだけ: キャッシュの消去（以前の 2 つ）→ 認証情報メール → 承認メール → Chat の確定通知（新しい会員ID） | 同上 |
| 書く前に断る確認 | 番号の重なり・事業所番号の重なり・職員の必須項目・代表者の人数・職員数の上限・カナは今どおりの文面で断る。**直す前は、代表者の人数と職員数の上限の確認が会員の行を足した後**にあり、断っても会員の行が残っていた（再承認でもう 1 件）。計画では何も書かずに断る | 同上 |
| 保守ツールの dryRun（`dryRunApplicationScenarios`） | 承認に操作ID を渡すようにした。応答の `result.loginId` を使うのをやめた | — |

4 回目で分かったこと・残したこと:

- **書き込みの結果が不明で止まったとき**（5xx・応答なしで、操作記録も確かめられない）は認証情報メールを送らない。平文は残さないので、実際は書けていたら会員はメールを受け取っていない。画面は「結果を確認できませんでした（操作ID: …）」で止まるので、事務局が会員一覧を確かめ、管理画面の資格情報発行で出し直す。以前は 1 行書くたびにその場で送っていたので、書けたのにメールが届かない窓は狭かった（代わりに、メールが届いたのに承認は審査待ち、が起きえた）
- **監査ログ**: 入会の承認は直す前も監査ログを書いていなかった。E2 の「書けた後に書く」対象が無いので足していない（段 5 で決める）
- 書けた後の Chat は `notifyMembershipChatForMember_` が `T_会員` を読み直して会員名を作る。新しい会員の行は一括書き込みの後で同じ実行からは見えないことがあり（TRD §3.3 W2）、そのときは申請者名と申請の会員種別で知らせる（`getMembershipChatMemberContext_` の既定の動き）
- 応答の `result` は要約に変わった。以前の `result.loginId`・`result.staffCredentials`（職員ごとの氏名・ログインID・メール）・`result.transitionSummary`（常に空）は返さない。管理画面は使っていない（公開の入会申込の画面の `staffCredentials` は受付の応答で、承認とは別）
- **dryRun**（`dryRunApplicationScenarios`・廃止の判断待ち・docs/307 E3）は、承認の後に同じ実行の `SpreadsheetApp` で作った行を確かめる。一括書き込みの後なので古い内容が見えて落ちることがある（docs/317 P0）。直していない（使うなら API で読むように書き直すか、廃止する）
- 事業所会員の職員ID は今も `getUuid` の先頭 8 文字で、既存の職員の行とは突き合わせていない（以前と同じ）

#### 5 回目: 情報変更の承認（2026-12-20・ローカル・未リリース・E1・E2）

これで承認は全申請種別が計画と 1 回の一括書き込みになった（E1 の完了）。

| 対象 | したこと | 検査 |
|---|---|---|
| 承認の振り分け | `CHANGE_REQUEST_RECORDED_APPROVAL_TYPES_` に情報変更 `MEMBER_UPDATE` を足した（`operationId` 必須）。計画 `changeRequestPlanApproveMemberUpdate_`、書けた後の作用 `changeRequestFinishMemberUpdateApproval_`。**「操作ID を受け取るが使わない」扱いと、鍵の中でその場で書く古い承認の本体を無くした**。知らない申請種別は書かずに「この申請種別は承認できません」で断る（以前は何も反映せずに `APPROVED` にしていた。公開の受付が作るのは 5 種だけ） | `test:change-request-write`（直す前のコードで落ちることを確かめた） |
| 会員の行・会員のログインID（W1〜W3） | 会員の項目は許可リストを通して `updateMember_` → `saveMemberCore_` に計画を渡す（2 回目と同じ）。個人会員の介護支援専門員番号・事業所会員の事業所番号の変更に伴うログインID は `updateAuthAccountLoginId_` に計画を渡す。事業所番号が別のアカウントと重なるときは書かず、Chat（`LOGIN_ID_COLLISION`）は書けた後に出す（以前は鍵の中ですぐ出していた） | 同上 |
| 職員の追加・除籍（W1〜W3） | 3 回目の計画をそのまま使う（`applyApprovedStaffAdds_`・`changeRequestRemoveStaff_` に計画を渡す。前検査 `changeRequestStaffPrecheckError_` も同じ） | 同上 |
| 職員の情報変更（W1〜W3） | `changeRequestPlanStaffUpdates_` が申請の職員ごとに `updateStaff_` に計画を渡し（同じ検証・同じ値の差分セル）、番号が変わったら `syncStaffLoginIdToCmNumber_` に計画を渡してログインID を追従させる。職員のログインID 変更・連絡先変更のメールは文面の差し込み値だけを作っておき、書けた後に送る（E3 と同じ宛先・本文） | 同上 |
| 一部を反映しないときの扱い（決めたこと） | 以前は職員ごとにその場で書き、失敗を `chatAnomalies` に積んで続けていた（その職員だけ反映しない・承認メールを止める）。**この動きは残し、見つけるのを書く前（計画の段階）に限った**。飛ばすのは: 在籍の職員として見つからない（同じ申請で除籍する職員・同じ職員の 2 回目を含む）・保護対象の番号の変更（その項目だけ）・`updateStaff_` の検証に通らない・ログインID を同じ申請の中でもう変えた認証アカウント（その職員のログインID だけ）。飛ばしたものは計画に何も積まない（`updateStaff_` は検証を全部済ませてから積む）。**書き込みそのものは全部か無し**で、一括書き込みが拒否されたら何も変わらず申請は審査待ちのまま。会員の検証に通らないときは今どおり全体を止める | 同上 |
| 同じ行を 2 回変える計画 | 一括書き込みの計画は、同じセルに違う値を積むと計画ごと止める（`txUpdateRow_`）。1 つの計画で同じ行を 2 回変えうるのは認証アカウント（事業所番号へのログインID 変更と、同じ行の職員の除籍）だけで、更新日時が 1 ミリ秒ずれると止まる。計画つきのときは更新日時を計画ごとに 1 つにした（`planTxNowIso_`。`removeStaffFromOffice_`・`disableAuthAccountsByStaffId_`・`updateAuthAccountLoginId_`・`updateStaff_`）。同じ認証アカウントのログインID を 2 回変える計画は 2 回目を飛ばして知らせる。同じ職員の行を 2 回変える計画も 2 回目を飛ばす | 同上 |
| 採番 | 同じ計画で先に採番・変更したログインID（`planTx.plannedLoginIds`・3 回目・4 回目と共有）と重ねない。同じ計画で手放したログインID は、その計画の中では使わない（以前は 1 人ずつ書いたので、手放した ID を後の職員が使えた。先頭に数字の付いた ID になる） | 同上 |
| 書けた後の作用（W5・E2） | 鍵を手放してから、新しく書いたときだけ: キャッシュの消去（`saveMemberCore_`・`updateStaff_` が消していた 3 つ）→ 監査ログ（会員の保存の監査の項目。書けなければ Chat の要確認と `auditLogFailed: true`）→ 事業所番号の重なりの Chat → 職員追加の案内メール → 職員のログインID 変更・連絡先変更のメール → 反映できなかった内容が無ければ会員情報変更の確認メール → 会員のログインID 変更のメール → 反映できなかった内容が無ければ承認メール → Chat の確定通知（と要確認）。会員宛てのメールを送れなかったら `mailFailed: true`（以前はログだけ） | 同上 |
| 操作記録と応答 | 結果の要約は真偽と件数だけ（データ・IF §15.6）。反映できなかった内容があるときは件数だけの 1 行（氏名を入れない）。新しく書いたときの応答は `warnings` を詳しい内容に置き換える | 同上 |
| 計画つきの `updateStaff_` | 職員の権限・状態の変更を受け付けない（旧代表者の降格は別の職員の行を、状態の変更は認証の停止・復旧と役員の自動退任を書くため。承認は送らない）。計画なしの呼び方（管理画面の職員の保存）は今どおりその場で書く | 同上 |

5 回目で分かったこと・残したこと:

- **役員の自動退任**（§9.4）: `autoRetireOfficerByStaffId_` は職員の状態を `LEFT` に変えたときだけ `T_役員` に書く。情報変更の承認は状態を送らないので呼ばれない（直す前も同じ）。計画には積まない
- **監査ログ**: 会員の保存の監査の項目は会員状態・入会日・退会日・退会処理日・ステータスメモで、情報変更の許可リストには無い。直す前も情報変更の承認では実質書いていなかった。書けた後に同じ関数を呼ぶ形にだけそろえた（E2）。職員の情報変更は直す前も監査ログを書いていない（段 5 で決める）
- 事業所会員の事業所番号の変更は、`T_認証アカウント` で会員ID が一致する最初の行のログインID を変える（直す前と同じ。事業所会員の認証アカウントは職員ごとにあるので、どの職員の行かは行の並びで決まる）。同じ申請でその職員の番号も変えると、直す前は後の職員の番号が勝っていた。計画では事業所番号のほうを残し、職員のログインID の変更は飛ばして知らせる
- 書けた後の案内メール・Chat は `T_会員`・`T_事業所職員` を読み直して作る。一括書き込みの後に同じ実行で読む（TRD §3.3 W2）が、使うのは事業所名・代表者・会員名と種別。情報変更では事業所名（勤務先名）を変えうるので、古い名前が見えることがある（Chat の会員名・案内メールの事業所名）。直すなら段 5 で `60_mail.gs` 側に「読んでおいた会員」を渡せる形を足す
- 同じ操作ID の 2 回目の応答は記録した要約なので、`warnings` は件数だけの 1 行になる

#### 6 回目: 公開の受付 2 本と会員本人の退会申請・情報変更（2026-12-20・ローカル・未リリース・E2・E4）

| 対象 | したこと | 検査 |
|---|---|---|
| 公開の入会申込 `submitMemberApplication`（W1〜W3・W5） | `operationId` 必須（入力の確認の後に確かめる）。鍵（スクリプトの鍵）の中で操作記録を確かめ、`T_変更申請` の行と操作記録を 1 回の一括書き込みで書く（`runRecordedOperation_`）。同じ操作ID の 2 回目は書かずに最初の受付番号を返す（`alreadyApplied: true`）。申請の中身（`applicationPayload`）に操作ID を入れない。受付メールと Chat は鍵を手放して書けた後、新しく書いたときだけ。受付メールが例外で止まっても受付は失敗にしない（`mailFailed: true`。以前は行が残ったまま失敗を返し、送り直しで 2 件目ができた） | `test:intake-self-write`（新設・直す前のコードで 24 件落ちることを確かめた） |
| 公開の変更申請・退会申請 `submitPublicChangeRequest`（W1〜W3・W5） | 同上。断るとき（本人確認の期限切れ・入力の誤りなど）は今までどおり何も書かずに `{ success: false, error }`。操作ID の誤り・書き込みの失敗も同じ形で返す | 同上・`test:silent-success`・`test:public-identity`・`test:withdrawal-method` |
| 会員本人の退会申請 `withdrawSelf`（W1〜W3・W5・E2） | `operationId` 必須。パスワードの再確認は鍵の前（今までどおり）。鍵の中で操作記録を確かめ、会員の状態・代表者（事業所会員）を確かめて（`memberSelfPlanWithdrawal_`）、会員の行の差分セル（会員状態・退会日・更新日時）と操作記録を 1 回で書く。以前は行全体をその場で上書きしていた。同じ操作ID の 2 回目は「既に退会申請済みです」で断らずに最初の結果を返す（応答が届かず押し直した人に、申請できたのに「申請済み」と見せない）。キャッシュの消去・Chat の確定通知は書けた後・鍵の外・新しく書いたときだけ。監査ログは以前も書いていない | 同上 |
| 会員本人の情報変更 `updateMemberSelf`（W1〜W3・W5・E4） | `operationId` 必須。鍵の中で操作記録を確かめ、本人の照合・許可リスト・職員の扱い（`memberSelfPlanUpdate_`・中身は以前の `updateMemberSelf_` と同じ）を通して、`saveMemberCore_` に書き込み計画を渡す。**職員の同期（`syncBusinessStaffRows_`・`upsertStaffRow_`）も計画を受け取るようにした**（既存の職員は差分セル・新しい職員は行の追加・同じ値）。会員の行・職員の行・操作記録を 1 回で書く。以前は会員の行と職員の行を 1 行ずつその場で書き、途中で止まると一部だけ保存されていた。同じ職員ID が 2 回入った保存は書かずに断る（以前は後の値が勝った）。監査ログは以前も書いていない（`enableAdminAudit` を使わない経路）。キャッシュの消去・Chat の確定通知は書けた後・鍵の外・新しく書いたときだけ | 同上 |
| 画面（W3・W4） | 新しい部品 `createOperationIdKeeper`（`src/shared/operationOutcome.ts`）: 同じ内容の送り直しには同じ操作ID、内容を変えたら新しい操作ID、受け付けられたら新しくする。入会申込・会員本人の退会申請・情報変更は `api.ts` の中で、変更申請・退会申請（公開）は画面の中で使い、どれも `submitWithOutcomeCheck`（通信が失敗したときだけ `getOperationResult` で照会）。会員マイページの退会申請は再描画を待たない印（`createSubmitGuard`）に、会員情報の保存（`MemberForm`）は `useSubmitGuard` で保存ボタン・入力欄・閉じるを止めた（管理画面の会員の保存も同じ画面なので同じく止まる） | `test:operation-outcome`（部品の動き）・`test:intake-self-write`（配線） |
| 保守ツールの dryRun（`dryRunApplicationScenarios`） | 入会申込に操作ID を渡すようにした | — |

6 回目で分かったこと・残したこと:

- **dryRun**（`dryRunApplicationScenarios`・廃止の判断待ち）: 入会申込も一括書き込み（Sheets API）になったので、直後の承認が同じ実行の `SpreadsheetApp` で申請を探すと古い内容が見えて「申請が見つかりません」になりうる（docs/317 P0）。4 回目の承認後の確かめと同じ問題。直していない（使うなら読み方を API に変えるか、廃止する）
- 送信回数の上限（`consumePublicSubmissionQuota_`）は今までどおり入力の確認の前に数え、同じ操作ID の送り直しでも数える（研修の公開申込と同じ・§9.4）
- 会員本人の情報変更で、代表者・管理者が職員を退職（`LEFT`）にしても、その職員の認証アカウントは止めない（直す前も同じ。`syncBusinessStaffRows_` は認証に触らない）。管理画面の職員の保存（`updateStaff_`）は止める。そろえるかは operator の判断が要る
- 会員本人の情報変更で `T_事業所職員` の日付の列（入会日・退会日）は、以前は行全体を書き戻していた。今は文字列（yyyy-MM-dd）とセルの日付を別の値として比べるので、送られた職員の行の日付のセルを同じ日付で書き直す（値は同じ・一括書き込みの決まり `docs/316` P5）
- 書けた後の Chat は `notifyMembershipChatForMember_` が `T_会員` を読み直して会員名を作る。一括書き込みの後なので古い内容が見えうる（TRD §3.3 W2）が、使うのは名前と種別で、本人の情報変更では個人会員の氏名が変わりうる（通知の会員名が古いことがある。中身の確認には影響しない）
- 残り: 会員本人の退会の取消（`cancelWithdrawalSelf`）・振込口座（`saveMyBankAccount`）・立替の請求（`submitClaim`・`deleteMyClaim`）（§9.2）。役員・請求の書き込みは別の担当が触っている（`gas-src/70_officers_claims.gs`）
