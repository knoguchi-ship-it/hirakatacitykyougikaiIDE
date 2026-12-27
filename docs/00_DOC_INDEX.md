# ドキュメント索引

> 2026-09-02 に全面整理した。**現役の文書だけを `docs/` 直下に置き、完了した記録は `docs/archive/` に移した**。
> 迷ったらこの索引の「①まず読む」から順に見ればよい。過去の記録を探すときは [アーカイブ索引](archive/00_ARCHIVE_INDEX.md)。

---

## ① まず読む（この 5 つで現状がわかる）

| 文書 | 何が書いてあるか |
|---|---|
| [`AGENTS.md`](../AGENTS.md)（リポジトリ直下） | **唯一のグランドルール入口**。シークレット規約・固定運用・完了条件。作業開始時は必ずここから |
| [`HANDOVER.md`](../HANDOVER.md)（リポジトリ直下） | **現時点の本番がどうなっているか / 次に何をすべきか**。本番バージョン・未完了タスク・既知の注意点 |
| [release-notes-2026.md](release-notes-2026.md) | **時系列のリリースログ**。いつ何が入ったかはここが正本 |
| [portal/test-report.html](portal/test-report.html) | **テスト結果レポート（HTML・人間向け）**。最新リリースの検証状況を一覧。再生成は `npm run report:tests` |
| [288_FEATURE_INVENTORY.md](288_FEATURE_INVENTORY.md) | **機能一覧（公開 / 会員 / 管理）**。「その機能はもう有るか、どこに有るか」を引く。**作る前にここを見て二重実装を避ける**。表は生成物（`npm run generate:inventory`）|

## ② 人間向け HTML（ブラウザで読む）

| 文書 | 内容 |
|---|---|
| [portal/index.html](portal/index.html) | ドキュメントポータルの入口（TOC） |
| [portal/test-report.html](portal/test-report.html) | テスト結果レポート（自動テスト＋dry-run＋本番実測を統合） |
| [portal/er-diagram.html](portal/er-diagram.html) | ER 図（`docs/03_DATA_MODEL.md` から自動生成） |
| [portal/tables.html](portal/tables.html) | テーブル設計書 |
| [portal/specifications.html](portal/specifications.html) | PRD / アーキテクチャ / 認証 / RBAC / デプロイのサマリ |
| [portal/er-editor.html](portal/er-editor.html) / [portal/interactive-er.html](portal/interactive-er.html) | ER エディタ（任意ツール） |
| [learning/index.html](learning/index.html) | 技術学習ノート（Node/TypeScript/GAS の関係など）。旧世代のシステム概要は `archive/learning_history/` |

## ③ 仕様・設計の正本

### ③-1 巻き直し中の新仕様書（`docs/spec/`・2026-09-03〜）

**最初に [spec/README.md](spec/README.md) を読む。** 読者・作業目的ごとの最短ルートと、5文書の役割分担をここで確認する。

5文書がそろい、重複していた旧仕様書 6 本は `docs/archive/spec_history/` へ移した（2026-09-04）。
旧文書に固有だった内容は、消さずに新仕様書の該当箇所へ移設済み。
仕様の正本はこの 5 文書だけで、役割で分けており、**同じ内容を 2 つの文書に書かない**。

| 文書 | 役割 | 状態 |
|---|---|---|
| [spec/README.md](spec/README.md) | **仕様書の入口**。目的別の読書ルートと正本の役割分担 | 常に最初に読む |
| [spec/01_SOW.md](spec/01_SOW.md) | 作業範囲・非機能の目標値 | 初版あり |
| [spec/02_RD.md](spec/02_RD.md) | 業務ルール・ユースケース | 初版あり |
| [spec/03_TRD.md](spec/03_TRD.md) | **技術構成・実装方式**（第1部 現行 GAS ／ 第2部 GCP 移行後） | **両部そろった（2026-09-03）** |
| [spec/04_UIUX.md](spec/04_UIUX.md) | **画面の一覧・遷移・表示条件・UI 規約** | 初版あり（2026-09-03）|
| [spec/05_DATA_IF.md](spec/05_DATA_IF.md) | **データ構造の規約と API 契約**（キー・型・削除・エンドポイント） | 初版あり（2026-09-03）|

**整合確認（`docs/267` §4）は 2026-09-04 に実施済み。**その成果物が次の一覧で、5 文書には含めない。

| 文書 | 役割 |
|---|---|
| [268_SPEC_TRACEABILITY_2026-09-04.md](268_SPEC_TRACEABILITY_2026-09-04.md) | **トレーサビリティ一覧**（要件ID → 検証方法 → 実装の所在）。要件を足したら同じターンでここにも 1 行足す |

### ③-1b 仕様書の作り方（次回以降の標準）

| 文書 | 内容 |
|---|---|
| [266_SPEC_AUTHORING_PROMPT_v3.md](266_SPEC_AUTHORING_PROMPT_v3.md) | **仕様書作成プロンプト v3.0**（Gem 本体の XML）。v2.0 からの変更理由つき |
| [267_SPEC_AUTHORING_TEMPLATE_v3.md](267_SPEC_AUTHORING_TEMPLATE_v3.md) | **要件定義・設計テンプレート v3.0**（知識ファイル）。正本マトリクス方式 |
| [261_SPEC_CODE_DIFF_2026-09-03.md](261_SPEC_CODE_DIFF_2026-09-03.md) | **仕様書巻き直しの作業台帳**（仕様⇄コード差分 D-xx／不足情報とタスク G-xx。判定は operator 記入） |

### ③-2 個別機能の設計記録（現役）

新仕様書は「何を・なぜ」を書く。ここは**個別機能の設計判断の経緯**を残す文書で、役割が違うため重複しない。

| 文書 | 内容 |
|---|---|
| [03_DATA_MODEL.md](03_DATA_MODEL.md) | データモデル・ER（**ER ブロックは自動生成。手書き禁止**／AGENTS §4.6） |
| [06_DECISION_RECORDS.md](06_DECISION_RECORDS.md) | **決定記録 5 件を統合**（認証／公開ポータル／メールコンソール／年会費／申込統合） |
| [228_ROSTER_REDESIGN_2026-05-19.md](228_ROSTER_REDESIGN_2026-05-19.md) | 名簿出力の設計 |
| [246_DESIGN_MENU_BASED_CUSTOM_ROLES_RBAC_2026-05-28.md](246_DESIGN_MENU_BASED_CUSTOM_ROLES_RBAC_2026-05-28.md) | メニュー単位カスタムロール RBAC（全フェーズ完了） |
| [249_DESIGN_MEMBER_DELETE_CASCADE_ARCHIVE_2026-07-02.md](249_DESIGN_MEMBER_DELETE_CASCADE_ARCHIVE_2026-07-02.md) | 会員系削除の cascade アーカイブ |
| [251_DESIGN_LINE_POST_REQUEST_2026-05-21.md](251_DESIGN_LINE_POST_REQUEST_2026-05-21.md) | 公式 LINE 投稿依頼（旧 246。番号衝突のため 251 に改番） |
| [314_SYSTEM_SETTINGS_PATCH_VERIFICATION_2026-10-28.md](314_SYSTEM_SETTINGS_PATCH_VERIFICATION_2026-10-28.md) | **システム設定の差分保存と `clasp run` 切り分け**。機能群別・無書込みfixture、Windowsの巨大JSON制約、回帰修正後の本番検証必須条件 |
| [316_MEMBER_CONVERSION_INTEGRATED_DESIGN_2026-10-30.md](316_MEMBER_CONVERSION_INTEGRATED_DESIGN_2026-10-30.md) | **会員・職員の移行全体設計案**。後勝ち、データ異常の既存 Chat 通知、一括更新と失敗時の復旧、検証条件 |
| [319_TRAINING_REGISTRATION_PLAN_2026-11-01.md](319_TRAINING_REGISTRATION_PLAN_2026-11-01.md) | **研修登録画面の改修計画**。現状の確認（実装の誤り 5 件・状態を選べない）、operator 決定 A（下書きはアカウントごと・中止・受付停止）・B（受付は研修当日まで）・C（項目ごとのエラー表示）、作業順 |
| [324_TRAINING_FOLDER_RUNAWAY_PLAN_2026-11-09.md](324_TRAINING_FOLDER_RUNAWAY_PLAN_2026-11-09.md) | **研修ファイルの保存先フォルダの暴走作成**（10 分ごとに空の「研修案内状」を作る）の調査結果と計画（①止める・②fail-closed・③片付け・④残りの片付け・⑤撤去）。operator 承認待ち。段 2 はこの②の後 |
| [325_LOAD_TIME_SNAPSHOT_DESIGN_2026-11-12.md](325_LOAD_TIME_SNAPSHOT_DESIGN_2026-11-12.md) | **全体の読み込みが遅い問題**の実測（部品ごと・web app）・設計方針（画面用の完成品 JSON をスクリプトプロパティに置き doGet で埋め込む）・つまずき対策・優先順位・未決事項と理由（GCP 系は移行時に決める）。次は手順 0b |
| [341_MENU_SWITCH_NO_WAIT_DESIGN_2026-12-27.md](341_MENU_SWITCH_NO_WAIT_DESIGN_2026-12-27.md) | **メニューを切り替えても待たない設計（`docs/332` S5）**: 切り替えのたびの往復の実測、開いた画面を残す・書き込みの世代と 60 秒で裏で取り直す・最初の画面の後に先読み（同時に 2 画面）、目標 G1〜G4・規則 R1〜R6・採らない案（同時の往復をまとめる・localStorage） |
| [340_WRITE_DESIGN_UNIFICATION_2026-12-19.md](340_WRITE_DESIGN_UNIFICATION_2026-12-19.md) | **書き込みの設計原則の統一（全機能）**（未実装）: 改修済みの側の原則（確かめてから書く・1 回の一括書き込み・操作ID・外への作用は後）と全 106 本の書き込み action の適用状況、統一の前提になる制約（Sheets API の部品が公開・会員に無い・鍵はプロジェクトごと）、進め方と判断 D1〜D6。原則の正本は TRD §3.3 W1〜W8 |
| [339_TRAINING_CANCEL_AND_APPLICANT_IDENTITY_DESIGN_2026-12-02.md](339_TRAINING_CANCEL_AND_APPLICANT_IDENTITY_DESIGN_2026-12-02.md) | **研修の公開取消と外部申込者の同一性の設計**（未実装）: 現状の事実（同じ人の判定はメールだけ・申込ID が合言葉）、operator 決定 K1〜K4（メール＋氏名・表記ゆれは人が回収・プルダウン＋メールへ届くリンク）、作業順。正本は RD BR-23・BR-24 |
| [338_MASTER_PLAN_TRAINING_SPEED_2026-11-29.md](338_MASTER_PLAN_TRAINING_SPEED_2026-11-29.md) | **全体計画（計画の正本）**: 研修は「1 本目を本番で募集する」を完了条件に（段 2 は不要・止めているのは保存先・メール停止・未確認の 3 点）、速さの定石と応用技、AI が並行で進めること、**operator の一括の判断（D1〜D12・Q1〜Q9・X1〜X5）と作業（W1〜W8）**。付録に研修の見直しの調査と docs/307 残件の仕分け |
| [337_PUBLIC_DRIVE_STORAGE_DESIGN_2026-11-29.md](337_PUBLIC_DRIVE_STORAGE_DESIGN_2026-11-29.md) | 研修案内状・LINE 投稿資材の保存先を公開用の共有ドライブへ移す設計（標準の場所ボタン・LINE も開けないと止める・ダウンロードボタン・判断 J1〜J5） |
| [336_RELEASE_STATE_v376.150_2026-11-29.md](336_RELEASE_STATE_v376.150_2026-11-29.md) | **v376.150**: 環境の分離 E1〜E3・gas-src の 25 ファイル分割・Drive 移動ツール・ステージング用ツール。ステージングで確かめてから出した最初のリリース。本番 @460×2 / @218 / @317 |
| [335_RELEASE_STATE_v376.149_2026-11-15.md](335_RELEASE_STATE_v376.149_2026-11-15.md) | **v376.149**: コールドスタートでも 5 秒 S2。doGet に埋め込み・変わったときだけ送る取り直し・止めるスイッチ・常時計測・Drive 棚卸しツール。リリース直後のダッシュボード 5.1 秒。本番 @459×2 / @217 / @316 |
| [334_DRIVE_REORG_AND_STAGING_DESIGN_2026-11-15.md](334_DRIVE_REORG_AND_STAGING_DESIGN_2026-11-15.md) | Drive の整理（共有ドライブへの移動・元に戻す方法）とステージングの設計。棚卸しの結果 |
| [333_RELEASE_STATE_v376.148_2026-11-12.md](333_RELEASE_STATE_v376.148_2026-11-12.md) | **v376.148**: コールドスタートでも 5 秒 S1。完成品をプロパティに・時間トリガーで作り直し・マスタは REST 1 回・自動再試行の重複の是正。**冷えた状態のダッシュボード 23.1 秒 → 8.4 秒**。本番 @458×2 / @216 / @315 |
| [332_COLD_START_5SEC_DESIGN_2026-11-12.md](332_COLD_START_5SEC_DESIGN_2026-11-12.md) | **コールドスタートでも 5 秒の設計**。23 秒の内訳（マスタ全表 7.2 秒・自動再試行の重複ほか）、API を呼ぶ形のままでは下限 6 秒＝doGet への埋め込みが必須、完成品をプロパティに置き時間トリガーで温める、古くても先に出して裏で更新、判断事項 D1〜D4、段 S0〜S4 |
| [331_RELEASE_STATE_v376.147_2026-11-12.md](331_RELEASE_STATE_v376.147_2026-11-12.md) | **v376.147**: 件数バッジを初期データに同梱・設定のキャッシュ。**コールドスタートの実測**（約 20 秒はこちらの作りが原因・権限名のために全マスタ表を読む 7.2 秒ほか）。本番 @457×2 / @215 / @314 |
| [330_FIRST_SCREEN_ROUNDTRIP_DESIGN_2026-11-12.md](330_FIRST_SCREEN_ROUNDTRIP_DESIGN_2026-11-12.md) | **最初の画面までの往復を減らす設計**（A′: 件数バッジを初期データに同梱・③: 設定のキャッシュを書き込みの最下層で捨てる・B: doGet への埋め込みの道筋）。「並列の往復はまとめても速くならない」見込みの訂正つき |
| [329_RELEASE_STATE_v376.146_2026-11-12.md](329_RELEASE_STATE_v376.146_2026-11-12.md) | **v376.146**: 管理者認証を完成品 JSON で判定（会員全員分の認証表を読まない・ハッシュに触れない）。認証 744〜1,763 ms → 282〜699 ms。本番 @456×2 / @214 / @313 |
| [328_ADMIN_AUTH_SNAPSHOT_DESIGN_2026-11-12.md](328_ADMIN_AUTH_SNAPSHOT_DESIGN_2026-11-12.md) | **管理者認証の完成品 JSON の設計**（読み込みの遅さ 段 1 の①）。認証が会員全員分の認証表（362 行・ハッシュ入り）を毎回読み、上限超えでキャッシュが効いていなかった件の是正。スクリプトプロパティに管理者分だけ・鮮度の規則・テスト設計・計画 |
| [317_MEMBER_CONVERSION_TEST_PLAN_2026-10-31.md](317_MEMBER_CONVERSION_TEST_PLAN_2026-10-31.md) | **会員・職員移行のテスト計画**。一括更新方式の実地確認（P）、部品検証（I）、一時スプレッドシートでの隔離 E2E（E）、本番画面 E2E（S）と承認点 |

## ④ 運用・手順

| 文書 | 内容 |
|---|---|
| [09_DEPLOYMENT_POLICY.md](09_DEPLOYMENT_POLICY.md) | **デプロイ手順と fixed deployment の正本**。現行バージョンもここ |
| [04_DB_OPERATION_RUNBOOK.md](04_DB_OPERATION_RUNBOOK.md) | DB 操作手順 |
| [17_ROOT_CAUSE_ERROR_RESPONSE_PLAYBOOK.md](17_ROOT_CAUSE_ERROR_RESPONSE_PLAYBOOK.md) | 障害対応プレイブック |
| [36_DATA_PROTECTION_PROCEDURES.md](36_DATA_PROTECTION_PROCEDURES.md) | データ保護手順 |
| [37_GAS_QUOTAS_AND_LIMITS.md](37_GAS_QUOTAS_AND_LIMITS.md) | GAS クォータと制限 |
| [39_IMPLEMENTATION_BEST_PRACTICES_2026-03-31.md](39_IMPLEMENTATION_BEST_PRACTICES_2026-03-31.md) | 実装ベストプラクティス |
| [44_DEVELOPMENT_HANDOVER_PLAYBOOK_2026-04-04.md](44_DEVELOPMENT_HANDOVER_PLAYBOOK_2026-04-04.md) | 日次の開発引継ぎ運用 |
| [31_HANDOVER_TASK_TEMPLATE.md](31_HANDOVER_TASK_TEMPLATE.md) | 引継ぎタスクのテンプレート |
| [66_ROSTER_TEMPLATE_GUIDE_2026-04-10.md](66_ROSTER_TEMPLATE_GUIDE_2026-04-10.md) | 名簿テンプレート運用ガイド |
| [227_MAIL_KILL_SWITCH_2026-05-18.md](227_MAIL_KILL_SWITCH_2026-05-18.md) | メール送信キルスイッチ（4 階層ガード） |
| [ONBOARDING.md](ONBOARDING.md) | 新規参加者向けの導入 |

## ⑤ セキュリティ・第三者評価

| 文書 | 内容 |
|---|---|
| [171_PASSWORD_HASH_STANDARD_ALIGNMENT_2026-04-30.md](171_PASSWORD_HASH_STANDARD_ALIGNMENT_2026-04-30.md) | パスワードハッシュの標準整合 |
| [172_DEFERRED_SECURITY_BACKLOG_SECRET_MANAGER_KDF_2026-05-01.md](172_DEFERRED_SECURITY_BACKLOG_SECRET_MANAGER_KDF_2026-05-01.md) | **保留中だが破棄禁止のセキュリティ backlog**（AGENTS §4.3） |

## ⑥ 品質・テスト

| 文書 | 内容 |
|---|---|
| [portal/test-report.html](portal/test-report.html) | **テスト結果の実行記録（HTML）** |
| [260_SINGLE_SOURCE_AUDIT_2026-09-03.md](260_SINGLE_SOURCE_AUDIT_2026-09-03.md) | **単一情報源（DRY）棚卸し監査**（v376.67・実測ベース。正本レジストリは AGENTS §3） |
| [255_MAIL_SETTINGS_TEST_PLAN_2026-09-02.md](255_MAIL_SETTINGS_TEST_PLAN_2026-09-02.md) | メール設定のテスト計画（旧 248。番号衝突のため 255 に改番） |
| [244_WCAG_2.2_AA_CONFORMANCE_STATEMENT_2026-05-21.md](244_WCAG_2.2_AA_CONFORMANCE_STATEMENT_2026-05-21.md) | WCAG 2.2 AA 適合声明 |
| [245_UI_ACCESSIBILITY_REGRESSION_CHECKLIST_2026-05-21.md](245_UI_ACCESSIBILITY_REGRESSION_CHECKLIST_2026-05-21.md) | UI アクセシビリティ回帰チェックリスト |

## ⑦ GCP 移行（進行中）

| 文書 | 内容 |
|---|---|
| [250_GCP_MIGRATION_PARALLEL_RUN_PLAN_2026-07-07.md](250_GCP_MIGRATION_PARALLEL_RUN_PLAN_2026-07-07.md) | **移行計画全体の正本**。§12 が実装入口 |
| [08_GCP_SETUP_RUNBOOK_2026-02-28.md](08_GCP_SETUP_RUNBOOK_2026-02-28.md) | GCP セットアップ手順 |
| [239_OPERATOR_GCP_SECRET_MANAGER_SETUP_2026-05-20.md](239_OPERATOR_GCP_SECRET_MANAGER_SETUP_2026-05-20.md) | Secret Manager の operator 手順（保留中タスク用） |
| [240_DESIGN_CLOUD_RUN_ARGON2ID_2026-05-20.md](240_DESIGN_CLOUD_RUN_ARGON2ID_2026-05-20.md) | Cloud Run Argon2id 設計 |

> GCP 側の実装状態・再開手順は **GCP 作業場 `C:\VSCode\CloudePL\hirakatacitykyougikaiGCP` の `README.md` と `docs/*` が正本**（AGENTS §4.7）。

## ⑧ 直近のリリース記録

| 文書 | 内容 |
|---|---|
| [312_DB_MODEL_AUDIT_2026-10-25.md](312_DB_MODEL_AUDIT_2026-10-25.md) | **DB モデルの整合性監査（表の定義・ER・ID 参照・削除の連動・アーカイブ・テストデータ削除の分類を突き合わせる）。`npm run audit:db-model`・見つけた食い違いと判断** |
| [313_SCREEN_TEXT_TEMPLATES_2026-10-25.md](313_SCREEN_TEXT_TEMPLATES_2026-10-25.md) | **公開ポータルの文言: 案内文は定型文（T_画面文テンプレート）から選ぶ・見出しは空欄にできない・読むときに既定の文面で補わない（docs/307 F26 の本対応）** |
| [311_OFFICER_PERSON_REFERENCE_2026-10-25.md](311_OFFICER_PERSON_REFERENCE_2026-10-25.md) | **役員まわり 4 表（役員・口座・請求・支払い）の人物の参照をそろえる。T_支払い に職員ID・紐づけ変更を人単位に・影響範囲の一覧（docs/307 F31 本対応）** |
| [309_MASTER_HARDCODE_INVENTORY_2026-10-19.md](309_MASTER_HARDCODE_INVENTORY_2026-10-19.md) | **M_ マスタの値の直書き棚卸し（選択肢 27 群・名称表・許可値）。公開ポータルの発送方法 `MAIL` 不具合。再実行は `npm run audit:master-hardcode`** |
| [306_TEST_VIEWPOINT_UNLINKED_AND_SILENT_2026-10-13.md](306_TEST_VIEWPOINT_UNLINKED_AND_SILENT_2026-10-13.md) | **観点表「表示されているのに結び付いていない／黙って失敗する」と全体調査・修正計画。緊急 7 件（研修申込の例外・Drive ファイル削除・他事業所の職員書き換え 等）** |
| [307_REMAINING_FINDINGS_INVENTORY_2026-10-14.md](307_REMAINING_FINDINGS_INVENTORY_2026-10-14.md) | **調査で見つけたものの残り 50 件＋新規 9 件の全件一覧と仕分け（黙って失敗する・画面の誤解・境界）。承認の排他なし・退会後もログインが残る 等** |
| [305_TEST_PUBLIC_STAFF_PRIVACY_2026-10-13.md](305_TEST_PUBLIC_STAFF_PRIVACY_2026-10-13.md) | **公開ポータル 職員の照合方式のテスト観点表と結果（Playwright MCP・31 項目すべて合格。テスト中に見つけた不具合 8 件を修正。本番確認はリリース後）** |
| [304_THIRD_PARTY_EVALUATION_2026-10-12.md](304_THIRD_PARTY_EVALUATION_2026-10-12.md) | **第三者評価（v376.121・会員管理／メール送信／認証認可）。High 3・Medium 6・Low 8。公開本人確認が公開情報で通る・会員状態の監査ログ欠落 等** |
| [303_TEST_DATA_RULE_AND_PURGE_2026-10-11.md](303_TEST_DATA_RULE_AND_PURGE_2026-10-11.md) | **テストデータのルール（★＋@example.invalid）と物理削除の設計。全 28 表の扱い・止まる条件・置き換えた旧ツール** |
| [302_OPERATOR_CHECKS_2026-10-10.md](302_OPERATOR_CHECKS_2026-10-10.md) | **操作者確認の棚卸し（Playwright MCP・16 項目 PASS）と、見つかった不具合 9 件（保守ツールの認可漏れ 等）** |
| [300_STAFF_FLOW_AUDIT_2026-10-08.md](300_STAFF_FLOW_AUDIT_2026-10-08.md) | **職員の追加・変更・除籍の仕様照合。実装 4 件・仕様 1 件を修正（認証アカウント未作成／代表者通知が届かない 等）** |
| [299_SAVE_PATH_DEFECTS_2026-10-04.md](299_SAVE_PATH_DEFECTS_2026-10-04.md) | **保存経路の欠陥 2 件（事業所番号が書かれない／空のCM番号にログインIDを捏造）** |
| [298_POLICY_WORKSPACE_AND_GCP_GATE_2026-10-03.md](298_POLICY_WORKSPACE_AND_GCP_GATE_2026-10-03.md) | **開発拠点と GCP 移植可能性ゲート（方針）。AGENTS.md §4.7/§4.8 から移送** |
| [297_RULES_INVENTORY_2026-10-02.md](297_RULES_INVENTORY_2026-10-02.md) | **常設指示 条文棚卸し 211 件（生成物・`node scripts/inventory-rules.mjs`）。落とす判断は operator** |
| [296_RULES_ARCHITECTURE_DESIGN_2026-10-02.md](296_RULES_ARCHITECTURE_DESIGN_2026-10-02.md) | **グランドルール再構築の設計（強制=npm/Hook・想起=Skill・常設=AGENTS・能力=MCP の層分け）** |
| [295_WORK_RECORD_2026-10-02.md](295_WORK_RECORD_2026-10-02.md) | **作業記録 v376.100→v376.110（繰り返し現れた 5 つの型。グランドルール見直しの材料）** |
| [294_VALIDATION_AUDIT_2026-10-02.md](294_VALIDATION_AUDIT_2026-10-02.md) | **バリデーション検査表（51件）と DB リレーション検査（7件）— 仕様未達 6 件・図と実装のドリフト 0 件** |

> **これ以前のリリース記録は [`archive/release_history/`](archive/00_ARCHIVE_INDEX.md) に移した**（169 件）。
> 「いつ何が入ったか」は release-notes-2026.md を見れば足りる。個別の詳細が要るときだけアーカイブを開く。

---

## 運用ルール

- 新しいリリース記録を追加したら、**直近 3 件だけをこの索引に残し、古いものは `archive/release_history/` へ移す**。
- 一過性の記録（修正記録・インシデント・引継ぎスナップショット）は、完了した時点で `archive/` へ移す。
- 文書を移動したら、この索引と [アーカイブ索引](archive/00_ARCHIVE_INDEX.md) を同ターンで更新する（AGENTS §3 の同期則）。
- 文字コードは UTF-8 固定（AGENTS §3）。
