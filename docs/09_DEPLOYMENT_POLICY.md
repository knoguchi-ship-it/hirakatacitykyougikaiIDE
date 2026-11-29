# Deployment Policy

Updated: 2026-11-08
Production: `v376.150` / integrated-public `@460` x2 / member split `@218` / admin split `@317`

> Current deployment IDs and versions are summarized in `HANDOVER.md`. This document defines the release procedure; older per-release entries below are historical records.

## 1. Purpose

- Keep member, public, and admin URLs stable.
- Sync every fixed deployment on each production release.
- Use terminal `clasp redeploy` as the standard production path.
- Avoid Apps Script UI manual deployment edits except for emergency recovery.
- Record deployment evidence in release state documents.

## 2. Fixed Deployment IDs

### Integrated public project

| Purpose | Deployment ID | Current version（正本は `HANDOVER.md`。ここは更新しない） |
|---|---|---|
| Legacy member portal deployment | `AKfycbywpWoYxij6A-ZunIeBjG1Q8qX78PMMTsT3frx1cM5PJ2nAuZpz81KruXb5LIvWgbQx` | → `HANDOVER.md` |
| Public portal | `AKfycbxyuUXgK1oHUDMahQjluiL-gcrMK0qV0FWLFYaYBqGxlRSg9NhvmbyQRyf0dvaqg7Zp` | → `HANDOVER.md` |

### Split projects

| Purpose | Script ID | Deployment ID | Current version（正本は `HANDOVER.md`） | Access |
|---|---|---|---|---|
| member | `1ZKFJKNr4IzbguZvO4KbtSOE1BzkrzOG8OV2tF0RFdk28EnZTCL4Sx3dJ` | `AKfycbxd_6HlH5aWLhxYOtLUHehI3ODiHg4fpc5SCzNdEBIDbDpaBuU3KTuqDRbeBmhWZxSQ_g` | → `HANDOVER.md` | `ANYONE_ANONYMOUS` |
| admin | `1tlBJ-OJjqNQQxzb5tY3iRUlS4DmQD9sYqw5j842tXD1SPVHutBUeKTRi` | `AKfycbwSCTTyvWY_cFG764XawdbqA8r0qxYbav4aDZ-BK9rRmvXHoUXrKQnQ9egRGqWcx4Os` | → `HANDOVER.md` | `DOMAIN` |

## 3. Standard Release Steps

### Pre-check

```bash
git status --short
git diff
npm run security:audit
npm run security:public-boundary
npm run security:split-boundary
npm run typecheck
npm run build:gas
```

If the release changes password verifier / credential generation, confirm the following before push / version / redeploy:

- `PASSWORD_HASH_PEPPER_V1` is set in integrated/public, member split, and admin split Apps Script projects with the same strong random value.
- The pepper value is not displayed, logged, pasted, or written to Git, docs, handover, generated files, terminal logs, or chat.
- `.env` is not the Apps Script production runtime source of truth. If used locally, it remains uncommitted and no value is documented.

If the release enables Google Chat membership notifications, confirm the following before enabling the setting in the admin UI:

- `CHAT_MEMBERSHIP_WEBHOOK_URL` is set independently in integrated/public, member split, and admin split Apps Script projects. The value is never copied to `T_システム設定`, source code, generated files, logs, release notes, or chat.
- The notification is first left globally disabled. After deployment and the property setup, enable it in the admin UI and perform one operator-controlled non-production-impacting verification.
- A delivery failure must remain non-blocking: it may be logged only as a status, and must not fail a membership request or approval.

If the release affects split projects, also run:

```bash
npm run build:gas:member
npm run build:gas:admin
npm run security:split-boundary
```

### Regression repair production verification

When a previously passing local regression test fails for a reason other than the Windows
`clasp run --params` JSON-size limit, do not close the repair after the local fix. After the
relevant local tests, generated-artifact checks, and `npm run prerelease` pass, deploy through
the normal approval-gated release process and verify the affected behavior in production.

- Default to a read-only or dry-run production verification. A setting-save path may use the
  `checkSystemSettingsPatch` fixture runner only when the detailed conditions in `docs/314`
  are met; its required result is `writes=0`.
- If a write is indispensable, follow `/dbops`: operator approval, before/after snapshots,
  marked ★ test data, and cleanup are mandatory.
- If production verification cannot be performed, record it as unverified in `HANDOVER.md` and
  the release record. It is not a completed repair or release.

The JSON-size-specific diagnostic design, fixture contract, and result interpretation are the
single source of truth in `docs/314_SYSTEM_SETTINGS_PATCH_VERIFICATION_2026-10-28.md`.

### Schema migration step (mandatory when DB schema columns change)

When a release adds, inserts, removes, or renames columns in any table or master sheet
(i.e. when `DB_SCHEMA_VERSION` is bumped or `テーブル定義` / `マスタ定義` is changed):

1. Before push, write or update `runRebuildSchemaForV<N>` (an explicit `clasp run` entry) for
   the new schema version. It must be safe to re-run and must call `initializeSchema_(ss)`.
2. After `clasp push` to the admin split project, run
   `npx clasp run runRebuildSchemaForV<N>` from `gas/admin/` so that
   `writeSheetHeaders_` and `normalizeTableColumns_` actually shift existing data rows
   into the new column layout. The `initializeSchemaIfNeeded_` runtime path is **not** a
   substitute - it can be skipped by the cached `SCHEMA_INITIALIZED_VERSION_KEY` property
   on certain code paths (this was the root cause of the 2026-05-12 schema-shift incident,
   `docs/204`).
3. Inspect Apps Script execution logs for any `auditDeleteFlagColumns_: schema-drift suspected`
   or `writeSheetHeaders_: schema drift detected` log entries. Both are surfaced as
   `Logger.log` warnings by the v342 sanity check. Investigate any non-zero report before
   proceeding to `clasp version`.
4. Record the manual rebuild result in the release state document.

### Push and Version

**Push all three first, then version.** Do not interleave push and version per project.
On 2026-10-10 the admin push failed unnoticed, `create-version` still ran, and admin `@287` was
created from old code (never used). Since 2026-10-11 this is enforced:

```bash
npm run release:push   # pushes public → member → admin; records success only if all three pushed
```

- Direct `clasp push` is denied by the PreToolUse hook (`.claude/hooks/guard-bash.mjs` H5).
- `clasp create-version` is denied unless the files match the push record for **all three** projects (H6).
- The script also requires prerelease to have passed on HEAD and the generated files to be committed.

```bash
npx clasp create-version "<release note>"                      # repo root = integrated/public
cd gas/member && npx clasp create-version "<release note>"
cd gas/admin  && npx clasp create-version "<release note>"
```

### Fixed Deployment Sync

```bash
npx clasp redeploy AKfycbywpWoYxij6A-ZunIeBjG1Q8qX78PMMTsT3frx1cM5PJ2nAuZpz81KruXb5LIvWgbQx --versionNumber <version> --description "<release note>"
npx clasp redeploy AKfycbxyuUXgK1oHUDMahQjluiL-gcrMK0qV0FWLFYaYBqGxlRSg9NhvmbyQRyf0dvaqg7Zp --versionNumber <version> --description "<release note>"

cd gas/member
npx clasp redeploy AKfycbxd_6HlH5aWLhxYOtLUHehI3ODiHg4fpc5SCzNdEBIDbDpaBuU3KTuqDRbeBmhWZxSQ_g --versionNumber <version> --description "<release note>"

cd ../admin
npx clasp redeploy AKfycbwSCTTyvWY_cFG764XawdbqA8r0qxYbav4aDZ-BK9rRmvXHoUXrKQnQ9egRGqWcx4Os --versionNumber <version> --description "<release note>"
```

### Verification

After redeploying and updating `HANDOVER.md`:

```bash
npm run release:verify   # reads the 4 fixed deployments and checks they match HANDOVER.md's 本番 line
```

The deployment IDs used by the scripts and hooks are defined once in `scripts/release-config.mjs`;
`npm run test:guards` fails if they drift from the table in §2.

Real-browser verification is performed by the operator by default. The agent records code-level verification, build results, Apps Script command results, and browser-side confirmation points.

## 4. Done Criteria

- `git diff` and `git status --short` reviewed before push.
- Untracked files classified as tracked target or allowed local/generated artifact.
- `npm run security:audit` has no high or critical findings.
- `npm run security:public-boundary` passes for integrated/public artifacts.
- `npm run security:split-boundary` passes for member/admin split artifacts when split projects are built or released.
- Password verifier / credential generation releases include confirmed `PASSWORD_HASH_PEPPER_V1` setup in all 3 Apps Script projects without recording the value.
- Google Chat membership notification releases include confirmed `CHAT_MEMBERSHIP_WEBHOOK_URL` setup in all 3 Apps Script projects without recording the value; the notification remains disabled until that setup is complete.
- `npm run typecheck` passes.
- Required build commands pass.
- `clasp push`, `clasp version`, and `clasp redeploy` succeed.
- `npx clasp deployments --json` confirms every fixed deployment points to the intended version.
- `HANDOVER.md`, this deployment policy, document index, and release state are updated.
- Browser-side residual checks are listed if not performed by the agent.

## 5. Prohibited Actions

- Do not use `clasp deploy --deploymentId` for production updates.
- Do not update only one fixed deployment.
- Do not call a release complete before source documents are updated.
- Do not use Apps Script UI deployment edits as the default path.
- Do not change production deployment IDs without recording the reason.
- Do not run `seedDemoData` against production without full backup and explicit approval.
- Do not redeploy historical admin split `@47` physical pruning output.

## 5.5 Staging（2026-11-15・`docs/334` §10・TRD §1.8）

- ステージングは本番とは別の 3 プロジェクト（public / member / admin）で、deployment は各 1 本。ID の正本は `scripts/release-config.mjs` の `STAGING_PROJECTS`（本番の `CLASP_PROJECTS` とは別の一覧）。本番の ID が混ざると `release:staging` が最初に止まり、`test:release-staging` が落ちる。
- 出し方は `npm run release:staging`。この HEAD で prerelease が通っていることが前提。本番と同じ生成物を `.tmp/staging/<key>/` に写し、push → 版 → deployment の向け替えまで 1 回で行う。本番の `.clasp.json` と本番の deployment には触れない。
- ステージングの deployment も、最初の 1 本は operator が Apps Script の画面で作る（`clasp deploy` は全形式禁止のまま・hook H1）。
- 本番でないプロジェクトでは、コードが本番の DB・本番の pepper を使わず、メールも送らない（TRD §1.8 E1〜E3）。本番かどうかはスクリプト ID で決まる。
- 推奨の順番: build → prerelease → `release:staging` → ステージングで確かめる → `release:push` → 本番の版 → 4 本の同期。

## 6. Current Recorded State

### 2026-11-29 v376.150 ← current production

- Scope: 環境の分離 E1〜E3（TRD §1.8・本番のスクリプト ID では従来どおり）・gas-src を 25 ファイルへ分割（動きは同じ）・Drive 整理の移動ツール・ステージング用の保守ツール（本番では動かない）。ステージングで確かめてから出した最初のリリース。詳細 docs/336。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @460 x2 / member @218 / admin @317.
- Verification: prerelease PASS（HEAD fba69149）。公開 a11y 違反 0・responsive 7/7。管理 E2E はログイン切れで再実行待ち。
- Rollback: integrated/public @459 x2 / member @217 / admin @316（v376.149）。

### 2026-11-15 v376.149

- Scope: コールドスタートでも 5 秒 S2（docs/332 §13）。管理の doGet で初期データを埋め込み、表示の後に refreshAdminBoot を 1 回（変わったときだけ送る）。マスタの上限を管理 60 分。止めるスイッチ ADMIN_BOOT_DISABLED・常時計測 [perf]。Drive 整理の棚卸しツール inventoryDriveAssets_LOG（docs/334）。詳細 docs/335。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @459 x2 / member @217 / admin @316.
- Verification: prerelease PASS（HEAD d2dc5812）。リリース直後のダッシュボード 5.1 秒・応答 no-store。公開 a11y 違反 0・responsive 7/7。
- Rollback: integrated/public @458 x2 / member @216 / admin @315（v376.148）。埋め込みだけ止めるならプロパティ ADMIN_BOOT_DISABLED=true（ロールバック不要）。

### 2026-11-12 v376.148

- Scope: コールドスタートでも 5 秒 S1（docs/332）。完成品（マスタ・設定・ダッシュボード）をプロパティに置き、時間トリガー refreshSnapshotsJob（10 分ごと）で作り直す。マスタは REST 1 回。認証の上限 60 分・権限名とロール入り。自動再試行は先に返った方を使う。詳細 docs/333。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @458 x2 / member @216 / admin @315.
- Triggers: setupScheduledTriggers を実行済み（dailyWithdrawalPolicyTrigger・refreshSnapshotsJob・processPendingThumbnails）。
- Verification: prerelease PASS（HEAD a8be391b）。冷えた状態のダッシュボード 23.1 秒 → 8.4 秒。公開 a11y 違反 0・responsive 全 PASS。
- Rollback: integrated/public @457 x2 / member @215 / admin @314（v376.147）。事前処理は不要（HEAD も戻すならトリガーを作り直す・docs/333）。

### 2026-11-12 v376.147

- Scope: 件数バッジを初期データに同梱（A′）・設定のキャッシュ（表示の読みだけ・書き込みの最下層で捨てる）。詳細 docs/331・設計 docs/330。コールドスタートの実測（約 20 秒はこちらの作りが原因）も docs/331 §3。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @457 x2 / member @215 / admin @314.
- Verification: prerelease PASS（HEAD a0129f1b）。管理のログイン・ダッシュボード・件数の同梱（0 件）を確認。
- Rollback: integrated/public @456 x2 / member @214 / admin @313（v376.146）。事前処理は不要。

### 2026-11-12 v376.146

- Scope: 管理者認証を完成品 JSON（管理プロジェクトのスクリプトプロパティ）で判定。会員全員分の T_認証アカウント（ハッシュ入り）を毎回読み、上限超えのキャッシュが効いていなかった件の是正。Drive の反映遅れの計測ツール。詳細 docs/329・設計 docs/328。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @456 x2 / member @214 / admin @313.
- Verification: prerelease PASS（HEAD 1972fec9）。管理のログイン・API 3 種×3 回成功、認証 744〜1,763 ms → 282〜699 ms。公開 a11y 違反 0・responsive 全 PASS。
- Rollback: integrated/public @455 x2 / member @213 / admin @312（v376.145）。事前処理は不要。

### 2026-11-12 v376.145

- Scope: 読み込みの遅さ 手順 0b（web app 経由で部品ごとの時間をログへ・__profile のときだけ・応答は変えない）。一度きりの保守ツール 7 本を撤去。詳細 docs/327・結果 docs/325 §6.6。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @455 x2 / member @213 / admin @312.
- Verification: prerelease PASS（HEAD 5bcc65ff）。公開 a11y 違反 0・responsive 7 VP。管理 API 3 種×3 回成功。
- Rollback: integrated/public @454 x2 / member @212 / admin @311（v376.144）。事前処理は不要。

### 2026-11-12 v376.144

- Scope: 研修ファイルの保存先フォルダを黙って作らない（fail-closed・docs/324 ②）。2026-05 から 10 分ごとに空の「研修案内状」フォルダが作られていた（5,813 個）。設定画面の説明文。一度きりの保守ツール（空フォルダの片付け・移行の作業シート 4 枚の削除・読み込み速度の計測）を admin maintenance.gs に同梱。詳細 docs/326。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @454 x2 / member @212 / admin @311.
- Verification: prerelease PASS（HEAD 3a326d89）。公開 a11y 違反 0・responsive 7 VP。管理は docs/326。
- Rollback: integrated/public @453 x2 / member @211 / admin @310（v376.143）。事前処理は不要。デプロイを戻しても定期処理は直ったまま（時間トリガーは push 済みの HEAD で動く）。**HEAD を v376.143 のコードに戻して push すると空フォルダの作成が再発する**。

### 2026-11-08 v376.143

- Scope: 既存のデモ研修を本番で消した（operator 承認・研修 5・申込 8 行）ので、一度きりの previewDemoTrainingPurge_LOG / executeDemoTrainingPurge_APPLY と DEMO_* を撤去。研修の物理削除は印のある研修だけ。詳細 docs/323。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。
- Fixed deployments: integrated/public @453 x2 / member @211 / admin @310.
- Verification: prerelease PASS（HEAD bb2d95af）。release:verify 一致。clasp run で previewTrainingTestDataPurge_LOG 成功・previewDemoTrainingPurge_LOG は「Script function not found」。E2E は docs/323。
- Rollback: integrated/public @452 x2 / member @210 / admin @309（v376.142）。事前処理は不要（戻してもデモ研修はもう無い）。

### 2026-11-04 v376.142

- Scope: 開催日時の厳密な確認・日付を確かめられない研修は受付と取消を止める（fail-closed）・研修一覧のキャッシュの鍵の食い違い（v376.141 の不具合・保存後も最大 10 分古い）を是正・研修専用の物理削除ツールと既存デモ研修の一度きりの削除ツール（admin maintenance.gs）・旧研修ドライランの撤去。詳細 docs/322。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。表・列の変更なし。
- Fixed deployments: integrated/public @452 x2 / member @210 / admin @309.
- Verification: prerelease PASS（HEAD 26b731d0）。公開 a11y 違反 0・responsive 7 VP 合格。release:verify 一致。管理 API の読み取り成功（MCP）。test:responsive:admin 56/56（ログインの取り直し後）。
- Rollback: integrated/public @451 x2 / member @209 / admin @308（v376.141）。スキーマが同じなので事前処理は不要。

### 2026-11-02 v376.141

- Scope: 研修登録の段 1（docs/319 §5・§6）。入力の確認をまとめて示す（画面とサーバーで共有）・受付と取消は開催日の当日 23:59（日本時間）まで・申込開始日 ≦ 締切日 ≦ 開催日・定員の切替（無効＝定員なし）・研修登録者は自分の研修だけ操作（他者の研修は閲覧のみ・削除と復元は不可）。締切日が日本時間 13:59 に終わっていた不具合を是正。詳細 docs/321。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。表・列の変更なし。
- Fixed deployments: integrated/public @451 x2 / member @209 / admin @308.
- Verification: prerelease PASS（HEAD c0ad7b3f）。test:training-registration 22。公開 a11y 違反 0・responsive 7 VP×3 画面合格。test:responsive:admin 56/56。
- Rollback: integrated/public @450 x2 / member @208 / admin @307（v376.140）。スキーマが同じなので事前処理は不要。

### 2026-11-01 v376.140

- Scope: 画面修正 3 件（詳細を閉じる 7 操作の成功表示を一覧の上に・職員→個人モーダルの文言・継続年数を暦の満年数に）。最後の在籍職員の職員→個人は、事業所あての処理待ちの変更申請（入会申込を除く）があれば書き込む前に止める（`docs/316` §2 の 7）。詳細 `docs/320`。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。表・列の変更なし。
- Fixed deployments: integrated/public @450 x2 / member @208 / admin @307.
- Verification: prerelease PASS（HEAD 0bf95c54）。公開 a11y 違反 0・responsive 7 VP×3 画面合格。test:responsive:admin 56/56。未検証: 成功表示・文言・継続年数の本番目視、最後の在籍職員で止まることの本番画面確認、test:responsive:member。
- Rollback: integrated/public @449 x2 / member @207 / admin @306（v376.139）。スキーマが同じなので事前処理は不要。

### 2026-11-01 v376.139

- Scope: 会員・職員の移行（S46）を作り直した（全表の構造確認・処理待ち変更申請での停止・Sheets API の 1 回の一括更新・操作IDで二重実行防止・往復で同じ会員IDに戻る・往復前の入会日を移行の記録に残す）。会員IDの生成を 1 始まりに。`docs/307` のローカル修正（F24・F44・F45・F47・F50・F53・F54・F57・F58・E7・S45・S33・人物参照）。詳細 `docs/318`。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。表・列の変更なし。
- Fixed deployments: integrated/public @449 x2 / member @207 / admin @306.
- Verification: prerelease PASS。隔離 E2E（実 GAS・一時スプレッドシート）20/20。公開 a11y 違反 0・responsive 7 VP×3 画面合格。管理画面の初回 15.9 秒・読み取り API 6 本 success。会員ログイン画面は初回 88 秒・以後 3〜5 秒。test:responsive:admin 56/56。未検証: 移行の本番画面 E2E（S）。
- Rollback: integrated/public @448 x2 / member @206 / admin @305（v376.138）。スキーマが同じなので事前処理は不要。

### 2026-10-28 v376.138

- Scope: 管理のシステム設定を全量ではなく差分だけ保存する。異なるキーの同時編集は互いを上書きせず、同じキーは後勝ち。メール件名・本文の空欄を保存・読取り・送信の各経路で拒否し、既定文面での補完を廃止。管理専用・無書込みの `checkSystemSettingsPatch` と Windows の JSON 引用符を保つ fixture ランナーを追加。公開ポータルのプライバシーポリシーリンクは 24px 以上のタップ領域にした。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。表・列の変更なし。
- Fixed deployments: integrated/public @448 x2 / member @206 / admin @305.
- Verification: 4 段階ビルド、`npm run prerelease`、GAS 生成物同期・設定回帰・action配線・文書整合を通過。公開 a11y は違反 0、公開 responsive は 7 viewport × 3 画面で横スクロール 0・24px 未満ターゲット 0・console error 0。無書込み fixture はoperator承認のうえ実行したが、4群とも `FIXTURE_RESPONSE_INVALID`（clasp 3.4.1出力の解析不整合）で、妥当性・`writes=0` は未確認。管理・会員 E2E は未実施。
- Rollback: integrated/public @447 x2 / member @205 / admin @304（v376.137）。スキーマが同じなので事前処理は不要。

### 2026-10-26 v376.137

- Scope: F26（docs/313）の実装の見直しで見つけた 6 件。①設定の保存（updateSystemSettings_）は、すべて確かめてから書く（以前は年会費・スクリプトプロパティ 2 つを検証の途中で書き、後の検証で止まっても一部だけ変わった）②見出しなど 19 項目の空欄はまとめて 1 回で知らせ、「表示する」の切り替えがある項目にだけ「チェックを外す」と案内。管理画面に（必須）とその場の指摘 ③定型文の編集がすぐ公開ポータルに出ることを画面に明示（operator 決定・案 (a)）④「使用中」（保存済み）と「選択中（未保存）」を分け、どちらも削除不可 ⑤定型文の保存・削除と設定の保存をスクリプトのロックの中で ⑥同じ用途に同じ名前の定型文は不可。設定の同時保存は後勝ち（operator 決定・docs/313 §4.1）。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。表・列の変更なし。
- Fixed deployments: integrated/public @447 x2 / member @205 / admin @304.
- Verification: prerelease PASS（test:screen-text-templates 13。新しい 2 件は直す前の 3 関数に差し替えると落ちる）。公開 a11y 違反 0。公開 responsive 7 VP×3 画面で横スクロール 0。ただし「プライバシーポリシーについて」のリンクが高さ 15px でタップ対象の基準（24px）未満と出る（公開ポータルは今回変えていない＝以前から。HANDOVER の残課題）。test:responsive:admin 56/56・console エラー 0。
- 未確認: 設定の保存・定型文の追加・編集・削除の本番操作（書き込み）。
- Rollback: integrated/public @446 x2 / member @204 / admin @303（v376.136）。スキーマが同じなので事前処理は不要。

### 2026-10-25 v376.136

- Scope: v376.135 の移し替え（seedScreenTextTemplates_）の穴を塞ぐ。前の版へ戻すと旧い整備が `T_画面文テンプレート` を定義に無いシートとして消し、設定には古い ID だけが残る。その後また上げたとき、作り直した定型文に付け替えず案内文が空になっていた。定型文が 1 件も無い用途は、必ず作った 1 件に付け替える（test:screen-text-templates 11・修正前の生成物では落ちる）。
- Schema: 据え置き（2026-10-25-screen-text-templates-v376.135）。本番は整備済みで、今回の修正は次に整備が走るときだけ効く。
- Fixed deployments: integrated/public @446 x2 / member @204 / admin @303.
- Verification: prerelease PASS（test:screen-text-templates 11）。公開 a11y 違反 0・responsive 7 VP×3 画面（1 回目はコールドスタートで 1 VP タイムアウト、再実行で 0）。test:responsive:admin 56/56 PASS（2026-10-26・storageState 取り直し後）。管理画面「システム設定 → 公開ポータル → 入会完了画面の文言設定」に定型文の選択 4 つ（各「移行時の文面」・本文の表示あり・警告なし）、360px で横スクロールなし（MCP・読むだけ）。
- Rollback: integrated/public @445 x2 / member @203 / admin @302（v376.135）。

### 2026-10-25 v376.135

- Scope: docs/313（docs/307 F26 の本対応）。入会完了画面の案内文 4 用途を `T_画面文テンプレート` から選ぶ（設定には ID だけ）。見出し・説明・ボタン名 19 項目は空欄で保存できない・読むときの補完をやめた。画面側の既定の文面 3 か所を削除。公開ポータルは設定の取得に失敗したら再読み込みの案内。
- Schema: `DB_SCHEMA_VERSION` = 2026-10-25-screen-text-templates-v376.135。リリース前に本番 DB のコピーでリハーサル OK（既存データの変化 0・2 回目 0・シート 1 追加・設定 4 行追加・書いて読む 83 列）。初回の管理画面表示 114 秒（再試行の帯なし）。
- Fixed deployments: integrated/public @445 x2 / member @203 / admin @302.
- Verification: prerelease PASS（test:screen-text-templates 10・audit:db-model 表 46 / 食い違い 0）。本番: 表示される文言 23 項目（案内文 4・見出しなど 19）がリリース前と完全一致・定型文 4 件（各用途 1 件・選択済み）・警告 0。リリース後のリハーサル（整備済みの本番 DB のコピー）OK: 変化 0・2 回目 0・書いて読む 83 列。
- Rollback: integrated/public @444 x2 / member @202 / admin @301（v376.134）。旧い本文のキーは書き換えていないので、前の版はそのまま旧い文面を読む（表示は変わらない）。**ただし前の版の整備（cleanupNonSchemaSheets_）は `T_画面文テンプレート` を定義に無いシートとして消す**ので、リリース後に追加・編集した定型文は失われる。また上げるときは v376.136 以降で（移し替えが作り直して付け替える）。

### 2026-10-25 v376.134

- Scope: 先頭の 0 が消えた電話番号を戻す保守ツール（previewPhoneZeroRepair_LOG / executePhoneZeroRepair_APPLY・docs/04 §5.2.3）。v376.133（@443×2 / @201 / @300）で入れたが、本番の確認で 10 桁の判定がゆるい（999… の 10 桁が対象）と分かり、実行せずに v376.134 で 50 / 70 / 80 / 90 始まりに絞った。
- Schema: 据え置き（2026-10-25-text-columns-v376.132）。
- Fixed deployments: integrated/public @444 x2 / member @202 / admin @301. admin の redeploy は v376.133・v376.134 とも 1 回目 `Requested entity was not found.`、再実行で成功。
- Verification: prerelease PASS（test:phone-zero-repair 3）。本番で確認 14 セル → 実行 14・残り 0。会員 218 件の全項目を前後で比べ、変わったのは対象の 10 項目だけ（残る 3 セルは一覧に出ない論理削除済みの会員、1 セルはアーカイブ。ツールの数え直しで残り 0）。
- Rollback: integrated/public @442 x2 / member @200 / admin @299（v376.132）。直した値はそのまま残る（監査ログ PHONE_ZERO_REPAIR に変更前後）。

### 2026-10-25 v376.132

- Scope: 数字の文字列の列（TEXT_FORMAT_COLUMNS_: 振込口座のコード・口座番号、電話 / FAX / 郵便番号 / CM 番号 / 事業所番号 / ログインID）を書式なしテキストに（先頭の 0 が消えていた）。口座の桁数をサーバでも確かめる。申込から作った★テスト事業所を物理削除の対象に（docs/311 §5.5）。
- Schema: `DB_SCHEMA_VERSION` = 2026-10-25-text-columns-v376.132。リリース前に本番 DB のコピーでリハーサル OK（変化 0・2 回目 0・書いて読む 83 列・同じ数字の文字列へ 797 セル。1 回目は比較の誤りで NG → 比較を直して OK）。初回の管理画面表示 約 91 秒（再試行の帯なし）。
- Fixed deployments: integrated/public @442 x2 / member @200 / admin @299.
- Verification: prerelease PASS（test:text-column-format 5・test:officer-person 11・test:test-data-purge 14・test:schema-normalization 16・audit:db-model 観点 8）。本番（読むだけ）: 会員 218・CM 番号 / ログインID / 事業所番号の桁数の分布がリリース前と同じ（すべて文字列）・役員 8・支払い 0・メール配信 LIVE / Chat 通知 ON のまま。リリース後のリハーサル（整備済みの本番 DB のコピー）OK: 変化 0・2 回目 0・書いて読む 83 列・同じ数字の文字列への変換 0（本番で整備済み）。公開 a11y 違反 0・responsive 7 VP×3 画面（初回はコールドスタートで 1 VP タイムアウト、再実行で 0）。test:responsive:admin 56/56 PASS（storageState 取り直し後・横スクロール 0・console エラー 0）。
- Rollback: integrated/public @441 x2 / member @199 / admin @298（v376.131）。列の追加は無いので見出しの事前処理は不要。書式なしテキストになった列はそのまま残る（古いコードでも文字列として読む）。

### 2026-10-25 v376.131

- Scope: 役員まわり 4 表（T_役員・T_振込口座・T_請求・T_支払い）の人物の参照をそろえる。`T_支払い` 末尾に職員ID（受取人は役職者本人）・判定を共通関数へ・紐づけ変更を人単位に（`docs/311`）。`docs/307` §4-4（F21 承認画面に今の値・F23 復元できない旨・F26 完了画面の既定文面・F51/E8・F52 宛名リスト）。DB モデル監査 `audit:db-model`（`docs/312`）。v376.130 は欠番（§4-4 をこの版にまとめた）。
- Schema: `DB_SCHEMA_VERSION` = 2026-10-25-officer-payment-staff-v376.131。リリース前に本番 DB のコピーでリハーサル OK（既存データの変化 0・2 回目 0・書いて読む 34 列）。初回の管理画面表示で整備が走った（103 秒・再試行の帯あり）。
- Fixed deployments: integrated/public @441 x2 / member @199 / admin @298. admin の redeploy は 2 回 `Requested entity was not found.`、3 回目で成功。
- Verification: prerelease PASS（test:officer-person 10・test:change-request-current 4・test:completion-defaults 2・audit:db-model 0）。公開 a11y 違反 0・responsive 7 VP×3 画面。本番（読むだけ）: 現役役員 7 名（職員 5）全員が支払いの受取人・絞り込みに出る・支払い 0／請求 0・設定とダッシュボード成功。test:responsive:admin 56/56 PASS（2026-10-25・storageState 取り直し後・横スクロール 0・console エラー 0）。**リリース後のリハーサル（整備済みの本番 DB のコピー）OK: 変化 0・書いて読む 34 列。支払い登録・紐づけ変更の本番書き込みは★テストデータで確認済み（docs/311 §5.4）。振込口座のコード・口座番号の先頭の 0 が消える不具合を発見（未修正・本番の口座 0 件）。**
- Rollback: integrated/public @440 x2 / member @198 / admin @297（v376.129）。**先に T_支払い と T_支払い_archive の「職員ID」見出し（空列）を消す**。v376.129 の整備は定義に無い列で止まり（S18 の保護）、管理画面が開かなくなる。または 3 プロジェクトのスクリプトプロパティ DB_SCHEMA_INITIALIZED_VERSION を 2026-10-18-training-membership-v376.125 に戻す。職員への支払いが記録された後は、戻すと失われる。

### 2026-10-24 v376.129

- Scope: `docs/307` §4-3「黙って成功と言う」。公開の変更申請は職員追加・職員情報変更の欠け・形式違いを「N 人目」で止める（S9・S10/F22）。入会承認のメール件数は実際に送った分だけ（S11・`emailsSuppressed`）。LINE 投稿依頼は通知が届かなかったら理由を返し画面に出す・状態を保存してから通知（S30/31・S44）。設定保存・ログイン停止はシート・列が無ければ止める（S41・S42）。職員更新人数は反映分だけ（E6）。公開ポータルのエラー枠が改行を出すように。
- Schema: `DB_SCHEMA_VERSION` 据え置き。DB 書き込みなし。
- Fixed deployments: integrated/public @440 x2 / member @198 / admin @297.
- Verification: prerelease PASS（test:silent-success 9）。公開 a11y 違反 0・responsive 7 VP×3 画面で横スクロール 0。デプロイ直後の管理画面の初回表示 17.2 秒（再試行の帯なし）。管理 API 5 本（設定・ダッシュボード・LINE 投稿依頼・研修管理・変更申請）成功（Playwright MCP・読むだけ）。admin の redeploy は 1 回目 `Requested entity was not found.`、再実行で成功。test:responsive:admin 56/56 PASS（2026-10-25・storageState 取り直し後）。**LINE 通知の画面表示・職員追加のエラーは本番で未確認**（書き込み・送信を伴う）。
- Rollback: integrated/public @439 x2 / member @197 / admin @296（v376.128）。DB 変化なし。

### 2026-10-23 v376.128

- Scope: 研修の日付表記を `src/shared/trainingDate.mjs` の 1 か所に（令和8年6月20日(土) 14:00〜16:30。画面・受付メール・リマインダー・LINE 下書き・AI 下書き。GAS は build 注入）。ロール視点プレビューの「（カスタム）」を外す。B-15: 会員マイページは事業所の一般職員に自分の行だけ返す（`limitPortalStaffToCaller_`）。詳細は `docs/310` §6。
- Schema: `DB_SCHEMA_VERSION` 据え置き。DB 書き込みなし（同日に operator が M_ 3 表の表示順 5 セルを直接書き換え・`docs/310` §3）。
- Fixed deployments: integrated/public @439 x2 / member @197 / admin @296.
- Verification: prerelease PASS（test:training-date 5・test:portal-staff-visibility 6）。公開 a11y 違反 0・responsive 7 VP。本番の研修管理の一覧が和暦表記・プレビューの選択肢に「（カスタム）」無し（Playwright MCP・読むだけ）。test:responsive:admin 56/56 PASS。admin の redeploy は 1 回目 `Requested entity was not found.`、再実行で成功。**メール本文・LINE 下書き・会員画面（B-15）は本番で未確認**（送信を伴う／会員マイページ未公開）。
- Rollback: integrated/public @438 x2 / member @196 / admin @295（v376.127）。DB 変化なし。

### 2026-10-20 v376.127

- Scope: 研修管理の一覧で受付状態がコード（`CLOSED`）のまま出ていたのを名称へ。研修フォームのチェックボックス 2 個（申込キャンセル許可・介護支援専門員番号を尋ねる）を label で包む。詳細は `docs/310` §5。
- Schema: `DB_SCHEMA_VERSION` 据え置き。DB 書き込みなし。
- Fixed deployments: integrated/public @438 x2 / member @196 / admin @295.
- Verification: prerelease PASS。公開 a11y 違反 0・responsive 7 VP。本番の研修管理で一覧が「締切済」、チェックボックスが label の中（Playwright MCP・読むだけ）。**test:responsive:admin は storageState 切れで未実行（7 VP とも画面が出る前に止まる）。**
- Rollback: integrated/public @437 x2 / member @195 / admin @294（v376.126）。DB 変化なし。

### 2026-10-19 v376.126

- Scope: M_ マスタ全表の選択肢・名称・許可値を DB から引く（GAS `readAllMasterOptions_`・画面 `src/shared/masterOptions.ts`）。公開ポータルの発送方法 `MAIL` 不具合。会員種別の検査・画面。ER の参照 5 本・DBML Ref。詳細は `docs/310`・`docs/309` §8。
- Schema: `DB_SCHEMA_VERSION` 据え置き。DB 書き込みなし。
- Fixed deployments: integrated/public @437 x2 / member @195 / admin @294.
- Verification: prerelease PASS（test:master-options 7・test:master-hardcode・test:member-type-master 8）。公開 a11y 違反 0・responsive 7 VP。本番読み取り: 公開 `masters` 6 表・属性なし、管理 17 表、管理画面がマスタの名称で表示、`MAIL` 0 件。**test:responsive:admin は storageState 切れで未実行。MASTER/ADMIN 以外の権限での表示は未確認。**
- Rollback: integrated/public @436 x2 / member @194 / admin @293（v376.125）。DB 変化なし。

### 2026-10-19 v376.125

- Scope: BR-21（公開ポータルの研修申込を氏名＋介護支援専門員番号で会員照合・`T_研修申込` に 4 列）と `docs/307` S18（`normalizeTableColumns_` が定義に無い列を黙って消していた → 末尾追加は見出しだけ書く・消える列があれば止める・作り直しは書式を先に移す）。保守ツール `rehearseSchemaMigrationOnCopy_APPLY` を新設。詳細は `docs/308`。
- Order: S18 の修正とリハーサルを、スキーマの版を据え置いて先に push → 本番 DB のコピーでリハーサル OK → 版を上げてリリース（push したコードはトリガーが即座に使うため）。
- Fixed deployments: integrated/public @436 x2 / member @194 / admin @293.
- Verification: prerelease PASS（新設 test:schema-normalization 15 件）。リハーサル（リリース前・後とも）: 既存データの変化 0・2 回目の変化 0・書いて読む 22 列。本番 `T_研修申込` は append（シートを作り直さない）。公開 a11y 違反 0・responsive 7 VP（初回はスキーマ整備でタイムアウト、ウォーム後 PASS）。管理画面の初回表示 約 60 秒（整備を含む）。研修 5 件の askMemberNumber が真偽で返り、名簿に照合 4 項目。**test:responsive:admin は storageState 切れで未実行。BR-21 の★申込 E2E は承認待ち。**
- Rollback: integrated/public @435 x2 / member @193 / admin @292（v376.124）。**旧コードのスキーマ整備は BR-21 の 4 列を消す**（照合結果ができた後は `T_研修申込` を退避してから）。

### 2026-10-14 v376.124

- Scope: `docs/307` §4-1。SX 変更申請の承認・却下を 1 本のスクリプトロックで直列化（状態の確認から書き込みまで。入会申込の作成の中にあったロックは外へ移した）。S37 退会の確定で、認証の表・列が無いときは会員を書き換える前に止める（定期ジョブが Chat に通知）。E1 公開トークンの署名を `secureCompareString_` で時間一定に比較。
- Fixed deployments: integrated/public @435 x2 / member @193 / admin @292.
- Verification: prerelease PASS。新設 test:decision-integrity 8 件（★6 件は修正前のコードで FAIL を確認）。本番（書き込みなし）: 存在しない申請IDの承認・却下がロックを通って「申請が見つかりません」、偽造トークンは token_expired、デプロイ直後の管理画面 12.2 秒。**正しいトークンでの申請・ロック下の入会申込の承認は本番未確認**（★テストデータが要る・承認待ち）。
- Rollback: integrated/public @434 x2 / member @192 / admin @291（v376.123）。

### 2026-10-14 v376.123

- Scope: v376.122 の本番確認で見つけた 2 件。① 個人の入会申込で介護支援専門員番号が既存の職員と重なると、相手（氏名・会員ID）を示さない古い検査が先に止めていた → 相手を示す検査を個人・事業所の分岐より前へ。② 承認画面の入会申込内容で `memberType` という英語のキー名と `BUSINESS` `EMAIL` `HOME` のコード値がそのまま出ていた → 日本語の項目名・値に。
- Fixed deployments: integrated/public @434 x2 / member @192 / admin @291.
- Verification: prerelease PASS。新しい検査 2 本（test:member-application・test:public-identity）は修正前のコードで落ちることを確認。本番: デプロイ直後の管理画面 11.2 秒（止まらず）。★テスト事業所を作り、同じ番号の★個人申込を承認 → 「事業所『★テスト事業所』の職員『★テスト 代表』（会員ID: …）」で停止し、画面のボタン上に role=alert で表示。入会申込内容は 会員種別「個人会員」・通知方法「メール配信」・郵送先区分「自宅」。テストデータは物理削除（会員 241・職員 190・変更申請 20 に戻り、印付き 0）、設定 123 項目は元と差分 0、実送信 0。
- Rollback: integrated/public @433 x2 / member @191 / admin @290（v376.122）。

### 2026-10-14 v376.122

- Scope: 公開ポータルで職員の個人情報を一切見せない形へ（職員の変更・除籍は氏名＋介護支援専門員番号で照合 `checkPublicStaffMatch`・照合は 30 分 20 回まで。在籍職員一覧・空き枠の action を廃止）。承認時に書き込む前に止める: 介護支援専門員番号の重なり（自動移籍の処理は削除）・職員の上限・代表者の除籍。反映できなかった内容は承認画面に出し、申請者への承認メールを止める。登録情報変更と一緒の職員追加でも案内メール（`applyApprovedStaffAdds_`）。公開ポータルの受付停止・回数制限・研修の申込方法と取消条件をサーバでも判定。会員マイページの研修申込が必ず失敗していた ReferenceError、請求添付の削除範囲、他事業所の職員の上書き、配信希望の無視など `docs/306` の全項目。build の未使用除去がコメント中の関数名で `入力規則定義` を公開 split から消していたのを是正。全画面のラベルを入力欄に結び付けた。
- Fixed deployments: integrated/public @433 x2 / member @191 / admin @290.
- Verification: prerelease PASS（exit 0・新設 test:gas-integrity / test:label-association を含む）。本番: test:a11y 違反 0、test:responsive 7 VP。公開: 初回 4.2 秒、廃止した 2 action は unsupported_action、研修の受付停止（研修メニュー OFF）で applyTrainingExternal が「現在、この受付は停止しています。」、規程に updatedBy なし。管理: getAdminChangeRequests 20 件（未処理 0）、7 画面（変更申請・研修・一括メール・請求・支払い・設定・データ管理）でエラー 0・表示中の入力欄 54 個すべて名前あり。**デプロイ直後の初回、管理画面が 3 分半以上表示されなかった**（外側のページが空・アプリの iframe が届かない）。開き直すと 9.2 秒。test:responsive:admin は storageState 切れで未実行。承認時の止め方は同日に★テストデータで本番確認した（v376.123 の項・`docs/306` §5.6）。
- Rollback: integrated/public @432 x2 / member @190 / admin @289（v376.121）。

### 2026-10-11 v376.121

- Scope: テストデータのルール化と物理削除（`docs/303`）。印は「名前の先頭に★」＋「メール @example.invalid」の両方（個人・賛助は姓、事業所は勤務先名、職員は姓/氏名、外部申込者は氏名、承認前の入会申込は申請者表示名）。`previewTestDataPurge_LOG` → `executeTestDataPurge_APPLY`（MASTER・30 分以内・同じ人・指紋一致）で、会員連動 13 表（本番＋`*_archive`）・外部申込者・ログイン履歴・メール送信明細・削除ログ／人物統合ログ（対象がすべてテスト）・請求添付（フォルダ内のみ）・旧 dryRun 記録を物理削除。監査ログ・メール送信ログ・実在事業所の変更申請は残す。申込中・実在代表者に印があれば止まる。全 28 表の扱いを `TEST_DATA_PURGE_TABLE_POLICY` で分類（未分類はテストが落とす）。行削除を `takeRowsByMatch_` に共通化し空行も削除（アーカイブ移動・ログイン履歴削除も共有）。監査ログの書き込みを `appendAuditLogEntries_` に集約。旧後片付け 7 本・補助 4 本・スクリプト 3 本を削除（`docs/300` §6 の取りこぼしを解消）。create-test-member.mjs と dryRun は印付きで作る。
- Fixed deployments: integrated/public @432 x2 / member @190 / admin @289.
- Verification: prerelease PASS（exit 0）、新設 test:test-data-purge 13/13（偽 DB で確認→実行し、テストデータ 0 行・実データ減少 0 を確認）。本番: 旧ツールは google.script.run に非公開・新 2 本のみ／`previewTestDataPurge_LOG` で印付きデータ 0 件・削除対象 0 行・ブロッカー無し。デプロイ直後の初回表示 10.8 秒・長時間タスク最大 425ms（止まる現象は再現せず）。`executeTestDataPurge_APPLY` は本番未実行（対象 0 件・実行は都度 operator 承認）。
- Rollback: integrated/public @431 x2 / member @189 / admin @288（v376.120）。

### 2026-10-11 v376.120

- Scope: 開ける管理画面が無いロールで、読み込み中のまま止まらないようにした（`docs/302` §2）。一般ロール（許可メニューは `common-shared` のみ）のプレビューで、行き先の判定 `pickInitialAdminView` が候補なしで `'profile'`（会員マイページ）を返し、会員データを読まない管理画面で「必要なデータを読み込み中です...」が続いていた。画面メニューを全部外したカスタムロールの実際の管理者も、ログイン後に同じく止まっていた（サーバーが拒否するのは一般のみ）。行き先なしは新しい画面 `no-admin-access` へ。プレビュー中は「このロールは管理画面に入れず、本番では会員マイページを使う」＋［プレビューを終了］、実ログインは「MASTER に問い合わせ」＋［ログアウト］。この画面からのロール切り替え・プレビュー終了で画面を選び直す。会員データの読み込み中表示は会員マイページの中へ移し、管理バンドルから落とした（会員バンドルには案内画面が入らない）。
- Fixed deployments: integrated/public @431 x2 / member @189 / admin @288.
- **admin @287 は使っていない**: push が一時的に失敗した状態で作られ、v376.119 のコードのまま。push をやり直して @288 を作成した。
- Verification: prerelease PASS（exit 0）、test:role-preview 14/14（追加 4 件・修正前ソースで 4 FAIL）。生成物: 管理バンドルに案内あり・読み込み中表示なし／会員バンドルは逆。偽 API でローカル起動し、一般を選ぶ → 案内／研修管理者へ切り替え → 研修管理／［プレビューを終了］→ ダッシュボード、エラー 0。**本番確認済（2026-10-11）**: 一般を選ぶ → 案内（読み込み中表示なし）／研修管理者へ切り替え → 研修管理／一般に戻して［プレビューを終了］→ 会員一覧・選択解除／案内画面 360px で横スクロールなし。同時に起動時の長時間タスクを計測し、3 フレームともイベントループの遅れ最大 14ms・200ms 超のタスクなし（表示 11.4 秒・デプロイから時間がたった状態）。
- Rollback: integrated/public @430 x2 / member @188 / admin @286（v376.119）。

### 2026-10-10 v376.119

- Scope: サイドバーに本人の名前を出す。管理者は常に「システム管理者」「A」、会員は「M」の固定表記で、誰のアカウントか画面から分からなかった（管理画面は会員データを読まないため名前が無かった）。認証の応答に名前だけの `personName` を追加（`displayName`「名前（権限）」は記録・通知用のまま）。サイドバーは名前とその 1 文字目のアイコンを出し、名前が無いときだけ従来の表記。プレビュー中も本人の名前のまま、下の行がプレビュー中のロールになる。
- Fixed deployments: integrated/public @430 x2 / member @188 / admin @286.
- Verification: prerelease PASS（exit 0）、新設 test:sidebar-identity 3/3（実部品を react-dom/server で描画・修正前ソースで 2 FAIL）、test:load-performance 11/11。本番: 名前・アイコン・権限行・プレビュー中・360px を確認。
- **未解明**: デプロイ直後の 1 回目、管理画面が「認証を確認しています…」のまま 2 分以上止まり、**v376.117 の再試行の帯も案内も出なかった**（配信物は v376.119 と一致）。同じ生成物は応答しない偽環境で 17 秒に帯・79 秒に案内を出す。開き直すと 6 秒で表示。ブラウザのメインスレッドが固まっていた可能性があるが未確認（`docs/302` §2）。
- Rollback: integrated/public @429 x2 / member @187 / admin @285（v376.118）。

### 2026-10-10 v376.118

- Scope: 事業所会員の職員として紐付いた管理者の表示名が権限名だけ（「マスター」）になっていたのを修正（`docs/302` §2）。`checkAdminBySession_` が `T_会員` の姓・名（事業所会員は空・v131）から名前を取っていた。職員IDがあれば `T_事業所職員` の姓・名（無ければ氏名）を先に引く。名前キャッシュの鍵に職員IDを含める（`admin_name_v2`）。フリガナ検証で例外を投げる `normalizeStaffNameFields_` は認証経路で使わない。影響していた箇所: LINE 投稿の作成者名、共有メモの編集者名、承認・却下通知メールの `{{処理者名}}`。過去の記録は書き換えない。
- Fixed deployments: integrated/public @429 x2 / member @187 / admin @285.
- Verification: prerelease PASS（exit 0）、test:load-performance 11/11（職員紐付けの名前を追加・修正前ソースで FAIL）。本番: 認証の表示名が「（職員の名前）（マスター）」になったことを確認。
- Rollback: integrated/public @428 x2 / member @186 / admin @284（v376.117）。

### 2026-10-10 v376.117

- Scope: 最初の読み込みが返らないときの自動再試行（`docs/302` §2）。v376.116 直後に管理画面が「認証を確認しています…」のまま 3 分以上止まった（同じ呼び出しを呼び直すと 4 秒で応答）。`src/shared/connectionRetry.ts` に 15 秒 × 最大 5 回の再試行・案内文・状態を集約し、表示は共通部品 `ConnectionRetryNotice`。管理（認証・初期データ）・会員（マイページのデータ）・公開（研修一覧・設定）の最初の読み込みを包む。サーバーが返したエラーは再試行しない。**書き込み（保存・承認・送信）は二重実行のおそれがあるため対象外。** あきらめたら「時間をおいてアクセスしてみてください」＋［再読み込みする］（exec URL を最上位で開き直す）。
- Fixed deployments: integrated/public @428 x2 / member @186 / admin @284.
- Verification: prerelease PASS（exit 0）、新設 test:connection-retry 9/9。応答しない偽環境で管理・公開を起動 → 17 秒で「再試行しています（2/5）」、79 秒で案内＋再読み込み（呼び出しは 2 本 × 5 回で停止）。通常の偽環境で 3 画面ともエラー 0。本番デプロイ直後の管理画面は 11.4 秒で表示（今回は止まらず再試行は発生せず）。
- Rollback: integrated/public @427 x2 / member @185 / admin @283（v376.116）。

### 2026-10-10 v376.116

- Scope: ① **ロール視点プレビューを「そのロールの権限で実際に操作する」方式へ**（operator 判断・`docs/246` §11）。以前はブラウザで書き込みを止める「閲覧のみ」で、しかも `callApi` 直呼びの変更申請の承認・却下は止まらず MASTER として実行されていた。全呼び出しに `__previewRoleId` を載せ（`withPreviewRole`）、サーバーは実際の操作者が MASTER のときだけ受け付けてそのロールの許可メニュー・研修編集範囲・旧来コードで判定・実行（`buildPreviewAdminSession_`）。書き込みは `T_監査ログ` に `ROLE_PREVIEW_ACTION`。② 研修の編集モーダルで申込開始日・締切日が空欄に見えていた不具合（API の `yyyy-MM-dd HH:mm` を `<input type=date>` が表示しない）を画面側で日付へ整えて修正。
- Fixed deployments: integrated/public @427 x2 / member @185 / admin @283.
- Verification: prerelease PASS（exit 0）、新設 test:role-preview 10/10、test:training-time 7/7（修正前ソースで FAIL）。本番: 研修管理者として研修データ取得可・会員一覧と変更申請承認はサーバーが `insufficient_permission`・ログイン操作は MASTER のまま・不明ロール拒否／編集モーダルに申込日表示／バーの警告表示。
- 観察: デプロイ直後の初回、管理画面が「認証を確認しています…」のまま 3 分以上止まった（API を直接呼ぶと 4 秒で応答・開き直すと 6〜8 秒で表示）。画面側に待ち時間の上限が無い（`docs/302` §2 に追記）。
- Rollback: integrated/public @426 x2 / member @184 / admin @282（v376.115）。

### 2026-10-10 v376.115

- Scope: 🔒 管理 split の保守ツールを MASTER 限定に（`docs/302` §2）。Apps Script は `_` で終わらないトップレベル関数を `google.script.run` へ公開し、管理 web app は DOMAIN 公開・デプロイした人の権限で動くため、**管理者リスト外の hcm-n.org アカウントでも保守ツール 24 本を直接実行できた**（認可は `processApiRequest` の入口だけ）。既存の `dryRun_assertAdminOperator_` は何も止めていなかった。`doGet` / `processApiRequest` 以外の全公開関数の先頭に `assertMasterOperator_`（管理者リスト照合＋MASTER 以外は拒否・ログイン履歴に記録）。トリガーのハンドラ 2 本は `triggerUid` が実在トリガーと一致すれば通す（`assertTriggerOrMasterOperator_`）。画面の操作は変更なし。
- Fixed deployments: integrated/public @426 x2 / member @184 / admin @282.
- Verification: prerelease PASS（exit 0）、新設 test:operator-tool-guard 9/9（修正前ソースで 9/9 FAIL）。本番: MASTER で保守ツール実行可／偽 triggerUid は拒否／サムネイル生成トリガーが push 後に成功（lastOkAt 03:25:50Z）／画面の API 4 種 success。MASTER 以外の拒否は該当アカウントが無く本番未検証（単体テストで実行確認）。
- Rollback: integrated/public @425 x2 / member @183 / admin @281（v376.114）。

### 2026-10-09 v376.114

- Scope: 管理画面のダッシュボード初期データ（`getAdminInitData`・221KB）を入場 1 回だけ取得（`docs/301` §5）。取得結果の反映で `systemSettingsLoaded` が立ち、それを依存に持つ effect が再実行されて取り直していた（v376.113 以前からの不具合）。
- Fixed deployments: integrated/public @425 x2 / member @183 / admin @281.
- Verification: prerelease PASS（exit 0）、test:load-performance 9/9。本番実測（管理・4 回）: `getAdminInitData` 2→1 回、枠表示からダッシュボード表示まで中央値 10.1→5.7 秒。
- Rollback: integrated/public @424 x2 / member @182 / admin @280（v376.113）。

### 2026-10-09 v376.113

- Scope: 読み込み遅延の是正（`docs/301`）。① `heic2any` を文字列で同梱し HEIC 変換時だけ評価（起動のたびに 1.3MB の Worker が 2 つ起動していた）。② 会員ビルドから管理画面、管理ビルドから会員マイページをビルド時定数で除去。③ `checkAdminBySession_` が管理 API ごとに `T_ログイン履歴` へ成功を書いていたのを、ログイン操作だけに（**失敗は全経路で記録を継続**）。表示名を 5 分キャッシュ。④ ダッシュボード・会員マイページの取得で同じシートを 2 回読んでいたのを 1 回へ。⑤ 管理画面の起動で認証と初期データを並行取得、テンプレート一覧は設定画面で取得。
- Fixed deployments: integrated/public @424 x2 / member @182 / admin @280.
- Verification: prerelease PASS（exit 0）、新設 test:load-performance 8/8（修正前ソースで 4 件 FAIL を確認）、test:a11y 違反 0、test:responsive 7 VP。本番実測（中央値）: 会員 HTML 935→754KB、起動時 Worker 2→0、スプラッシュ消失 3.87→3.25 秒、CPU 4 倍遅延時のブラウザ側処理 2.48→1.69 秒。
- 未検証: ログイン後の会員マイページ（E2E 会員が無効）。管理画面は v376.114 で計測。docs/301 §4〜§5。
- Rollback: integrated/public @423 x2 / member @181 / admin @279（v376.112）。

### 2026-10-08 v376.112

- Scope: 職員の追加・変更・除籍の仕様照合で見つかった 4 件を修正（`docs/300`）。① 職員追加で**認証アカウントを作成**（RD §224。従来は職員行だけで、アカウントは管理者が手で発行するまで存在しなかった）。② 代表者の絞り込みが存在しない列 `権限コード` を見ており**代表者への職員追加通知が一度も届いていなかった**（正しくは `職員権限コード`）。③ 職員追加の必須検査をサーバー側へ（氏/名/セイ/メイ/メール/CM番号。従来は姓・名のみ）。④ 職員数上限に全体既定 `DEFAULT_BUSINESS_STAFF_LIMIT` を効かせる（個別上限が空だと無制限だった）。あわせて仕様書 RD 1.9 で BR-02 の「代表者情報を会員レコードへ自動同期」を撤回（実装が v131 以降ブランク強制で、読み手が 1 つも無いため）。
- Fixed deployments: integrated/public @423 x2 / member @181 / admin @279.
- Verification: prerelease PASS（exit 0）、テスト **427 件 pass**、test:validation-matrix 61/61。**実地検証済**（会員 4539021 ケアプランセンターうぐいすの里）: 職員追加 → 認証アカウント作成 `loginId=27999001`／除籍 → `LEFT`＋退会日＋認証無効化／代表者の除籍は拒否／上限は残枠 4 名表示。**メールは全停止（mailDeliveryState=STOPPED）で実施し 1 通も送信せず、検証後 LIVE へ復元**。後片付け完了（バッチID `6423f003-d02f-4e68-8cfc-d559db37d53e`）。docs/300。
- Rollback: integrated/public @422 x2 / member @180 / admin @278（v376.111）。

### 2026-10-08 v376.111

- Scope: 保存経路の欠陥 2 件を修正（docs/299）。① 事業所番号が書き込まれない（allowlist にあり mergedPayload に無く setCol も無い。updateMember が success を返しながら列が変わらない無言の空振り）。② 空の CM 番号にログインID を書き込んでいた（個人会員 181 名中 19 名が対象。ログインID は 9 桁自動採番で CM 番号ではなく、「登録されていない番号」の捏造にあたる）。あわせて「贊助会員以外は CM 番号必須」を DB 側が既に空のときだけ通す（AGENTS L3.3 既存データを人質にしない）。
- Fixed deployments: integrated/public @422 x2 / member @180 / admin @278.
- Verification: prerelease PASS（exit 0）、テスト **422 件 pass**、test:validation-matrix 56/56、deployment API で 4 本同期確認。**実データ確認済**: 会員 36562151 の事業所番号 `0` → `2772411076`、**巻き添え 0 件**（35 列中 2 列のみ）。
- 再発防止: allowlist で許可しているのに保存側が一切参照していない項目が無いことを test:validation-matrix が検査する。
- Rollback: integrated/public @421 x2 / member @179 / admin @277（v376.110）。

### 2026-10-02 v376.110

- Scope: （入力）サーバー側の書式検証を新設（電話・郵便番号・メール・事業所番号）。**値を変えるときだけ効かせる**（`opts.stored`）— 本番に `573 -1191` と事業所番号 `0` が実在し、無条件に弾くとその 2 会員が保存不能になるため。（書き換え）退会申請の代表者ガードを fail-closed へ、ADMIN の自己ロール変更を禁止、添付の実在を Drive で確認、出欠状態・役職コードをマスタと照合（`isKnownMasterCode_`）。（画面）公開ポータルの「勤務先」と「勤務先住所」を 1 グループへ統合、空白のみの入力を拒否、事業所名変更時に据え置きを確認するダイアログ。（修正）「勤務なし」の承認で前職の電話・FAX・住所が消えていなかった不具合。
- Fixed deployments: integrated/public @421 x2 / member @179 / admin @277.
- Verification: prerelease PASS（exit 0）、test:validation-matrix 51/51（検査表 38 ケースが全て仕様どおり・未達 0）、test:db-relations 7/7、test:office-affiliation 22/22、deployment API で 4 本同期確認。**実 DB の参照整合性を確認済**（20 参照・稼働中の行に孤児 0）。docs/294。
- 仕様書: `docs/spec/02_RD.md` 1.8（BR-15/16/18 更新、BR-20 新設）、`docs/268` トレーサビリティに BR-20 を登録。
- 未実施: 公開ポータルからの送信を伴う E2E（operator 操作領域）。
- Rollback: integrated/public @420 x2 / member @178 / admin @276（v376.109）。

### 2026-10-02 v376.109

- Scope: 公開ポータルのフッターと研修の外部申込フォームで「プライバシーポリシーについて」をリンク化。URL は `T_システム設定` の `PUBLIC_PORTAL_PRIVACY_POLICY_URL` に持たせ、管理画面の公開ポータルタブに新設した「サイト情報」見出しから編集する。ScriptProperties を採らなかったのは GAS プロジェクト単位で 3 重登録になるため。既定値は空で、空ならリンク要素ごと出さない（ハードコードされた既定値が定款リンクを腐らせたため）。あわせて「本サイトに掲載しています」の文言を 2 か所から削除。
- Fixed deployments: integrated/public @420 x2 / member @178 / admin @276.
- Verification: prerelease PASS（exit 0）、test:privacy-policy-link 7/7（新設）、deployment API で 4 本同期確認。**実データ確認済**：設定保存は巻き添え変更 0 件、公開ポータル実画面でフッターの href / target=_blank / rel=noopener noreferrer / 旧文言消滅を確認。入会申込の「定款を確認する」が新しい掲載先を指すことも確認。docs/293。
- 注意: `updateSystemSettings` は **部分更新できない**（`validateAnnualFeeTransferAccount_` が無条件に走る）。この API を叩くツールは必ず read-modify-write にすること。
- Rollback: integrated/public @419 x2 / member @177 / admin @275（v376.108）。

### 2026-10-02 v376.108

- Scope: 退職（勤務なし）を選んだとき、サーバが必須にする項目（携帯電話番号／自宅の〒・都道府県・市区町村・番地）と連絡先メールをフロントが先に集め、満たすまで送信させない。operator 指示「管理者の手元に来た時点で、承認ができる状態のデータしか確認へ飛ばしてはならない」。止め方は 3 重（ボタン無効化＋不足一覧／handleSubmit の再確認／退職中は連絡先・自宅住所のグループを外せない）。フロントは勝手なルールを作らず、サーバの必須ルールの写しであることを test:office-affiliation が検査する。
- Fixed deployments: integrated/public @419 x2 / member @177 / admin @275.
- Verification: prerelease PASS（exit 0）、test:office-affiliation 16/16、deployment API で4本同期確認。**実データで全経路を確認済み**（A 事業所名変更の承認／B-1 不完全な退職がフロントで止まる／B-2 完全な退職の承認／C-1・C-2 サーバ側ガード）。テスト会員は復元済み。docs/292 §10-11。
- Rollback: integrated/public @418 x2 / member @176 / admin @274（v376.107.1）。

### 2026-10-02 v376.107.1

- Scope: 管理者 split の appsscript.json に `script.scriptapp` を追加。oauthScopes を明記すると確定リストになり GAS の自動検出が効かないため、ScriptApp.getProjectTriggers / newTrigger / deleteTrigger が権限不足で落ちていた（3 split のどれにも入っていなかった＝ setupScheduledTriggers はそもそも一度も実行できなかった）。トリガーを持たない公開・会員 split には広げない。
- Fixed deployments: integrated/public @418 x2 / member @176 / **admin @274**（admin のみ更新）。
- Verification: test:scheduled-jobs 10/10（スコープの有無を両方向で検査）、audit-admin-boundary PASS。**operator が setupScheduledTriggers の実行に成功し、dailyWithdrawalPolicyTrigger が復活したことを確認**（2026-10-02 11:02）。
- Rollback: admin @273（v376.107）。

### 2026-10-01 v376.107

- Scope: 個人・賛助会員が公開ポータルから勤務先（事業所名）を変更できるようにした。入会申込では必須で取るのに本人からは変更できず、転職すると「前職の事業所名 ＋ 現職の住所・電話」という行しか作れなかった。郵送先区分が勤務先のとき宛名を決めるのはこの項目（BR-04）なので郵便が前職へ届いていた。あわせて「現在は勤務していない」を新設し、勤務先名=勤務なし・勤務先の電話/FAX を消し郵送先を自宅へ切り替える。validateMemberPayload_ が「勤務なし」×「郵送先＝勤務先」を拒否する。判定の正本は src/shared/officeAffiliation.ts。
- 改修前のリレーション確認: 勤務先名は外部キーではなく、会員まわりの辺はすべて ID で結ぶ。勤務先名で join するのは本人確認の名義照合と宛名リストだけで、どちらも BUSINESS 限定。個人会員の変更では壊れない。
- Fixed deployments: integrated/public @418 x2 / member @176 / admin @273.
- Verification: prerelease PASS（exit 0）、typecheck PASS、test:office-affiliation 10/10（新設）、3 split 生成物で validateMemberPayload_ と isNoOfficeAffiliation_ の定義・参照が揃うことを確認、deployment API で4本同期確認。**実データ確認は未実施**。
- あわせて npm audit fix（新規勧告 4 件・すべて @google/clasp の推移的な開発依存・パッチ更新のみ・本番依存は影響なし）。
- Rollback: integrated/public @417 x2 / member @175 / admin @272（v376.106）。

### 2026-09-28 v376.106

- Scope: 管理者 split の生成物を役割で 4 ファイルに分けた。dryrun.gs に本番のトリガーが叩く関数と、deleteTestData_APPLY のような本番データを消す保守ツールが同居しており、ファイル名が役割を偽っていた。maintenance.gs を新設（backfill / 復元 / テストデータ削除 / スキーマ救済）。dryrun.gs は dryRun E2E と読み取り専用の診断だけに。preview(_LOG) と apply(_APPLY) の対は分けない。ADMIN_OPERATOR_TOOL_FUNCTIONS は残りとして導出（4 つ目の列挙を持たない）。動作は不変（GAS は全 .gs がグローバルスコープ共有）。
- Fixed deployments: integrated/public @417 x2 / member @175 / admin @272.
- Verification: prerelease PASS（exit 0）、audit-admin-boundary PASS（4 ファイル分離の検査を含む）、test:scheduled-jobs 8/8、deployment API で4本同期確認。
- operator: warmUp トリガーの削除は完了（2026-09-28）。setupScheduledTriggers の実行が残っている（docs/289 §1-7）。
- Rollback: integrated/public @416 x2 / member @174 / admin @271（v376.105）。

### 2026-09-27 v376.105

- Scope: docs/288 §4 の二重実装をすべて解消。(1) 定期ジョブを dryrun.gs から jobs.gs へ分離（本番のトリガーが叩く関数を診断ツールと混ぜない）。(2) 自動通知の送信記録を T_メール送信ログ へ（宛先・件名・本文は載せない）。(3) 公開ポータルの入力検証を validators.ts へ。(4) 認証アカウントのログインID書き換えを updateAuthAccountLoginId_ へ集約し衝突時は据え置き。(5) build の pruner 3 重複を gas-boundary-utils.mjs へ一本化 — **公開ビルドだけ v292/v296 の修正が入っていなかった**。(6) 一括メールの差し込みタグをカタログへ。
- Fixed deployments: integrated/public @416 x2 / member @174 / admin @271.
- Verification: prerelease PASS（exit 0）、typecheck PASS、test:build-helper-single-source 4/4（新設）、test:mail-merge-tags 11/11（+2）、test:scheduled-jobs 8/8、test:staff-login-id-sync 6/6、audit-public-boundary PASS、deployment API で4本同期確認。**operator 手順（トリガーの削除と再作成）は v376.104 から継続して未了** — docs/289 §1-7。
- Note: pruner 修正の副作用で公開ビルドにメニュー登録簿が残るようになったため、build-gas.mjs が空の登録簿を注入する。壊れた pruner が誤マッチで登録簿ごと削除していたことに依存していた。
- Rollback: integrated/public @415 x2 / member @173 / admin @270（v376.104）。

### 2026-09-27 v376.104

- Scope: 定期ジョブのハンドラが build の pruning で 3 split すべての生成物から消えており、公開プロジェクトのトリガーが存在しない関数を 5 分ごとに叩き続けていた。ジョブを管理者 split へ移し（公開は匿名アクセスで任意のトップレベル関数を google.script.run から呼べるため）、心拍・失敗通知・遅れ通知を追加。warmUp と旧世代のサムネイル経路は廃止。あわせて 3 つに分かれていた研修申込の判定（同一人物の解決・重複・定員）を集約し、同じ人が申し込むたびに外部申込者が増えるバグを解消。
- Fixed deployments: integrated/public @415 x2 / member @173 / admin @270.
- Verification: prerelease PASS（exit 0）、test:scheduled-jobs 8/8、test:training-apply-rules 10/10、typecheck PASS、3 split 生成物に定期ジョブが正しく入り公開・会員には入っていないことを確認、deployment API で4本同期確認。**operator 手順（トリガーの削除と再作成）が残っている** — docs/289 §1-7。
- Rollback: integrated/public @414 x2 / member @172 / admin @269（v376.103）。

### 2026-09-27 v376.103

- Scope: 送信元エイリアス指定のメール送信を `GmailApp` から Gmail REST API（`users.messages.send`）へ切り替え。`GmailApp` はエイリアス照合のため `gmail.settings.basic` 等を要求し、これを持たない公開・会員 split からの送信が毎回落ちていた。REST は `gmail.send` だけで送れる。添付（一括メール）も同じ経路で扱い、二重実装を作らない。
- Fixed deployments: integrated/public @414 x2 / member @172 / admin @269.
- Verification: prerelease PASS（exit 0）、test:gmail-api-send 10/10（`GmailApp` へ戻せないことの固定を含む）、typecheck PASS、3 split 生成物に `sendMailViaGmailApi_` が入り `GmailApp.sendEmail(` が残っていないことを確認、deployment API で4本同期確認。**実データ確認（公開ポータルから 1 件申請して着信を見る）は未実施** — 管理 E2E 認証（`.test-out/auth-admin.json`）が期限切れのため。
- Rollback: integrated/public @413 x2 / member @171 / admin @268（v376.102）。

### 2026-09-23 v376.102

- Scope: メール送信の失敗を Google Chat の「要確認」へ流す。宛先・件名・本文は載せず、種別・送信経路・エラーだけを出す。
- Fixed deployments: integrated/public @413 x2 / member @171 / admin @268.
- Verification: prerelease PASS、test:mail-failure-chat 5/5。この通知が入って v376.103 の根本原因が判明した。
- Rollback: integrated/public @412 x2 / member @170 / admin @267（v376.101）。

### 2026-09-23 v376.101

- Scope: 会員マイページの入力検証を正本（`src/utils/kanaNormalize.ts` / 会員種別ごとの CM 番号規則）へ合わせ、賛助会員が保存できない不具合を解消。
- Fixed deployments: integrated/public @412 x2 / member @170 / admin @267.
- Rollback: integrated/public @411 x2 / member @169 / admin @266（v376.100）。

### 2026-09-22 v376.100

- Scope: 事業所職員の介護支援専門員番号変更でログインIDを同期し、職員本人と申請者へ通知する。既存の不一致は触らない。
- Fixed deployments: integrated/public @411 x2 / member @169 / admin @266.
- Verification: prerelease PASS（exit 0）、test:staff-login-id-sync 6/6、GAS 構文チェック PASS、admin 生成物にのみ同期関数が含まれ public には漏れていないことを確認、deployment API で4本同期確認。実データ確認は未実施。詳細は `docs/archive/release_history/286_RELEASE_STATE_v376.100_2026-09-22.md`。
- Rollback: integrated/public @410 x2 / member @168 / admin @265（v376.99）。

### 2026-09-22 v376.99

- Scope: ログインID変更・メールアドレス変更の通知を設定化（固定文の解消）。設定キーはあるのに送信箇所が無かった会員情報変更確認・退会申請受付の 2 枚を配線。公開ポータルから「変更するとログインIDも変わります」を削除。
- Fixed deployments: integrated/public @410 x2 / member @168 / admin @265.
- Verification: prerelease PASS（exit 0）、typecheck PASS、test:mail-merge-tags 9/9、GAS 構文チェック PASS、3 split 生成物検査、deployment API で4本同期確認。管理画面の本番レスポンシブ検査 PASS（7 viewport × 8 view）、本番の設定画面で新カード 2 枚と件数表示を実画面確認。詳細は `docs/archive/release_history/285_RELEASE_STATE_v376.99_2026-09-22.md`。
- Rollback: integrated/public @409 x2 / member @167 / admin @264（v376.98.1）。

### 2026-09-22 v376.98.1

- Scope: 差し込みボタンを押すとテキストボックスが最下部へスクロールする不具合を修正。
- Fixed deployments: integrated/public @409 x2 / member @167 / admin @264.
- Rollback: integrated/public @408 x2 / member @166 / admin @263（v376.98）。

### 2026-09-22 v376.98

- Scope: メール通知の差し込みを一覧表示からクリック挿入のボタンへ変更。あわせて表示タグと実際に使えるタグの不一致（事業所・メンバーのタグ未表示／職員追加・ワークフローで和集合を表示）を解消し、タグをカードのメール種別から引く形にした。バックエンド・タグカタログの変更なし。
- Fixed deployments: integrated/public @408 x2 / member @166 / admin @263.
- Verification: prerelease PASS（exit 0）、typecheck PASS、`test:mail-merge-tags` 9/9、3 split 生成物を inflate して旧表示が 0 件であることを確認、本番で実操作してカーソル位置への挿入を確認（保存なし）、管理レスポンシブ 7 viewport × 8 view PASS、deployment API で4本同期確認。詳細は `docs/archive/release_history/284_RELEASE_STATE_v376.98_2026-09-22.md`。
- Rollback: integrated/public @407 x2 / member @165 / admin @262（v376.97）。

### 2026-09-22 v376.97

- Scope: 管理画面「システム設定 ＞ メール通知」の「メール通知の内容」を系統選択式にした。6 系統のボタンを先頭に置き、選んだ系統のカードだけを表示する。「メール配信」は独立したまま。バックエンド・保存形式・送信挙動の変更なし。
- Fixed deployments: integrated/public @407 x2 / member @165 / admin @262.
- Verification: prerelease PASS（exit 0）、typecheck PASS、3 split 生成物を inflate して系統選択の文言と 6 色のリングを確認、deployment API で4本同期確認。管理画面の本番レスポンシブ検査 PASS（7 viewport × 8 view、error 0 / 横スクロール 0 / console error 0）、本番のメール通知タブを読み取り専用で開いて系統選択の表示を実画面確認。詳細は `docs/283_RELEASE_STATE_v376.97_2026-09-22.md`。
- Rollback: integrated/public @406 x2 / member @164 / admin @261（v376.96）。

### 2026-09-18 v376.96

- Scope: 管理画面「システム設定 ＞ メール通知」の設定カードをカテゴリ別に色分け。色相＝カテゴリ、色の有無＝有効/無効、アイコン＝形による補強の 3 重符号化。「その他の自動通知メール」6 枚を 研修 / 認証・セキュリティ / 会員手続き の 3 グループへ分割。バックエンド・保存形式・送信挙動の変更なし。
- Fixed deployments: integrated/public @406 x2 / member @164 / admin @261.
- Verification: prerelease PASS（exit 0）、typecheck PASS、3 split 生成物を inflate して 6 色のカラーバーと新グループ見出しを確認、deployment API で4本同期確認。管理画面の本番レスポンシブ検査 PASS（7 viewport × 8 view、error 0 / 横スクロール 0 / console error 0）、本番のメール通知タブを読み取り専用で開いて 6 グループの配色を実画面確認。詳細は `docs/282_RELEASE_STATE_v376.96_2026-09-18.md`。
- Rollback: integrated/public @405 x2 / member @163 / admin @260（v376.95.1）。

### 2026-09-16 v376.95.1

- Scope: 通知設定をメール通知と Google Chat に分離。メール配信状態を STOPPED/LIVE/REDIRECT に正本化し、旧 `MAIL_GLOBAL_ENABLED` / `MAIL_DELIVERY_MODE` はロールバック互換のためだけに同期保持。Chat は申請IDごとの `threadKey` で受付・確定を同一スレッドへ集約。
- Fixed deployments: integrated/public @405 x2 / member @163 / admin @260.
- Verification: prerelease PASS、`test:mail-delivery-state` 4/4、`test:chat-membership-notifications` 5/5、管理画面 7 viewport レスポンシブ PASS、deployment API で4本同期確認。詳細は `docs/281_RELEASE_STATE_v376.95.1_2026-09-16.md`。
- Rollback: integrated/public @403 x2 / member @161 / admin @258（v376.94）。

### 2026-09-15 v376.94

- Scope: 賛助会員の会員情報変更申請の承認で、自動採番ログインIDを介護支援専門員番号として検証していた不具合を修正。賛助会員では CM 番号を任意とする。
- Fixed deployments: integrated/public @403 x2 / member @161 / admin @258.
- Verification: prerelease PASS、`test:public-identity` 15/15、3 split 生成物検査、deployment API で4本同期確認。詳細は `docs/280_RELEASE_STATE_v376.94_2026-09-15.md`。
- Rollback: integrated/public @402 x2 / member @160 / admin @257（v376.93）。

### 2026-09-14 v376.93

- Scope: E2E 会員テストデータの厳格 cleanup operator 関数を admin split に追加。`test-member-*.invalid` の完全一致のみを soft delete する。
- Fixed deployments: integrated/public @402 x2 / member @160 / admin @257.
- Verification: prerelease PASS、`test:test-data-cleanup` PASS、admin 生成物にのみ operator 関数が含まれることを確認。詳細は `docs/279_RELEASE_STATE_v376.93_2026-09-14.md`。
- Rollback: integrated/public @401 x2 / member @159 / admin @256（v376.92）。

### 2026-09-12 v376.92

- Scope: 退会申込の方式選択（年度末／即時）と管理可能な確認項目を追加。入退会・会員情報変更の申請受付時／確定時をGoogle Chatへ通知できる共通機構を追加。通知設定・本文は管理画面、Webhook は 3 project の Script Property で管理し、送信失敗は業務処理を止めない。
- Fixed deployments: integrated/public @401 x2 / member @159 / admin @256.
- Verification: prerelease PASS、専用の通知・退会方式機械検査 PASS、3 split 生成物検査 PASS、deployment API で4本同期確認。実Chat送信はWebhookを扱うため操作者確認待ち。詳細は `docs/278_RELEASE_STATE_v376.92_2026-09-12.md`。
- Rollback: integrated/public @400 x2 / member @158 / admin @255（v376.91）。

### 2026-09-10 v376.91

- Scope: 公開ポータルの退会カード補助ラベルを `amber-700` に変更し、白文字とのコントラストを WCAG 2.2 AA に適合させた。スキーマ・認証方式・業務データの変更なし。
- Fixed deployments: integrated/public @400 x2 / member @158 / admin @255.
- Verification: prerelease PASS、公開 a11y 3 view は critical / serious / moderate / minor すべて 0、公開 responsive 7 viewport PASS。詳細は `docs/277_RELEASE_STATE_v376.91_2026-09-10.md`。
- Rollback: integrated/public @399 x2 / member @157 / admin @254（v376.90）。

### 2026-09-10 v376.90

- Scope: 公開本人確認の設定を到達可能な関数へ移し、build pruner が設定と正規化関数を削除しないようにした。公開画面は内部例外を表示せず日本語の安全な案内へ変換する。スキーマ・認証方式・業務データの変更なし。
- Fixed deployments: integrated/public @399 x2 / member @157 / admin @254.
- Verification: prerelease PASS、本人確認の公開生成物検査と内部エラー非表示テストを追加。公開 responsive 7 viewport PASS。詳細は `docs/276_RELEASE_STATE_v376.90_2026-09-10.md`。
- Rollback: integrated/public @398 x2 / member @156 / admin @253（v376.89）。

### 2026-09-09 v376.89

- Scope: U-27 の旧公開 API 6 本を公開許可リスト・dispatch・実装から撤去。承認済み変更申請の職員追加は内部専用関数へ分離。スキーマ変更なし。
- Fixed deployments: integrated/public @398 x2 / member @156 / admin @253.
- Verification: prerelease 31 suites PASS、deployment API で4本同期確認、公開 a11y 3 view 違反0、公開 responsive 7 viewport、管理 responsive 7 viewport × 8 console を実行（fatal / console error / 横スクロール / 24px未満の操作対象 0）。詳細は `docs/275_RELEASE_STATE_v376.89_2026-09-09.md`。
- Rollback: integrated/public @397 x2 / member @155 / admin @252（v376.88）。

### 2026-09-06 v376.88

- Scope: 公開ポータルの本人確認を3種別へ拡張し、賛助会員の登録情報変更・退会申請を現行の変更申請キュー経由で可能にした。スキーマ変更なし。
- Fixed deployments: integrated/public @397 x2 / member @155 / admin @252.
- Verification: prerelease 31 suites PASS、公開ポータルの3種別表示・本人確認を live 確認。詳細は `docs/274_RELEASE_STATE_v376.81-88_2026-09-06.md`。
- Next release pending: U-27 の旧 v261 公開 API 6 本の撤去はローカル実装・生成物検証済み。本番反映には通常の3 split release 手順と operator 承認が必要。

### 2026-09-02 v376.62
- Scope: production defect fix. listMailTemplates failed for every category with
  "mailTemplateRecordFromRow_ is not defined" from v376.42 onward, because the
  build pruner counted only call syntax as a reference and therefore deleted a
  helper that is passed as a value (rows.map(mailTemplateRecordFromRow_)) from
  all three splits. Reachability now counts value references, the admin/member
  pruner copies scan a comment-masked body, addDeleteLogSheet gained a private
  implementation for the delete-cascade path, and a new gate
  (test:gas-artifact-refs) fails the release when a generated bundle references
  a gas-src function it does not declare. No schema change, no auth change.
- Fixed deployments: integrated/public @367 x2 / member @126 / admin @223.
- Verification: full pre-release gate passed, including the new gate, which was
  itself mutation-checked (it fails against the pre-fix artifacts). Generated
  artifacts re-verified in all 3 splits; artifacts got smaller, not larger
  (member -644 bytes, admin -196 bytes). Post-deployment live: all 14
  listMailTemplates categories returned status ok with counts matching the
  database; public a11y zero violations; public responsive 7/7; member
  responsive 7/7; admin responsive 7 viewports x 8 consoles = 56 views; mail
  settings E2E 5/5; dryRunTrainingEndTimeV376_61_LOG and
  dryRunMailTemplatesV376_43_LOG both passed:true. See
  docs/archive/release_history/254_RELEASE_STATE_v376.62_2026-09-02.md.
- Rollback: integrated/public @366 x2 / member @125 / admin @222.

### 2026-09-02 v376.61
- Scope: training end-time (endTime) normalization. mapTrainingRowsForApi_ now
  returns HH:mm through the existing formatTimeOnly_ helper instead of passing a
  raw cell value through String(). A Date cell previously reached the admin
  console as a JS Date string, which the <input type="time"> control cannot
  accept, so the field rendered empty and saving cleared the stored end time.
  Adds a source-driven unit test and a non-sending operator dry-run
  (dryRunTrainingEndTimeV376_61_LOG). No schema change, no auth change.
- Fixed deployments: integrated/public @366 x2 / member @125 / admin @222.
- Verification: full pre-release gate passed, including the new
  test:training-time; the gate was mutation-checked (it fails against the
  pre-fix source). Generated artifacts verified in all 3 splits (top-level
  definitions retained, endTime normalized, no endTime: String( remaining, new
  dry-run separated into gas/admin/dryrun.gs). Deployment versions verified for
  all four fixed deployments. Post-deployment live checks: public a11y zero
  violations, public responsive 7/7 viewports, member portal responsive 7/7
  viewports with zero console errors. Admin browser E2E and Execution API
  dry-runs remain pending authenticated browser state and Execution API
  permission. See docs/archive/release_history/253_RELEASE_STATE_v376.61_2026-09-02.md.
- Rollback: integrated/public @365 x2 / member @124 / admin @221.

### 2026-09-02 v376.60
- Scope: mail-delivery setting consolidation and application receipt correction.
  Persisted Boolean false now remains OFF; business application email resolves
  the REPRESENTATIVE staff role; automatic notifications use the configured
  shared automatic sender; templates remain editable while a notification is
  OFF. Explicit bulk/manual sender selection remains unchanged.
- Fixed deployments: integrated/public @365 x2 / member @124 / admin @221.
- Verification: pre-release gate and dedicated mail unit tests passed; generated
  artifacts were checked in all 3 splits; deployment-version verification passed;
  production public a11y passed with zero violations. Admin browser E2E and
  Execution API dry-runs remain recorded as FAIL/BLOCKED pending authenticated
  browser state and Execution API permission. See docs/archive/release_history/252_RELEASE_STATE_v376.60_2026-09-02.md.
- Rollback: integrated/public @364 x2 / member @123 / admin @220.

### 2026-07-19 v376.58
- Scope: GCP 移行 Phase 3（docs/250 §5・GCP 作業場 PHASE3_DESIGN §3）GcpApiClient read 実装。`src/shared/api-base.ts` の `callApi` に runtime 分岐（'gcp' 明示 config 時のみ `callGcpApi` fetch・allowlist は portal-api と同一の public 2 read action・allowlist 外 deny-by-default reject）、`GcpApiClient.callAction` を `callGcpApi` 委譲で実装、`AppRuntimeConfig.apiAuthToken`（ローカル検証専用・生成物非注入）追加。既定 'gas' 不変＝GAS 配信挙動不変。gas-src/Code.gs・DB schema・認証は不変。全 3 split 更新。
- Integrated fixed deployments: `@364` x2 ／ Member split: `@123` ／ Admin split: `@220`
- Verification: 新設 `test:gcp-transport` unit 10/10 を prerelease 連鎖へ追加し全ゲート PASS。3 split 生成物 grep（`__APP_CONFIG__={apiRuntime:'gas'}` のみ・apiAuthToken 値非注入・`var テーブル定義` 3/3・boot splash 残存・importmap 除去）PASS。3 project の `npx clasp deployments --json` で @364×2/@123/@220 同期確認。デプロイ後 live: 公開 `test:a11y` 違反 0・`test:responsive` 全 7VP PASS。member/admin は書込フロー変更なし（stub 到達不能）のため公開 E2E＋prerelease で非破壊判定。
- Rollback: public `@363` x2 ／ member `@122` ／ admin `@219` へ `npx clasp redeploy --versionNumber`。
- Detail: `docs/release-notes-2026.md` v376.58。

### 2026-07-11 `v376.57`
- Scope: GCP 移行 Phase 1（docs/250 §12.7-1）frontend transport 分離。`src/services/api.ts` に `createApiClient(config)` factory＋`GcpApiClient` の器（未実装 reject stub）＋`window.__APP_CONFIG__` 型を追加し、`scripts/compress-html.mjs` が GAS 配信 build に `apiRuntime:'gas'` を注入。既定は GasApiClient のままで挙動不変（非破壊）。gas-src/Code.gs・DB schema・認証は不変。全 3 split 更新。
- Integrated fixed deployments: `@363` x2 ／ Member split: `@122` ／ Admin split: `@219`
- Verification: `prerelease` 全ゲート / typecheck / 3 split build 再現性（rebuild 後 git clean） / 生成物 grep（`__APP_CONFIG__` 3/3・`var テーブル定義` 3/3・boot splash 残存・importmap 除去）PASS。3 project の `npx clasp deployments --json` で @363×2/@122/@219 同期確認。デプロイ後 live: 公開 `test:a11y` 違反 0・`test:responsive` 全 7VP PASS・`test:responsive:member` 全 7VP PASS（新 @122 で会員ログイン〜描画非破壊）。`test:responsive:admin` は同日 operator ログインで storageState 再取得後に実行し、全 7VP × 8 コンソール = 56 view 全 PASS（横スクロール 0・タップターゲット違反 0・console error 0）。3 split すべてで非破壊を機械検証済。
- Rollback: public `@362` x2 ／ member `@121` ／ admin `@218` へ `npx clasp redeploy --versionNumber`。
- Detail: `docs/release-notes-2026.md` v376.57。

### 2026-06-26 `v376.50`
- Scope: REDIRECT モードの件名・本文注釈を廃止。宛先は allowlist に集約しつつ、件名・本文は実送信時と同じ表示にする。元宛先・カテゴリは Apps Script log に記録。DB schema 不変、admin split のみ更新。
- Integrated fixed deployments: `@358` x2 ／ Member split: `@117` ／ Admin split: `@210`
- Verification: `build:gas:admin` / REDIRECT 注釈文字列 grep（該当なし） / admin 生成物の `var テーブル定義` and `processApiRequest` grep / `typecheck` / `test:mailing-list` / `prerelease` PASS。admin `npx clasp deployments --json` で `@210` 同期確認。操作者実機確認で REDIRECT 注釈が表示されないことを確認済。
- Detail: `docs/release-notes-2026.md` v376.50。

### 2026-06-26 `v376.49`
- Scope: admin split の Gmail send scope 復旧。一括メール送信で送信元 `from` 指定時に `GmailApp.sendEmail` へ分岐するが、admin manifest に `gmail.send` が欠落していたため全件権限不足で失敗していた。DB schema 不変、admin split のみ更新。
- Integrated fixed deployments: `@358` x2 ／ Member split: `@117` ／ Admin split: `@209`
- Verification: admin manifest JSON check / `build:docs-portal` / `test:er-sync` / `typecheck` / `test:mailing-list` / `prerelease` PASS。admin `npx clasp deployments --json` で `@209` 同期確認。`npx clasp run healthCheck --json` は Execution API 実行権限で失敗。操作者実機確認で一括メール送受信と添付ファイル送信が成功することを確認済。
- Detail: `docs/release-notes-2026.md` v376.49。

### 2026-06-18 `v376.48`
- Scope: 宛名リスト出力コンソールの「発送区分の選択」を `広報誌発送` / `広報誌のみ発送` / `お知らせ発送` の 3 択に修正。v376.47 の下段 `発送対象` フィルター案を廃止。DB schema 不変、admin split のみ更新。
- Integrated fixed deployments: `@358` x2 ／ Member split: `@117` ／ Admin split: `@208`
- Verification: `typecheck` / `test:mailing-list` 5 件 / 3 split build / 3 split `var テーブル定義` and `processApiRequest` grep / `prerelease` PASS。admin `npx clasp deployments --json` で `@208` 同期確認。`npm run test:responsive:admin` は再実行したが、保存済み storageState が Google ログインへ戻され `App frame did not appear within 50s` のため未 PASS。
- Detail: `docs/release-notes-2026.md` v376.48。

### 2026-06-18 `v376.47` (superseded by v376.48)
- Scope: 宛名リスト出力コンソールに発送対象フィルター（広報誌のみ / お知らせ発送対象）を追加。DB schema 不変、admin split のみ更新。
- Integrated fixed deployments: `@358` x2 ／ Member split: `@117` ／ Admin split: `@207`
- Verification: `test:mailing-list` 4 件追加、`prerelease` PASS、admin `npx clasp deployments --json` で `@207` 同期確認。`npx clasp run healthCheck` は Execution API 実行権限で失敗。`npm run test:responsive:admin` は通常経路で `ERR_NETWORK_ACCESS_DENIED`、承認経路で timeout のため未完了。実ブラウザ確認は `HANDOVER.md` §2-1 に操作者タスクとして残存。
- Detail: `docs/release-notes-2026.md` v376.47。

### 2026-06-11 `v376.46`
- Scope: 会計年度ステータス判定の単一情報源化（DRY 是正）。会員リストと宛先リスト出力の「在籍中」人数ぶれを解消。DB schema 不変、admin split のみ更新。
- Integrated fixed deployments: `@358` x2 ／ Member split: `@117` ／ Admin split: `@206`
- Verification: `test:member-fiscal-status` 11 件 PASS、`prerelease` PASS、admin `npx clasp deployments --json` で `@206` 同期確認。実機確認（会員リスト在籍中＝宛先リスト在籍中の一致）は `HANDOVER.md` §2-1 に操作者タスクとして残存。
- Detail: `docs/release-notes-2026.md` v376.46。

### 2026-06-10 `v376.43.1` current public/member artifact
- Scope: 全メール種別テンプレート管理 Phase B + build pruner hotfix。public/member 起動エラーをロールバック後に修正し、3 split に再反映。
- Integrated fixed deployments: `@358` x2 ／ Member split: `@117` ／ Admin split: `@203`
- Verification: 全 3 split に `var テーブル定義` 残存 grep 確認、公開 `test:a11y` 0 違反、`test:responsive` 7 VP PASS。
- Detail: `docs/release-notes-2026.md` v376.43 / v376.43.1。

### 2026-06-06 `v376.38`
- Scope: テスト観点表評価（`docs/247`）+ a11y AA コントラスト是正（`bg-sky-600`→`bg-sky-700`、`src/public-portal/App.tsx`）+ `npm audit fix`（moderate 7→5）。Code.gs に v376.36 archive 表定義(dormant・DB_SCHEMA_VERSION 不変)も同梱。
- Integrated fixed deployments: `@356` x2 ／ Member split: `@115` ／ Admin split: `@197`
- Verification: typecheck/build/boundary PASS。`npx clasp deployments --json` 一致確認。`npm run test:a11y` で critical/serious/moderate/minor=0 を live 再確認、`test:responsive` 全7VP PASS。

### 2026-06-03 `v376.35`
- Scope: 申込URL 無効時は公開ポータルの申込ボタン自体を非表示（閲覧のみ）。`trainingOptions.ts` を `resolveApplyCta()`（none/external/internal）へ。`PublicTrainingList` は none で CTA 非描画、公開 deep-link も none は申込画面に飛ばさない。admin 設定説明を更新。純フロント（GAS 不変）。
- Integrated fixed deployments: `@355` x2 ／ Member split: `@114` ／ Admin split: `@196`
- Verification: typecheck / build / boundary 監査 PASS。`npx clasp deployments --json` で一致確認。途中 clasp RAPT 失効（`invalid_rapt`）で再ログイン後に再開。

### 2026-06-01 `v376.34`
- Scope: 研修任意項目トグルを「有効/無効」化し公開申込画面に反映。`fieldConfig` を公開表示の単一情報源化（`src/shared/trainingOptions.ts`）。`PublicTrainingList` で無効項目を非表示、`申込URL` 無効時は内部申込フロー。admin トグルを「有効/無効」改称。純フロント（GAS 不変）。
- Integrated fixed deployments: `@354` x2 ／ Member split: `@113` ／ Admin split: `@195`
- Verification: typecheck / build / boundary 監査 PASS。`npx clasp deployments --json` で一致確認（member は一度自動版数取得ミスで @112 に出たため @113 へ再 redeploy 済）。実ブラウザ確認は操作者。

### 2026-06-01 `v376.33`
- Scope: 研修編集モーダルの入力フォーカス喪失バグ修正。`TrainingDetailModal` / `PdfPreviewModal` の focus 管理 `useEffect` 依存から `onClose` を外し（ref 経由参照・依存 `[open]` のみ）、入力1文字ごとの effect 再実行によるフォーカス奪取を解消。純フロント（GAS Code.gs 不変）。
- Integrated fixed deployments: `@353` x2（`PdfPreviewModal` 修正）
- Member split: `@112`（`PdfPreviewModal` 修正）
- Admin split: `@194`（`TrainingDetailModal` = 報告バグ本体 + `PdfPreviewModal`）
- Verification: `npm run typecheck` / build / boundary 監査 PASS（GAS コード不変）。`npx clasp deployments --json` で全 fixed deployment 一致確認。実ブラウザ確認は操作者。

### 2026-06-01 `v376.32`
- Scope: 公開ポータル研修ディープリンク。`doGet` が `e.parameter`（`t`=研修ID / `p`=page）を許可制 sanitize して `window.__DEEPLINK__` 注入。公開 SPA がロード後に1回適用。admin 研修管理に「申込リンク」コピー（正式 public URL を `src/config/publicPortal.ts` で定数化）。GAS 予約語 `c`/`sid` 不使用。
- Integrated fixed deployments: `@352` x2
- Member split: `@111`（共通 doGet 注入のみ・挙動不変）
- Admin split: `@193`
- Verification: `npm run typecheck` / build / `security:public-boundary`・`security:split-boundary` PASS（public top-level は `doGet`/`healthCheck`/`processApiRequest` のまま不変）。`npx clasp deployments --json` で全 fixed deployment の version 一致を確認。実ブラウザ確認は操作者（`HANDOVER.md` §2-1 #1）。

> 現行本番状態は本書冒頭ヘッダおよび `HANDOVER.md` を正とする。
> `v373` 以降の個別 release 記録は `docs/release-notes-2026.md` を参照。
> 以下は `v372.9` 以前の歴史的記録（historical records）。

### 2026-05-20 `v372.9`
- Scope: 名簿出力 Visual Designer S2。出力列を `@dnd-kit` で drag-drop 並び替え可能化。既存の ↑/↓ ボタンも残置。admin split のみ変更。
- Integrated fixed deployments: `@341` x2（変更なし）
- Member split: `@99`（変更なし）
- Admin split: `@145`
- Detail: `docs/archive/release_history/232_RELEASE_STATE_v372.9_ROSTER_S2_DRAG_DROP_2026-05-20.md`
- Verification: `npm run prerelease` PASS、`npx clasp deployments --json` で admin fixed deployment `@145` を確認済み。

### 2026-05-20 `v372.8`
- Scope: 名簿出力 Visual Designer S2 部分対応。列幅と日付/数値書式をテンプレ列へ設定できるようにし、プレビューと CSV 出力へ反映。admin split のみ変更。
- Integrated fixed deployments: `@341` x2（変更なし）
- Member split: `@99`（変更なし）
- Admin split: `@144`
- Detail: `docs/archive/release_history/231_RELEASE_STATE_v372.8_ROSTER_S2_FORMAT_WIDTH_2026-05-20.md`
- Verification: `npm run prerelease` PASS、`npx clasp deployments --json` で admin fixed deployment `@144` を確認済み。

### 2026-05-20 `v372.7`
- Scope: 第三者評価 #1 の是正。Drive bytes / thumbnail proxy を `T_研修.案内状URL` / `案内状サムネイルURL` に登録された fileId のみに制限し、未許可 fileId は fail-closed にする。
- Integrated fixed deployments: `@341` x2
- Member split: `@99`
- Admin split: `@143`
- Detail: `docs/archive/historical/230_SECURITY_REMEDIATION_DRIVE_PROXY_ALLOWLIST_2026-05-20.md`
- Verification: `npx clasp deployments --json` で integrated/public 2 本、member split、admin split の fixed deployment version を確認済み。

### 2026-05-17 `v370`
- Scope: v368 の Logger.log 内 `srcMemberId` undefined 参照を `sourceMemberId` に修正し、事業所入会申込承認時の partial 登録クラッシュを解消。admin HEAD には v370.1 の partial application 診断/cleanup helper も含む。
- Integrated fixed deployments: `@329` x2
- Member split: `@87`
- Admin split: `@129`
- Detail: `docs/archive/release_history/225_RELEASE_STATE_v360_to_v370_2026-05-17.md`
- Pending: `runRebuildSchemaForV360` の operator 実行、`runCleanupPartialBusinessV370_53779700` の operator 実行と再承認、v361 以降の実ブラウザ確認。

### 2026-05-16 `v361`
- Scope: v360 の研修名簿・出欠管理・一括メール明細を本番反映後、SheetJS xlsx dynamic import が `import.meta.url` を bundle に残して admin/member shell をクラッシュさせたため、xlsx を完全除去して UTF-8 BOM 付き CSV 出力へ切替。`scripts/compress-html.mjs` に build 時 `import.meta` 残存検知 gate を追加。
- Integrated fixed deployments: `@319` x2
- Member split: `@76`
- Admin split: `@117`
- Detail: `docs/224_RESUME_v360_2026-05-16.md` and `docs/archive/release_history/223_RELEASE_STATE_v360_2026-05-16.md`
- Pending: admin split で `runRebuildSchemaForV360` を 1 回実行し、Logger.log の `xorViolations: 0` と実ブラウザ動作を確認する。

### 2026-05-16 `v359`
- Scope: 会員ログイン UX / パスワード再設定を改善。会員ログインは `memberLogin` で認証を先に完了し、会員ポータルデータは遅延ロードへ変更。ログイン画面にログインID保存、パスワード表示/非表示、`ログインID + 登録メールアドレス` によるパスワード再設定メール送信を追加。事業所職員アカウントの登録メール正本は `T_事業所職員.メールアドレス`。確認コードは 30 分有効の短期キャッシュ hash 保存。
- Integrated fixed deployments: `@317` x2
- Member split: `@74`
- Admin split: `@115`
- Detail: `docs/archive/release_history/222_RELEASE_STATE_v359_2026-05-16.md`

### 2026-05-16 `v358`
- Scope: 案内 PDF lightbox プレビューを **高解像度 PNG (w2000) `<img>` モーダル** に着地。`getFileThumbnail_` に `size` パラメータ追加 + `extractDriveFileId_` 共通ヘルパー導入で URL parse 強化 (`/d/`, `?id=`, URL encode 対応)。Drive `/preview` iframe (v355) と blob URL iframe (v357) の構造的不可能性を確認し、安定経路に統一。
- Integrated fixed deployments: `@316` x2
- Member split: `@73`
- Admin split: `@114`
- Detail: `docs/archive/release_history/221_RELEASE_STATE_v354_to_v358_2026-05-16.md` (v354〜v358 統合)

### 2026-05-15 `v353`
- Scope: 会員マイページの「受付中の研修」(`src/components/TrainingApply.tsx`) を v352 と同じ A4 縦サムネイル + 詳細情報 2 カラムカードへ改修。v352 では誤って public portal を改修していた認識違いを修正。member split のみ更新。
- Integrated fixed deployments: `@311` x2 (unchanged, v352)
- Member split: `@68`
- Admin split: `@108` (unchanged, v350)
- Detail: `docs/archive/release_history/220_RELEASE_STATE_v353_2026-05-15.md`

### 2026-05-14 `v352`
- Scope: 公開ポータル「現在受付中の研修」一覧を A4 縦 PDF サムネイル + 詳細情報の 2 カラムカードへ再設計。`PdfThumbnail` に `aspectRatio` prop 追加。WCAG 2.5.5 / semantic HTML 準拠。public のみ更新、member/admin は v350 のまま。
- Integrated fixed deployments: `@311` x2
- Member split: `@66` (unchanged, v350)
- Admin split: `@108` (unchanged, v350)
- Detail: `docs/219_RELEASE_STATE_v352_2026-05-14.md`

### 2026-05-14 `v351` — **ROLLED BACK**
- Scope (intended): pdfjs-dist client-side レンダリングで 1 ページ目を即時生成。
- Cause of rollback: `pdfjs-dist/build/pdf.mjs:9421` の `import.meta.url` が `vite-plugin-singlefile` の plain `<script>` 化と組み合わさり、admin shell の bundle parse 時に `Uncaught SyntaxError: Cannot use 'import.meta' outside a module` を投げ、管理画面全体がクラッシュ。
- Action taken: 全 4 fixed deployment を `@309 x2 / @66 / @108` (`v350`) へ即時 redeploy 戻し。git 上の v351 commit (`606c520 / f1ed4be / 37d92c5`) は履歴として保持。
- Next attempt 方針: `@rollup/plugin-replace` で pdfjs-dist の `import.meta.url` を空文字置換、または Vite alias で patched build に差替え。memory: `feedback_pdfjs_dist_vite_singlefile_trap.md`
- Detail: `docs/218_RELEASE_STATE_v351_2026-05-14.md`

### 2026-05-14 `v350`

- Scope: 案内 PDF サムネイル運用強化。Web 検索（Latenode community / Drive API v3 file metadata guide）のベストプラクティスに基づき (1) `generateAndSaveThumbnailForPdf_` を `hasThumbnail` field + 5s×5 retry = 25s 同期に強化、(2) `processPendingThumbnails` を 10 分 trigger で後追い backfill 化、(3) `regenerateThumbnailForTraining` admin action + 編集モーダル「サムネイル再生成」ボタンを追加。
- Integrated fixed deployments: `@309` x2
- Member split: `@66`
- Admin split: `@108`
- Detail: `docs/217_RELEASE_STATE_v350_2026-05-14.md`
- Operator setup: Apps Script editor (admin) で `setupPendingThumbnailsTrigger` を 1 回 Run（10 分 trigger 登録）。

### 2026-05-14 `v349`
- Scope: 案内 PDF サムネイル問題の構造的解消。`uploadTrainingFile_` がアップロード時に PNG 1 ページ目を Drive 上に永続化（自分が今 createFile したばかりなので thumbnailLink が確実に取れる、identity 罠を回避）。`getFileThumbnail_` は PNG fileId から DriveApp.getBlob() するだけに簡素化。`saveTraining_` で旧ファイル trash、admin top-level `regenerateAllThumbnails` で既存研修の MASTER 一括 backfill。
- Integrated fixed deployments: `@308` x2
- Member split: `@65`
- Admin split: `@107`
- Detail: `docs/216_RELEASE_STATE_v349_2026-05-14.md`

### 2026-05-14 `v347`
- Scope: 案内 PDF サムネイル真因を本番ログ駆動で確定し修正。v346 で Authorization 付与しても `drive.google.com/thumbnail` は PDF を 403 で拒否することが判明。`getFileThumbnail_` を Drive REST API v3 `files.get?fields=thumbnailLink` → `lh3.googleusercontent.com/...` への Bearer 付き UrlFetchApp 二段構えへ書換。`CacheService` 1h TTL 維持、OAuth スコープ変更なし。
- Integrated fixed deployments: `@306` x2
- Member split: `@63`
- Admin split: `@105`
- Detail: `docs/215_RELEASE_STATE_v347_2026-05-14.md`

### 2026-05-13 `v345`
- Scope: 案内 PDF サムネイルが v344 後も「PDF プレビューを読み込めませんでした」を出していた真因を再特定し修正。`DriveApp.getThumbnail()` は PDF に対し常に null を返す Apps Script の既知制約だった。`getFileThumbnail_` を `UrlFetchApp(drive.google.com/thumbnail?id=...&sz=w400)` + base64 化へ書換、`CacheService` 1h TTL を追加。OAuth スコープ追加なし。（本番ログで 403 が残存したため v346/v347 で再改修）
- Integrated fixed deployments: `@304` x2
- Member split: `@61`
- Admin split: `@103`
- Detail: `docs/214_RELEASE_STATE_v345_2026-05-13.md`

### 2026-05-13 `v344`
- Scope: 案内 PDF サムネイル画像が全 3 ポータルで壊れた画像になっていた事象を修正。`drive.google.com/uc?export=view&id=...` の hotlink 制限が原因。PdfThumbnail を GAS `getFileThumbnail` proxy 経由の base64 data URL 取得に切替。3 境界 ACL / build allowlist / audit allowlist にも追加。
- Integrated fixed deployments: `@303` x2
- Member split: `@60`
- Admin split: `@102`
- Detail: `docs/213_RELEASE_STATE_v344_2026-05-13.md`

### 2026-05-13 `v343`
- Scope: 管理者ポータル「登録済み管理者アカウント」一覧の事業所職員紐付け行で「表示名」列が氏名を含まなかった事象を修正。`getAdminPermissionEntries_` で `staffMap[linkedStaffId]` も参照し `氏名（権限）` 形式へ統一。
- Integrated fixed deployments: `@302` x2（変更なし、v342 artifact）
- Member split: `@59`（変更なし、v342 artifact）
- Admin split: `@101`
- Detail: `docs/212_RELEASE_STATE_v343_2026-05-13.md`

### 2026-05-13 `v342`
- Scope: DB schema-shift 構造的再発防止。`writeSheetHeaders_` を name-based shift 対応にし、列追加・列名変更でデータ行が旧位置に残ることを防止。`auditDeleteFlagColumns_` を追加し、削除フラグ列に boolean 以外の値があれば Logger 警告。`docs/09` の release checklist に schema 変更時の `runRebuildSchemaForV<N>` 手動実行と警告ログ検査手順を追記。
- Integrated fixed deployments: `@302` x2
- Member split: `@59`
- Admin split: `@100`
- Detail: `docs/211_RELEASE_STATE_v342_2026-05-13.md`

### 2026-05-13 `v341`
- Scope: Fixes annual fee management -> member detail navigation so it does not depend on the admin member list being loaded. Public deployments unchanged.
- Integrated fixed deployments: `@301` x2（変更なし、v340 artifact）
- Member split: `@58`
- Admin split: `@99`
- Detail: `docs/archive/release_history/210_RELEASE_STATE_v341_2026-05-13.md`

### 2026-05-12 `v340`
- Scope: Adds the admin-only member status note field and deploys the schema initialization guard that prevents existing table headers from being rewritten before name-based migration.
- Integrated fixed deployments: `@301` x2
- Member split: `@57`
- Admin split: `@98`
- Detail: `docs/209_RELEASE_STATE_v340_2026-05-12.md`

### 2026-05-12 `v338`
- Scope: 管理者ポータルの会員一覧・年会費管理で、個人/賛助会員の勤務先事業所名検索が効かない不具合を修正。admin dashboard / annual fee API の `officeName` を `T_会員.勤務先名` 参照へ修正。
- Integrated fixed deployments: `@299` x2（変更なし、v335 artifact）
- Member split: `@55`（変更なし、v335 artifact）
- Admin split: `@96`
- Detail: `docs/207_RELEASE_STATE_v338_2026-05-12.md`

### 2026-05-12 `v337`
- Scope: v335 schema-shift incident の診断/復旧関数 cleanup を admin fixed deployment へ反映。public / member は変更なし。
- Integrated fixed deployments: `@299` x2（変更なし、v335 artifact）
- Member split: `@55`（変更なし、v335 artifact）
- Admin split: `@95`
- Detail: `docs/205_RELEASE_STATE_v337_2026-05-12.md`

### 2026-05-12 `v336`
- Scope: 会員管理コンソール（会員一覧）と年会費管理コンソールのキーワード検索で、個人/賛助会員の勤務先事業所名でもヒットするよう改善。会員一覧フィルタを共通 `matchesSearchQuery` に統一。
- Integrated fixed deployments: `@299` x2（変更なし、v335 artifact）
- Member split: `@55`（変更なし、v335 artifact）
- Admin split: `@94`
- Detail: `docs/203_RELEASE_STATE_v336_2026-05-12.md`

### 2026-05-12 `v335`
- Scope: 公開ポータル入会申込を変更申請キュー化。介護支援専門員番号による同一人物移行、`TRANSFERRED`、`T_会員.移行日`、`T_人物統合ログ` を追加。
- Integrated fixed deployments: `@299` x2
- Member split: `@55`
- Admin split: `@93`
- Detail: `docs/202_RELEASE_STATE_v335_2026-05-12.md`

### 2026-05-12 `v334`
- Scope: 役員管理で状態変更・役職・就任日・退任日・備考を編集可能化。役員管理ページの不要な全体データ取得を停止して読み込みを高速化。
- Integrated fixed deployments: `@298` x2
- Member split: `@54`
- Admin split: `@92`
- Detail: `docs/201_RELEASE_STATE_v334_2026-05-12.md`

### 2026-05-12 `v333`
- Scope: 役員向け請求を活動報告 / 経費請求の 2 系統へ分離。業務分類マスタ、全役員表示組織、HEIC/HEIF→JPG 変換、管理者確認 UI を追加。
- Integrated fixed deployments: `@297` x2
- Member split: `@53`
- Admin split: `@91`
- Detail: `docs/200_RELEASE_STATE_v333_2026-05-12.md`
- Note: pre-release backup via `clasp run` was blocked by Execution API permission. User explicitly approved proceeding with Google Sheets version history as rollback path.

### 2026-05-11 `v332`

- Scope: パスワード規約を 8〜20 文字へ調整し、規約パネルからセキュリティ理由文を除去。`getOfficerMasterData` の member sessionToken 付与漏れを修正し、ClaimCard の生エラーコード表示を利用者向け文言へ変更。
- Integrated fixed deployments: `@296` x2
- Member split: `@52`
- Admin split: `@90`
- Detail: `docs/archive/release_history/199_RELEASE_STATE_v320_to_v332_2026-05-11.md`

### 2026-05-06 `v308`

- Scope: 会員詳細編集画面の年会費表示を、2024 年度以降、当年度から過去 4 年分へ修正。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@68`
- Detail: `docs/193_RELEASE_STATE_v308_2026-05-06.md`

### 2026-05-06 `v307`

- Scope: 管理コンソールの会員詳細編集画面に、年会費の年度行ごとの表示・編集・保存機能を追加。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@67`
- Detail: `docs/192_RELEASE_STATE_v307_2026-05-06.md`

### 2026-05-06 `v306`

- Scope: 管理コンソールの保存後バックグラウンド再読込で member portal action を呼び得る状態管理を修正。年会費コンソール等の保存後に `unsupported_action` が App 全体の fatal error にならないようにした。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@66`
- Detail: `docs/190_RELEASE_STATE_v306_2026-05-06.md`

### 2026-05-05 `v305`

- Scope: 宛名リスト・名簿出力の年度基準判定を `getMemberFiscalSnapshot_()` へ共通化。年会費未納対象は選択年度内会員に限定し、年度内退会者は対象に含める。氏名検索は半角/全角スペース有無に依存しない共通検索へ修正。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@65`
- Detail: `docs/188_RELEASE_STATE_v305_2026-05-05.md`

### 2026-05-05 `v304`

- Scope: 会員管理コンソールの事業所職員一覧 UI を修正。タブ表示を「事業所職員」に変更し、詳細遷移対象を事業所名クリックのみに限定。氏名・カナは表示のみ、メール配信列を追加し、一括保存に対応。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@64`
- Detail: `docs/186_RELEASE_STATE_v304_2026-05-05.md`

### 2026-05-04 `v303`

- Scope: v302 の `staffRows` 追加後も旧 `adminDashboard` cache が残る条件を避けるため、`staffRows` なし cache を無視して再生成する guard を追加。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@63`
- Detail: `docs/184_RELEASE_STATE_v303_2026-05-04.md`

### 2026-05-04 `v302`

- Scope: 会員管理コンソールの事業所職員一覧を `T_事業所職員` 由来の `staffRows` で表示するよう修正。cache 集計と一覧のデータソース不一致を解消。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@62`
- Detail: `docs/183_RELEASE_STATE_v302_2026-05-04.md`

### 2026-05-04 `v301`

- Scope: 管理コンソール未反映報告を受け、v300 と同一機能差分の admin artifact を再生成して admin fixed deployment を再同期。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@61`
- Detail: `docs/182_RELEASE_STATE_v301_2026-05-04.md`

### 2026-05-04 `v300`

- Scope: 会員管理コンソールの事業所会員ビューを事業所職員一覧へ修正し、氏名・カナ・メール・区分・在籍状況の一括編集と一括保存に対応。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@60`
- Detail: `docs/181_RELEASE_STATE_v300_2026-05-04.md`

### 2026-05-04 `v299`

- Scope: 会員管理コンソールに事業所会員ビューを追加。追加 API なしで既存 state 派生により事業所番号・事業所名・代表者・職員情報を横断検索可能にした。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@59`
- Detail: `docs/180_RELEASE_STATE_v299_2026-05-04.md`

### 2026-05-04 `v298`

- Scope: 振込口座管理タブの事業所職員役員対応。管理 UI の対象役員選択を `member:<会員ID>` / `staff:<職員ID>` の discriminated key に変更し、`staffId` payload で口座取得・保存・削除できるよう修正。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`（変更なし）
- Admin split: `@58`
- Detail: `docs/178_RELEASE_STATE_v298_2026-05-04.md`

### 2026-05-04 `v297`

- Scope: 事業所職員を役員に割当て可能にした。DB 3 テーブルへ `職員ID` を追加し、会員ID / 職員ID の XOR 制約、紐づけ変更、退職時自動退任を導入。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@44`
- Admin split: `@57`
- Schema migration applied from Apps Script editor on 2026-05-04.
- Detail: `docs/177_RELEASE_STATE_v297_2026-05-04.md`

### 2026-05-03 `v296`

- Scope: 請求 UI フル実装。会員マイページの `ClaimCard`、管理者の `ClaimManagementConsole`、DriveApp ファイルアップロード、関連 GAS 関数を追加。member split に `drive` scope を追加したため、初回アクセス時に OAuth 再承認が必要。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@43`
- Admin split: `@55`

### 2026-05-03 `v295`

- Scope: 役員管理フル実装。DB 8 テーブル、GAS API、システム設定マスタ管理、役員割当て、口座管理、支払い履歴、会員ポータル役員表示を追加。
- Integrated fixed deployments: `@290` x2（変更なし）
- Member split: `@41`
- Admin split: `@53`
- `runRebuildSchemaForV295` applied to production DB from Apps Script editor on 2026-05-03.

### 2026-05-01 `v291`

- Scope: パスワード保存を versioned PBKDF2-HMAC-SHA256 + verifier-side pepper へ更新。member/admin split boundary audit を prerelease gate 化。
- Integrated fixed deployments: `@290` x2
- Member split: `@40`
- Admin split: `@48`
- Detail: `docs/173_RELEASE_STATE_v291_2026-05-01.md`
