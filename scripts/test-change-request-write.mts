/**
 * 2026-12-19 変更申請の承認・却下の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に寄せる 1 回目（docs/340 §9.5・段 4）。
 *
 * 1. 承認（E3・W5）: 職員のログインID 変更・連絡先メール変更のメールは、申請を APPROVED に書いてキャッシュを消した後に送る。
 *    宛先と本文は変えない。APPROVED を書けなかったら送らない（5 回目で情報変更の承認を作り直したので、7 の検査に移した）
 * 2. 却下（W2・W3・W5）: operationId 必須。申請の行と操作記録を 1 回の一括書き込みで書く。却下メールは書けた後・鍵の外。
 *    同じ操作ID の 2 回目は前の結果を返しメールを送らない。処理済み・見つからない・鍵が取れないは今までどおり { success:false, error }
 * 3. 配線: 却下の入口は鍵を却下の関数の中で取る。画面は useSubmitGuard（W4）、却下は submitWithOutcomeCheck と getOperationResult（W3）
 * 4. 退会の承認（2026-12-20・段 4 の 2 回目・E1・E2）: operationId 必須。会員の行（saveMemberCore_ が保存するのと同じ値）・
 *    認証アカウントの停止（即時退会）・申請の APPROVED・操作記録を 1 回の一括書き込みで書く。キャッシュの消去・監査ログ・
 *    退会の確認メール・承認メール・Chat は書けた後・鍵の外。監査ログを書けなくても承認は取り消さず Chat の要確認で知らせる。
 *    （このときほかの申請種別は operationId を受け取るが使わなかった。5 回目でその扱いを無くした）
 * 5. 職員の除籍・追加の承認（2026-12-20・段 4 の 3 回目・E1）: operationId 必須。職員の行・認証アカウント（除籍は停止・追加は作成）・
 *    申請の APPROVED・操作記録を 1 回の一括書き込みで書く。職員数の上限・番号の重なり・代表者の除籍は今どおり書く前に断る。
 *    同じ申請で追加する職員どうしのログインID・職員ID・番号は重ねない。案内メール・承認メール・Chat・キャッシュの消去は書けた後・鍵の外
 * 6. 入会の承認（2026-12-20・段 4 の 4 回目・E1）: operationId 必須。会員の行・職員の行（事業所）・認証アカウント・申請の APPROVED・
 *    操作記録を 1 回の一括書き込みで書く。一括書き込みが拒否されたら会員は作られず申請は審査待ちのまま（承認し直しても 2 人にならない）。
 *    初期パスワードを載せた認証情報メール・承認メール・Chat は書けた後・鍵の外。操作記録と応答にパスワード・ログインID・個人情報を入れない
 * 7. 情報変更の承認（2026-12-20・段 4 の 5 回目・E1・E2）: operationId 必須。会員の行・会員のログインID・職員の追加・除籍・情報変更
 *    （職員のログインID を含む）・申請の APPROVED・操作記録を 1 回の一括書き込みで書く。反映できない職員の項目は書く前に飛ばして知らせ、
 *    残りを書く（本人への確認・承認メールは止める）。拒否されたら何も変わらない。メール・Chat・監査ログは書けた後・鍵の外。
 *    知らない申請種別は書かずに断る。計画つきの updateStaff_ は権限・状態の変更を受け付けない
 *
 * GAS_SOURCE_ROOT を渡すと、そのディレクトリの gas-src で動かす（直す前のコードで落ちることの確認用）。
 *
 * gas-src の実関数を取り出して、偽のスプレッドシートと偽の Sheets API（全部反映か、何も反映しないか）で動かす。
 * ミラー実装にしない（AGENTS L3.1）。会員・職員・認証アカウントを書く関数は本物を動かす（メール・Chat・設定・パスワードは記録するだけの偽物）。
 * 配線（入口・画面）だけ文字列で確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = process.env.GAS_SOURCE_ROOT ? readGasSource(process.env.GAS_SOURCE_ROOT) : readGasSource();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function blockAt(src: string, start: number, head: string): string {
  const open = src.slice(start + head.length).search(/[{[]/) + start + head.length;
  const close = src[open] === '{' ? '}' : ']';
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === src[open]) depth += 1;
    if (src[i] === close) { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${head} の終わりが見つからない`);
}
function block(src: string, head: string): string {
  const start = src.indexOf(head);
  assert.notEqual(start, -1, `${head} が見つからない`);
  return blockAt(src, start, head);
}
const fn = (name: string) => block(source, `function ${name}(`);
const fnOpt = (name: string) => {
  const head = `function ${name}(`;
  const start = source.indexOf(head);
  return start < 0 ? '' : blockAt(source, start, head);
};

const schemaEnv = `var テーブル定義 = {};
  ${block(source, "テーブル定義['T_変更申請'] = ")};
  ${block(source, "テーブル定義['T_操作記録'] = ")};`;
const SCHEMA = new Function(`${schemaEnv}; return テーブル定義;`)() as Record<string, string[]>;
const CR_H = SCHEMA['T_変更申請'];
const OP_H = SCHEMA['T_操作記録'];
// 職員の表は getRowsAsObjects_ の偽物でだけ読む。承認が見る列だけ持たせる
const STAFF_H = ['職員ID', '会員ID', '姓', '名', '氏名', 'メールアドレス', '介護支援専門員番号', '職員状態コード', '職員権限コード', '削除フラグ'];
// 会員・認証アカウントは本物の列（退会の承認は本物の saveMemberCore_ と disableAuthAccountsByMemberId_ で計画する）
const tableDefStart = source.indexOf('var テーブル定義 = {');
assert.notEqual(tableDefStart, -1);
const tableDef = (name: string) => {
  const head = `  ${name}: `;
  const at = source.indexOf(head, tableDefStart);
  assert.notEqual(at, -1, `${name} の定義が無い`);
  return new Function(`return ${blockAt(source, at, head).slice(head.length)};`)() as string[];
};
const MEMBER_H = tableDef('T_会員');
const AUTH_H = tableDef('T_認証アカウント');
// 職員の除籍・追加の承認は本物の列で（removeStaffFromOffice_・addApprovedStaffMember_ を本物で動かす）
const STAFF_REAL_H = tableDef('T_事業所職員');
const memberRow = (over: Record<string, unknown> = {}): unknown[] => {
  const base: Record<string, unknown> = {
    会員ID: 'M1', 会員種別コード: 'INDIVIDUAL', 会員状態コード: 'ACTIVE', 入会日: '2020-04-01', 退会日: '', 退会処理日: '',
    姓: '★退会', 名: '花子', セイ: 'タイカイ', メイ: 'ハナコ', 介護支援専門員番号: '12345678', 代表メールアドレス: 'member@example.invalid',
    携帯電話番号: '090-0000-0000', 勤務先名: '★事業所', 勤務先郵便番号: '573-0000', 勤務先都道府県: '大阪府', 勤務先市区町村: '枚方市',
    勤務先住所: '1-1', 勤務先電話番号: '072-000-0000', 発送方法コード: 'EMAIL', 郵送先区分コード: 'OFFICE',
    削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z',
  };
  const merged = { ...base, ...over };
  return MEMBER_H.map((h) => (merged[h] === undefined ? '' : merged[h]));
};
const authRow = (id: string, memberId: string, enabled: boolean, over: Record<string, unknown> = {}): unknown[] => {
  const base: Record<string, unknown> = {
    認証ID: id, 認証方式: 'PASSWORD', ログインID: id + '-login', 会員ID: memberId, アカウント有効フラグ: enabled,
    削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z', ...over,
  };
  return AUTH_H.map((h) => (base[h] === undefined ? '' : base[h]));
};

const ADMIN = 'admin@example.invalid';
const adminSession = { loginId: ADMIN, displayName: '★事務局' };
const REP = 'rep@example.invalid';
const OLD_STAFF = 'staff-old@example.invalid';
const NEW_STAFF = 'staff-new@example.invalid';

let seq = 0;
const opId = () => `7c1d2e3f-2222-4333-8444-${String(++seq).padStart(12, '0')}`;

function crRow(over: Record<string, unknown> = {}): unknown[] {
  const base: Record<string, unknown> = {
    申請ID: 'CR-1', 会員ID: 'M1', 会員種別コード: 'BUSINESS', 申請種別コード: 'MEMBER_UPDATE', 申請状態コード: 'PENDING',
    申請内容JSON: '{}', 連絡先メールアドレス: REP, 申請者表示名: '★代表者', 申請日時: '2026-12-01T00:00:00.000Z',
    処理日時: '', 処理者メールアドレス: '', 処理備考: '', 作成日時: '2026-12-01T00:00:00.000Z', 更新日時: '2026-12-01T00:00:00.000Z', 削除フラグ: false,
  };
  const merged = { ...base, ...over };
  return CR_H.map((h) => (merged[h] === undefined ? '' : merged[h]));
}
const staffRow = () => ['S1', 'M1', '★職員', '太郎', '★職員 太郎', OLD_STAFF, '12345678', 'ENROLLED', 'STAFF', false];

function newDb(crRows: unknown[][], opts: { crHeaders?: string[]; members?: unknown[][] } = {}) {
  return fakeDb({
    T_変更申請: [opts.crHeaders || CR_H, ...crRows], T_事業所職員: [STAFF_H, staffRow()], T_操作記録: [OP_H],
    T_会員: [MEMBER_H, ...(opts.members || [memberRow()])],
    T_認証アカウント: [AUTH_H, authRow('A1', 'M1', true), authRow('A2', 'M1', false), authRow('A3', 'M2', true)],
  });
}

type Ev = { kind: string; detail?: any };

type LoadOpts = { tickingClock?: boolean; lockOk?: boolean; failAudit?: boolean; settings?: Record<string, string>; uuids?: string[]; secrets?: boolean; failMailKinds?: string[] };
function load(db: ReturnType<typeof newDb>, opts: LoadOpts = {}) {
  const events: Ev[] = [];
  const lock = { held: false };
  const deps = {
    db, rowsOf, events, lock, AUTH_H, MEMBER_H, STAFF_REAL_H,
    settings: opts.settings || {},
    // getUuid の偽物: 渡された値を順に返し、尽きたら連番（本物は毎回違う）
    uuids: (opts.uuids || []).slice(), uuidSeq: 0,
    secrets: !!opts.secrets,
    failMailKinds: opts.failMailKinds || [],
    lockOk: opts.lockOk !== false,
    failAudit: !!opts.failAudit,
    // tickingClock: new Date() を呼ぶたびに 1 ミリ秒進む時計（本物は計画の途中で時刻が進みうる）
    tickingClock: !!opts.tickingClock, clock: 0, RealDate: Date,
    batch: (requests: any[]) => { const r = applyBatch(db, requests); events.push({ kind: 'batch' }); return r; },
    crStatus: () => String((rowsOf(db, 'T_変更申請')[0] || {})['申請状態コード'] || ''),
  };
  // 申請の表の「その場の書き込み」（承認の APPROVED）を順番の記録に残す
  const crSheet = db.sheets['T_変更申請'];
  const origRange = crSheet.getRange;
  crSheet.getRange = (r: number, c: number, nr = 1, nc = 1) => {
    const rng = origRange(r, c, nr, nc);
    const set = rng.setValues;
    rng.setValues = (v: unknown[][]) => {
      if ((deps as any).failCrWrite) throw new Error('書き込みに失敗（偽物）');
      set(v);
      events.push({ kind: 'write:T_変更申請' });
    };
    return rng;
  };
  const env = `
    var deps = arguments[0];
    var Date = !deps.tickingClock ? deps.RealDate : (function(R) {
      function D() {
        if (arguments.length) return new (Function.prototype.bind.apply(R, [null].concat([].slice.call(arguments))))();
        deps.clock += 1;
        return new R(R.now() + deps.clock);
      }
      D.UTC = R.UTC;
      D.now = function() { deps.clock += 1; return R.now() + deps.clock; };
      D.prototype = R.prototype;
      return D;
    })(deps.RealDate);
    var APP_SECURITY_BOUNDARY = 'admin';
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${(source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0]}
    ${[...source.matchAll(/^var CHANGE_REQUEST_\w+ = .*;$/gm)].map((m) => m[0]).join('\n')}
    var LOGIN_ID_CHANGED_DEFAULT_SUBJECT = 'LID-S'; var LOGIN_ID_CHANGED_DEFAULT_BODY = 'LID-B';
    var CONTACT_EMAIL_CHANGED_DEFAULT_SUBJECT = 'CEC-S'; var CONTACT_EMAIL_CHANGED_DEFAULT_BODY = 'CEC-B';
    var WITHDRAWAL_CONFIRM_DEFAULT_SUBJECT = ''; var WITHDRAWAL_CONFIRM_DEFAULT_BODY = '';
    var MEMBER_UPDATE_CONFIRM_DEFAULT_SUBJECT = 'MUC-S'; var MEMBER_UPDATE_CONFIRM_DEFAULT_BODY = 'MUC-B';
    var CARE_MANAGER_CONFLICT_GUIDANCE_ = '';
    ${(source.match(/^var NO_OFFICE_AFFILIATION_LABEL_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_RELAXED_RE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_STRICT_RE_ = .*;$/m) || [''])[0]}
    // 情報変更の承認が通す種別ごとの許可リスト（本物）
    ${block(source, 'var PUBLIC_INDIVIDUAL_UPDATE_ALLOWLIST_ = ')};
    ${block(source, 'var PUBLIC_BUSINESS_UPDATE_ALLOWLIST_ = ')};
    ${(source.match(/^var PUBLIC_SUPPORT_UPDATE_ALLOWLIST_ = [\s\S]*?^\}\);$/m) || [''])[0]}
    ${block(source, 'var PUBLIC_UPDATE_ALLOWLIST_BY_TYPE_ = ')};
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Logger = { log: function() {} };
    var Utilities = { formatDate: function() { return '2026-12-19'; }, getUuid: function() {
      return deps.uuids.length ? deps.uuids.shift() : 'uuid-' + String(++deps.uuidSeq);
    } };
    var LockService = { getScriptLock: function() { return {
      tryLock: function() { if (!deps.lockOk) return false; deps.lock.held = true; deps.events.push({ kind: 'lock' }); return true; },
      releaseLock: function() { deps.lock.held = false; deps.events.push({ kind: 'unlock' }); },
    }; } };
    var UrlFetchApp = { fetch: function() {
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
    function getOrCreateDatabase_() { return deps.db; }
    function getRowsAsObjects_(ss, name) { return deps.rowsOf(ss, name); }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function clearAllDataCache_() { deps.events.push({ kind: 'clearAllDataCache_' }); }
    function clearAdminDashboardCache_() { deps.events.push({ kind: 'clearAdminDashboardCache_' }); }
    function clearTrainingManagementCache_() { deps.events.push({ kind: 'clearTrainingManagementCache_' }); }
    // マスタは偽物（会員状態・発送方法・郵送先区分の実在だけを見る）
    function isKnownMasterCode_(ss, masterName, code) { return !!code; }
    function checkAdminBySession_() { throw new Error('承認から管理者セッションを受け直してはいけない'); }
    function validateBusinessStaffRoleTransition_() { throw new Error('退会の承認で職員を書き換えてはいけない'); }
    function syncBusinessStaffRows_() { throw new Error('退会の承認で職員を書き換えてはいけない'); }
    function appendAuditLogEntries_(entries) {
      if (deps.failAudit) throw new Error('監査ログを書けない（偽物）');
      deps.events.push({ kind: 'audit', detail: { entries: entries, status: deps.crStatus(), locked: deps.lock.held } });
      return entries.length;
    }
    // 情報変更の承認は職員の状態を変えないので、役員の自動退任は呼ばれない（呼んだら落とす）
    function autoRetireOfficerByStaffId_() { throw new Error('情報変更の承認で役員を退任させてはいけない'); }
    function renderConfiguredMail_(ss, sk, bk, ds, db, vars) { return { subject: ds, body: db + ':' + JSON.stringify(vars) }; }
    function deliverMail_(kind, to, subject, body) {
      if (deps.failMailKinds.indexOf(kind) >= 0) throw new Error('メールを送れない（偽物）');
      deps.events.push({ kind: 'mail', detail: { kind: kind, to: to, subject: subject, body: body, status: deps.crStatus(), locked: deps.lock.held } });
      return { sent: true };
    }
    function sendApprovalNotificationMail_() { deps.events.push({ kind: 'approvalMail', detail: { status: deps.crStatus(), locked: deps.lock.held } }); }
    function sendRejectionNotificationMail_(ss, info) {
      deps.events.push({ kind: 'rejectionMail', detail: { to: info.contactEmail, note: info.note, requestId: info.requestId, status: deps.crStatus(), locked: deps.lock.held } });
    }
    function memberTypeLabel_(t) { return t; }
    function buildChangeSummaryText_() { return ''; }
    function chatMembershipRequestTypeLabel_() { return ''; }
    function notifyMembershipChatForMember_(ss, type, memberId, details) {
      deps.events.push({ kind: 'chat', detail: { type: type, memberId: memberId, anomaly: details && details['異常内容'], status: deps.crStatus(), locked: deps.lock.held } });
    }
    function notifyMailFailureToChat_(kind, ctx, err) {
      deps.events.push({ kind: 'failureChat', detail: { type: kind, message: err && err.message, status: deps.crStatus(), locked: deps.lock.held } });
    }
    // 職員の追加が使う周り（設定・パスワード・案内メールの文面）は偽物。採番・照合・上限・番号の重なりは本物
    var テーブル定義 = { T_認証アカウント: deps.AUTH_H, T_会員: deps.MEMBER_H, T_事業所職員: deps.STAFF_REAL_H };
    var MEMBER_PORTAL_URL = 'https://example.invalid/member';
    function getSystemSettingValue_(ss, key) { return Object.prototype.hasOwnProperty.call(deps.settings, key) ? deps.settings[key] : ''; }
    function hasMasterOption_() { return true; }
    function getSystemSettingMap_(ss) { return deps.settings; }
    // secrets: 入会の承認の検査用に、平文・ソルト・ハッシュを見分けられる値にする
    function generateRandomPassword_() { return deps.secrets ? 'PlainPw-' + String(++deps.uuidSeq) : 'pw'; }
    function generateSalt_() { return deps.secrets ? 'SaltVal-' + String(++deps.uuidSeq) : 'salt'; }
    function hashPasswordCurrent_(pw, salt) { return deps.secrets ? 'HashOf(' + pw + ')' : 'hash'; }
    function formatAnnualFee_(v) { return String(v || 0) + '円'; }
    // 本物は設定の文面に差し込んで deliverMail_ に渡す（60_mail.gs）。宛先と差し込む値だけを記録する
    function sendCredentialEmail_(to, loginId, password, memberName, opts) {
      return deliverMail_('CREDENTIAL_EMAIL', to, 'CRED-S', 'ID=' + loginId + ' PW=' + password + ' 氏名=' + memberName);
    }
    function getBizEmailSettings_() {
      return { staffAddStaffEmailEnabled: true, staffAddRepEmailEnabled: true, staffAddStaffEmailSubject: 'SA-S', staffAddStaffEmailBody: 'ID={{ログインID}}',
        staffAddRepEmailSubject: 'SR-S', staffAddRepEmailBody: '{{追加職員氏名}}',
        bizRepEmailEnabled: true, bizStaffEmailEnabled: true, bizRepEmailSubject: 'BR-S', bizRepEmailBody: 'ID={{ログインID}} PW={{パスワード}}',
        bizStaffEmailSubject: 'BS-S', bizStaffEmailBody: 'ID={{ログインID}} PW={{パスワード}}' };
    }
    function renderMergeTags_(t, v) { return Object.keys(v).reduce(function(acc, k) { return acc.split('{{' + k + '}}').join(String(v[k])); }, String(t)); }
    // 本物は書式・入力規則も触る。ここでは「その場の書き込み」として行を足すだけ
    function appendRowsByHeaders_(ss, name, objs) {
      var s = ss.getSheetByName(name);
      objs.forEach(function(o) { s.values.push(s.values[0].map(function(h) { return o[h] === undefined ? '' : o[h]; })); });
      ss.directWrites.count += 1;
    }
  `;
  const names = [
    'approveAdminChangeRequest_', 'approveChangeRequestWithLock_', 'rejectAdminChangeRequest_', 'withChangeRequestDecisionLock_', 'applyApprovedStaffAdds_',
    // 退会の承認が使う本物（会員の保存・認証の停止・監査ログの組み立て）
    'updateMember_', 'saveMemberCore_', 'disableAuthAccountsByMemberId_', 'validateMemberPayload_', 'appendAdminAuditLog_',
    'resolveMemberStaffLimitForSave_', 'assertMemberMailingCodes_', 'getAnyPasswordLoginIdByMemberId_', 'normalizeDateInput_',
    'normalizeAndValidateKana_', 'normalizeKana_', 'isValidFullwidthKatakana_', 'isAllowedRelaxedCmNumber_', 'isValidCmNumberRelaxed_',
    'normalizeCmNumberForStorage_', 'isNoOfficeAffiliation_',
    // 情報変更の承認が使う本物（会員の許可リスト・ログインID の変更・職員の更新）
    'publicUpdateAllowlistFor_', 'updateAuthAccountLoginId_', 'syncStaffLoginIdToCmNumber_', 'updateStaff_', 'enableAuthAccountsByStaffId_',
    'planTxNowIso_', 'normalizeStaffNameFields_', 'splitName_', 'isValidCmNumberStrict_',
    // 職員の除籍・追加の承認が使う本物
    'removeStaffFromOffice_', 'disableAuthAccountsByStaffId_', 'addApprovedStaffMember_', 'ensureStaffAuthAccount_', 'getBusinessStaffLimitInfo_',
    'findPublicEnrolledStaffByIdentity_', 'normalizeCmNumberForKey_', 'buildMemberApplicationRegistrationIndex_', 'findCareManagerRegistrationConflicts_',
    'isRegisteredStaffForApplication_', 'isRegisteredMemberForApplication_', 'isInactiveMemberStatusForIdentity_', 'joinHumanNameParts_',
    'collectExistingLoginIds_', 'generateCmBasedLoginId_', 'generateAutoLoginId_', 'normalizeBusinessStaffRole_',
    // 入会の承認が使う本物（会員・職員・認証アカウントの作成・採番・重なりの検査）
    'createMemberApplicationDirectLocked_', 'generateMemberId_', 'resolveDefaultBusinessStaffLimit_', 'clearUnusedIndividualApplicationAddressDefaults_',
    'getSingleRegistrationCandidate_', 'sendMemberApplicationCredentialMails_',
    'findRowByColumnValue_', 'requireColumns_', 'toBoolean_',
    'normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
    'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'operationRefusal_',
    'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
    'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  ];
  // 直した後にだけある補助関数（changeRequest で始まるもの）も取り出す
  const extra = [...source.matchAll(/^function (changeRequest\w*_)\(/gm)].map((m) => m[1]);
  const all = [...new Set([...names, ...extra])];
  const body = env + all.map(fnOpt).join('\n')
    + `\nreturn { ${all.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const crRows = (db: any) => rowsOf(db, 'T_変更申請');
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const idx = (events: Ev[], kind: string) => events.findIndex((e) => e.kind === kind);

// ── 2. 却下: 操作ID・1 回の一括書き込み・メールは後で鍵の外（W2・W3・W5） ───────────────
const rejectPayload = (over: Record<string, unknown> = {}) => ({ requestId: 'CR-1', note: '★内容相違', __adminSession: adminSession, ...over });

test('却下: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.2）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb([crRow()]);
    const { gas, deps } = load(db);
    let out: any;
    try { out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: bad })); } catch (e) { out = { thrown: String((e as Error).message) }; }
    assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), String(bad));
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  }
});

test('★却下: 申請の行と操作記録を 1 回の一括書き込みで書き、記録に個人情報を入れない（W2・W3）', () => {
  const db = newDb([crRow()]);
  const { gas } = load(db);
  const id = opId();
  const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: id }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の setValues は 0');
  const row = crRows(db)[0];
  assert.equal(row['申請状態コード'], 'REJECTED');
  assert.equal(row['処理者メールアドレス'], ADMIN);
  assert.equal(row['処理備考'], '★内容相違');
  assert.ok(String(row['処理日時']).length > 0);
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'rejectAdminChangeRequest');
  assert.equal(rec[0]['境界'], 'admin');
  assert.equal(rec[0]['実行者'], `A:${ADMIN}`);
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { success: true, requestId: 'CR-1' });
  assert.equal(out.success, true);
  assert.equal(out.requestId, 'CR-1');
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
});

test('★却下: 却下メールは書き込みが済んで鍵を手放した後に 1 回だけ送る（W5）', () => {
  const db = newDb([crRow()]);
  const { gas, deps } = load(db);
  gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
  const mails = deps.events.filter((e) => e.kind === 'rejectionMail');
  assert.equal(mails.length, 1);
  assert.deepEqual({ to: mails[0].detail.to, note: mails[0].detail.note, requestId: mails[0].detail.requestId }, { to: REP, note: '★内容相違', requestId: 'CR-1' });
  assert.equal(mails[0].detail.status, 'REJECTED', '書く前に送った');
  assert.equal(mails[0].detail.locked, false, '鍵を持ったまま送った');
  assert.ok(idx(deps.events, 'lock') >= 0 && idx(deps.events, 'lock') < idx(deps.events, 'batch'), '鍵の中で書いていない');
});

test('★却下: 同じ操作ID の 2 回目は書かず、前の結果を返し、メールも送らない（W3）', () => {
  const db = newDb([crRow()]);
  const { gas, deps } = load(db);
  const id = opId();
  gas.rejectAdminChangeRequest_(rejectPayload({ operationId: id }));
  const again = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: id }));
  assert.equal(db.batchCalls, 1);
  assert.equal(opRows(db).length, 1);
  assert.equal(again.success, true);
  assert.equal(again.requestId, 'CR-1');
  assert.equal(again.alreadyApplied, true);
  assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 1, '却下メールが 2 通になった');
});

test('却下: 別の操作ID で処理済みの申請を却下しようとすると、今までどおり「すでに処理済み」で断る', () => {
  for (const status of ['APPROVED', 'REJECTED']) {
    const db = newDb([crRow({ 申請状態コード: status })]);
    const { gas, deps } = load(db);
    const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
    assert.deepEqual(out, { success: false, error: 'この申請はすでに処理済みです' });
    assert.equal(db.batchCalls, 0);
    assert.equal(opRows(db).length, 0);
    assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  }
});

test('却下: 申請が見つからない・申請ID が無い・鍵が取れないときは { success:false, error } で断り、何も書かない', () => {
  {
    const db = newDb([crRow()]);
    const { gas } = load(db);
    assert.deepEqual(gas.rejectAdminChangeRequest_(rejectPayload({ requestId: 'CR-X', operationId: opId() })), { success: false, error: '申請が見つかりません' });
    assert.deepEqual(gas.rejectAdminChangeRequest_(rejectPayload({ requestId: '', operationId: opId() })), { success: false, error: '申請IDが必要です' });
    assert.equal(db.batchCalls, 0);
  }
  {
    const db = newDb([crRow()]);
    const { gas, deps } = load(db, { lockOk: false });
    const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, /ほかの承認・却下を処理しています/);
    assert.equal(db.batchCalls, 0);
    assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  }
});

test('却下: 一括書き込みが拒否されたら「データは変わっていません」で止め、メールを送らず、鍵は手放す（W5）', () => {
  const db = newDb([crRow()]);
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db);
  assert.throws(() => gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() })), /データは変わっていません/);
  assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
  assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  assert.equal(deps.lock.held, false);
});

test('却下: 表の列が欠けていたら、1 セルも書かずに止める（W1・W6）', () => {
  const headers = CR_H.filter((h) => h !== '処理者メールアドレス');
  const full = crRow();
  const row = CR_H.map((h, i) => [h, full[i]] as const).filter(([h]) => h !== '処理者メールアドレス').map(([, v]) => v);
  const db = newDb([row], { crHeaders: headers });
  const { gas, deps } = load(db);
  let failed = false;
  try {
    const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
    failed = out && out.success === false;
  } catch { failed = true; }
  assert.ok(failed, '列が無いのに却下した');
  assert.equal(db.batchCalls, 0);
  assert.equal(db.directWrites.count, 0);
  assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
});

// ── 2b. 退会の承認: 会員・認証・申請・操作記録を 1 回で、作用は後で鍵の外（E1・E2・W2・W3・W5） ───────────
// 入口と同じ呼び方で承認する。直す前のコードは入口で鍵を取っていた（同じ形で比べるため、無ければそちらで呼ぶ）
function approve(gas: Record<string, (...a: any[]) => any>, payload: Record<string, unknown>) {
  if (gas.approveChangeRequestWithLock_) return gas.approveChangeRequestWithLock_(payload);
  return gas.withChangeRequestDecisionLock_(() => gas.approveAdminChangeRequest_(payload));
}
const withdrawalRequest = (method: string, over: Record<string, unknown> = {}) => crRow({
  会員種別コード: 'INDIVIDUAL', 申請種別コード: 'WITHDRAWAL', 連絡先メールアドレス: 'member@example.invalid', 申請者表示名: '★退会 花子',
  申請内容JSON: JSON.stringify({ withdrawalMethod: method }), ...over,
});
const approvePayload = (over: Record<string, unknown> = {}) => ({ requestId: 'CR-1', note: '★承認', __adminSession: adminSession, ...over });
const memberOf = (db: any, id = 'M1') => rowsOf(db, 'T_会員').find((r) => r['会員ID'] === id) as Record<string, unknown>;
const authOf = (db: any, id: string) => rowsOf(db, 'T_認証アカウント').find((r) => r['認証ID'] === id) as Record<string, unknown>;
// 一括書き込みは yyyy-MM-dd を日付のシリアル値で書く（setValues と同じ型・docs/316 P5）
const serial = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / 86400000 + 25569;
const fiscalYearEnd = () => { const t = new Date(); return `${t.getMonth() + 1 >= 4 ? t.getFullYear() + 1 : t.getFullYear()}-03-31`; };
const snapshot = (db: any) => JSON.stringify(['T_会員', 'T_認証アカウント', 'T_変更申請', 'T_操作記録'].map((n) => db.sheets[n].values));

test('★退会の承認（即時）: 会員の退会・認証の停止・申請の APPROVED・操作記録を 1 回の一括書き込みで書く（E1・W2・W3）', () => {
  const db = newDb([withdrawalRequest('IMMEDIATE')]);
  const { gas } = load(db);
  const id = opId();
  const out = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の setValues は 0');
  const m = memberOf(db);
  assert.equal(m['会員状態コード'], 'WITHDRAWN');
  assert.equal(m['退会日'], serial('2026-12-19'));
  assert.equal(m['退会処理日'], serial('2026-12-19'));
  assert.equal(m['削除フラグ'], true, '即時退会は saveMemberCore_ と同じく削除フラグを立てる');
  assert.notEqual(m['更新日時'], '2020-04-01T00:00:00.000Z');
  assert.equal(m['入会日'], '2020-04-01', '変わらない列は書かない');
  assert.equal(authOf(db, 'A1')['アカウント有効フラグ'], false);
  assert.equal(authOf(db, 'A2')['アカウント有効フラグ'], false);
  assert.notEqual(authOf(db, 'A1')['更新日時'], '2020-04-01T00:00:00.000Z');
  assert.equal(authOf(db, 'A3')['アカウント有効フラグ'], true, '別の会員のログインを止めた');
  const cr = crRows(db)[0];
  assert.equal(cr['申請状態コード'], 'APPROVED');
  assert.equal(cr['処理者メールアドレス'], ADMIN);
  assert.equal(cr['処理備考'], '★承認');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'approveAdminChangeRequest');
  assert.equal(rec[0]['実行者'], `A:${ADMIN}`);
  const recorded = JSON.parse(String(rec[0]['結果JSON']));
  assert.deepEqual(recorded, { success: true, requestId: 'CR-1', result: { withdrawalMethod: 'IMMEDIATE', withdrawnDate: '2026-12-19' }, warnings: [], memberMailHeld: false });
  assert.ok(!String(rec[0]['結果JSON']).includes('example.invalid') && !String(rec[0]['結果JSON']).includes('★'), '操作記録に個人情報が入った');
  assert.equal(out.success, true);
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.deepEqual(out.result, { withdrawalMethod: 'IMMEDIATE', withdrawnDate: '2026-12-19' });
});

test('★退会の承認（年度末）: 退会予定にして退会日を年度末にし、ログインは止めない（1 回の一括書き込み）', () => {
  const db = newDb([withdrawalRequest('FISCAL_YEAR_END')]);
  const { gas } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  const m = memberOf(db);
  assert.equal(m['会員状態コード'], 'WITHDRAWAL_SCHEDULED');
  assert.equal(m['退会日'], serial(fiscalYearEnd()));
  assert.equal(m['削除フラグ'], false);
  assert.equal(authOf(db, 'A1')['アカウント有効フラグ'], true, '年度末退会でログインを止めた');
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  assert.equal(opRows(db).length, 1);
  assert.deepEqual(out.result, { withdrawalMethod: 'FISCAL_YEAR_END', withdrawnDate: fiscalYearEnd() });
});

test('★退会の承認: 一括書き込みが拒否されたら何も変わらず、申請は審査待ちのまま。作用は出さず、鍵は手放す（W2・W5）', () => {
  for (const method of ['IMMEDIATE', 'FISCAL_YEAR_END']) {
    const db = newDb([withdrawalRequest(method)]);
    (db as any).batchMode = 'reject';
    const { gas, deps } = load(db);
    const before = snapshot(db);
    assert.throws(() => approve(gas, approvePayload({ operationId: opId() })), /データは変わっていません/);
    assert.equal(snapshot(db), before, `${method}: 何かが書かれた`);
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    for (const kind of ['mail', 'approvalMail', 'chat', 'audit']) {
      assert.equal(deps.events.filter((e) => e.kind === kind).length, 0, `${method}: 書けていないのに ${kind} を出した`);
    }
    assert.equal(deps.lock.held, false);
  }
});

test('★退会の承認: 同じ操作ID の 2 回目は書かず前の結果を返し、メール・Chat・監査ログを二度出さない（W3）', () => {
  const db = newDb([withdrawalRequest('IMMEDIATE')]);
  const { gas, deps } = load(db);
  const id = opId();
  const first = approve(gas, approvePayload({ operationId: id }));
  const again = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1);
  assert.equal(opRows(db).length, 1);
  assert.equal(again.success, true);
  assert.equal(again.alreadyApplied, true);
  assert.deepEqual(again.result, first.result);
  assert.equal(deps.events.filter((e) => e.kind === 'mail' && e.detail.kind === 'WITHDRAWAL_CONFIRM').length, 1, '退会の確認メールが 2 通になった');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 1, '承認メールが 2 通になった');
  assert.equal(deps.events.filter((e) => e.kind === 'chat').length, 1, 'Chat が 2 回出た');
  assert.equal(deps.events.filter((e) => e.kind === 'audit').length, 1, '監査ログが 2 回書かれた');
});

test('★退会の承認: 処理済みの申請を別の操作ID で承認しようとすると「すでに処理済み」で断り、何も書かない', () => {
  for (const status of ['APPROVED', 'REJECTED']) {
    const db = newDb([withdrawalRequest('IMMEDIATE', { 申請状態コード: status })]);
    const { gas, deps } = load(db);
    const before = snapshot(db);
    const out = approve(gas, approvePayload({ operationId: opId() }));
    assert.deepEqual(out, { success: false, error: `この申請はすでに処理済みです（${status}）` });
    assert.equal(db.batchCalls, 0);
    assert.equal(snapshot(db), before);
    assert.equal(deps.events.filter((e) => e.kind === 'mail' || e.kind === 'approvalMail' || e.kind === 'chat').length, 0);
  }
});

test('★退会の承認: 確認メール・承認メール・Chat・監査ログ・キャッシュの消去は、書けた後に鍵の外で出す（W5・E2）', () => {
  const db = newDb([withdrawalRequest('IMMEDIATE')]);
  const { gas, deps } = load(db);
  approve(gas, approvePayload({ operationId: opId() }));
  const ev = deps.events;
  const batchAt = idx(ev, 'batch');
  const unlockAt = idx(ev, 'unlock');
  assert.ok(batchAt >= 0 && idx(ev, 'lock') < batchAt && batchAt < unlockAt, '鍵の中で書いていない');
  const wd = ev.filter((e) => e.kind === 'mail' && e.detail.kind === 'WITHDRAWAL_CONFIRM');
  assert.equal(wd.length, 1);
  assert.equal(wd[0].detail.to, 'member@example.invalid');
  assert.match(wd[0].detail.body, /"退会予定日":"2026-12-19"/);
  assert.match(wd[0].detail.body, /"退会方式":"即時退会"/);
  for (const kind of ['mail', 'approvalMail', 'chat', 'audit', 'clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_']) {
    const list = ev.filter((e) => e.kind === kind);
    assert.ok(list.length >= 1, `${kind} を出していない`);
    for (const e of list) {
      assert.ok(ev.indexOf(e) > unlockAt, `${kind} を書き込みの前か鍵の中で出した`);
      if (e.detail && 'status' in e.detail) assert.equal(e.detail.status, 'APPROVED', `${kind} を APPROVED の前に出した`);
      if (e.detail && 'locked' in e.detail) assert.equal(e.detail.locked, false, `${kind} を鍵の中で出した`);
    }
  }
  const audit = ev.find((e) => e.kind === 'audit')!.detail.entries.map((x: any) => [x.operation, x.tableName, x.recordId, x.fieldName, x.oldValue, x.newValue, x.operatorEmail]);
  assert.deepEqual(audit, [
    ['ADMIN_EDIT', 'T_会員', 'M1', '会員状態コード', 'ACTIVE', 'WITHDRAWN', ADMIN],
    ['ADMIN_EDIT', 'T_会員', 'M1', '退会日', '', '2026-12-19', ADMIN],
    ['ADMIN_EDIT', 'T_会員', 'M1', '退会処理日', '', '2026-12-19', ADMIN],
  ], '監査ログの中身が updateMember_ で保存したときと違う');
  assert.deepEqual(ev.filter((e) => e.kind === 'chat').map((e) => e.detail.type), ['FINAL']);
});

test('★退会の承認: 監査ログを書けなくても承認は取り消さず、Chat の要確認で知らせる（E2）', () => {
  const db = newDb([withdrawalRequest('IMMEDIATE')]);
  const { gas, deps } = load(db, { failAudit: true });
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(out.auditLogFailed, true);
  assert.equal(memberOf(db)['会員状態コード'], 'WITHDRAWN');
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  const anomalies = deps.events.filter((e) => e.kind === 'chat' && e.detail.type === 'ANOMALY');
  assert.equal(anomalies.length, 1, '監査ログを書けなかったことを知らせていない');
  assert.match(String(anomalies[0].detail.anomaly), /監査ログ/);
  assert.equal(anomalies[0].detail.locked, false);
});

test('退会の承認: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.6）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb([withdrawalRequest('IMMEDIATE')]);
    const { gas, deps } = load(db);
    const before = snapshot(db);
    let out: any;
    try { out = approve(gas, approvePayload({ operationId: bad })); } catch (e) { out = { thrown: String((e as Error).message) }; }
    assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), String(bad));
    assert.equal(snapshot(db), before, `${String(bad)}: 何かが書かれた`);
    assert.equal(db.batchCalls, 0);
    assert.equal(deps.events.filter((e) => e.kind === 'mail' || e.kind === 'approvalMail').length, 0);
    assert.equal(deps.lock.held, false);
  }
});

test('退会の承認: 会員の検証に通らない・会員が見つからないときは 1 セルも書かずに止める（W1）', () => {
  {
    // 年度末退会は会員を退会予定にするだけなので、必須項目の検証が効く（updateMember_ と同じ）
    const db = newDb([withdrawalRequest('FISCAL_YEAR_END')], { members: [memberRow({ 姓: '' })] });
    const { gas } = load(db);
    const before = snapshot(db);
    assert.throws(() => approve(gas, approvePayload({ operationId: opId() })), /姓は必須です/);
    assert.equal(snapshot(db), before);
    assert.equal(db.batchCalls, 0);
  }
  {
    const db = newDb([withdrawalRequest('IMMEDIATE', { 会員ID: 'M9' })]);
    const { gas } = load(db);
    const before = snapshot(db);
    assert.throws(() => approve(gas, approvePayload({ operationId: opId() })), /対象会員が見つかりません/);
    assert.equal(snapshot(db), before);
    assert.equal(db.batchCalls, 0);
  }
});

// ── 2c. 職員の除籍・追加の承認: 職員・認証・申請・操作記録を 1 回で、作用は後で鍵の外（2026-12-20・段 4 の 3 回目・E1・W2・W3・W5） ──
const STAFF_REP = 'rep-staff@example.invalid';
const realStaffRow = (over: Record<string, unknown>): unknown[] => {
  const base: Record<string, unknown> = {
    会員ID: 'B1', 職員権限コード: 'STAFF', 職員状態コード: 'ENROLLED', 入会日: '2020-04-01', 退会日: '', メール配信希望コード: 'YES',
    削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z',
  };
  const merged: Record<string, unknown> = { ...base, ...over };
  if (merged['氏名'] === undefined) merged['氏名'] = `${merged['姓']} ${merged['名']}`;
  return STAFF_REAL_H.map((h) => (merged[h] === undefined ? '' : merged[h]));
};
// 事業所 B1: 代表者 R1・職員 S1。ログインID 33333333 は別の会員（M2）が使っている
function staffDb(crRowsIn: unknown[][], opts: { staffLimit?: number | '' } = {}) {
  const db = fakeDb({
    T_変更申請: [CR_H, ...crRowsIn],
    T_事業所職員: [STAFF_REAL_H,
      realStaffRow({ 職員ID: 'R1', 姓: '★代表', 名: '者', メールアドレス: STAFF_REP, 介護支援専門員番号: '11111111', 職員権限コード: 'REPRESENTATIVE' }),
      realStaffRow({ 職員ID: 'S1', 姓: '★職員', 名: '太郎', メールアドレス: OLD_STAFF, 介護支援専門員番号: '22222222' }),
    ],
    T_操作記録: [OP_H],
    T_会員: [MEMBER_H,
      memberRow(),
      memberRow({ 会員ID: 'B1', 会員種別コード: 'BUSINESS', 姓: '', 名: '', セイ: '', メイ: '', 介護支援専門員番号: '', 職員数上限: opts.staffLimit === undefined ? 5 : opts.staffLimit }),
    ],
    T_認証アカウント: [AUTH_H,
      authRow('A-R1', 'B1', true, { 職員ID: 'R1', ログインID: '11111111' }),
      authRow('A-S1', 'B1', true, { 職員ID: 'S1', ログインID: '22222222' }),
      authRow('A-M2', 'M2', true, { ログインID: '33333333' }),
    ],
  });
  // 本物の appendRow（直す前のコードが認証アカウントを足すのに使う）。その場の書き込みとして数える
  Object.values(db.sheets).forEach((sh: any) => { sh.appendRow = (row: unknown[]) => { db.directWrites.count += 1; sh.values.push(row.slice()); }; });
  return db;
}
const newStaff = (lastName: string, firstName: string, cm: string, email: string) => ({
  lastName, firstName, lastKana: 'ツイカ', firstKana: 'イチロウ', email, careManagerNumber: cm,
});
const staffAddRequest = (staffAdd: unknown[], over: Record<string, unknown> = {}) => crRow({
  会員ID: 'B1', 会員種別コード: 'BUSINESS', 申請種別コード: 'STAFF_ADD', 申請内容JSON: JSON.stringify({ staffAdd }), ...over,
});
const staffRemoveRequest = (staffRemove: unknown[], over: Record<string, unknown> = {}) => crRow({
  会員ID: 'B1', 会員種別コード: 'BUSINESS', 申請種別コード: 'STAFF_REMOVE', 申請内容JSON: JSON.stringify({ staffRemove }), ...over,
});
const TWO_NEW = [
  newStaff('★追加', '一郎', '33333333', 'add1@example.invalid'),
  newStaff('★追加', '二郎', '44444444', 'add2@example.invalid'),
];
const REMOVE_S1 = [{ lastName: '★職員', firstName: '太郎', careManagerNumber: '22222222' }];
const staffSnapshot = (db: any) => JSON.stringify(['T_事業所職員', 'T_認証アカウント', 'T_変更申請', 'T_操作記録', 'T_会員'].map((n) => db.sheets[n].values));
const staffOf = (db: any, id: string) => rowsOf(db, 'T_事業所職員').find((r) => r['職員ID'] === id) as Record<string, unknown>;
const SIDE_EFFECTS = ['mail', 'approvalMail', 'chat', 'clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_'];

test('★職員の追加の承認: 職員の行・認証アカウント・申請の APPROVED・操作記録を 1 回の一括書き込みで書く（E1・W2・W3）', () => {
  const db = staffDb([staffAddRequest(TWO_NEW)]);
  const { gas } = load(db);
  const id = opId();
  const out = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の書き込みは 0');
  const added = rowsOf(db, 'T_事業所職員').slice(2);
  assert.equal(added.length, 2);
  assert.deepEqual(added.map((r) => [r['会員ID'], r['姓'], r['名'], r['介護支援専門員番号'], r['職員状態コード'], r['職員権限コード'], r['メールアドレス'], r['入会日']]), [
    ['B1', '★追加', '一郎', '33333333', 'ENROLLED', 'STAFF', 'add1@example.invalid', serial('2026-12-19')],
    ['B1', '★追加', '二郎', '44444444', 'ENROLLED', 'STAFF', 'add2@example.invalid', serial('2026-12-19')],
  ]);
  const staffIds = added.map((r) => String(r['職員ID']));
  assert.equal(new Set(staffIds).size, 2, '同じ申請で追加した職員の職員ID が重なった');
  const auths = rowsOf(db, 'T_認証アカウント').slice(3);
  assert.deepEqual(auths.map((r) => [r['職員ID'], r['会員ID'], r['ログインID'], r['アカウント有効フラグ'], r['システムロールコード'], r['パスワードハッシュ']]), [
    [staffIds[0], 'B1', '133333333', true, 'MEMBER', 'hash'],
    [staffIds[1], 'B1', '44444444', true, 'MEMBER', 'hash'],
  ], 'ログインID は番号から採番し、使われていれば先頭に数字を付ける（今どおり）');
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  assert.equal(crRows(db)[0]['処理者メールアドレス'], ADMIN);
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'approveAdminChangeRequest');
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { success: true, requestId: 'CR-1', result: { staffAdded: 2, staffAddSkipped: 0 }, warnings: [], memberMailHeld: false });
  const recText = String(rec[0]['結果JSON']);
  for (const pii of ['example.invalid', '★', '33333333', '44444444']) assert.ok(!recText.includes(pii), `操作記録に個人情報（${pii}）が入った`);
  assert.equal(out.success, true);
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.deepEqual(out.warnings, []);
  assert.equal(out.memberMailHeld, false);
});

test('★職員の追加の承認: 案内メール・承認メール・Chat・キャッシュの消去は書けた後に鍵の外で出す（W5）', () => {
  const db = staffDb([staffAddRequest(TWO_NEW)]);
  const { gas, deps } = load(db);
  approve(gas, approvePayload({ operationId: opId() }));
  const ev = deps.events;
  const batchAt = idx(ev, 'batch');
  const unlockAt = idx(ev, 'unlock');
  assert.ok(batchAt >= 0 && idx(ev, 'lock') < batchAt && batchAt < unlockAt, '鍵の中で書いていない');
  const mails = ev.filter((e) => e.kind === 'mail').map((e) => [e.detail.kind, e.detail.to, e.detail.body]);
  assert.deepEqual(mails, [
    ['STAFF_ADD_STAFF_EMAIL', 'add1@example.invalid', 'ID=133333333'],
    ['STAFF_ADD_STAFF_EMAIL', 'add2@example.invalid', 'ID=44444444'],
    ['STAFF_ADD_REP_EMAIL', STAFF_REP, '★追加 一郎、★追加 二郎'],
  ], '案内は実際に採番したログインID で、追加できた職員と代表者へ（今どおり）');
  for (const kind of SIDE_EFFECTS) {
    const list = ev.filter((e) => e.kind === kind);
    assert.ok(list.length >= 1, `${kind} を出していない`);
    for (const e of list) {
      assert.ok(ev.indexOf(e) > unlockAt, `${kind} を書き込みの前か鍵の中で出した`);
      if (e.detail && 'status' in e.detail) assert.equal(e.detail.status, 'APPROVED', `${kind} を APPROVED の前に出した`);
      if (e.detail && 'locked' in e.detail) assert.equal(e.detail.locked, false, `${kind} を鍵の中で出した`);
    }
  }
  assert.deepEqual(ev.filter((e) => e.kind === 'chat').map((e) => e.detail.type), ['FINAL']);
});

test('★職員の除籍・追加の承認: 一括書き込みが拒否されたら何も変わらず、申請は審査待ちのまま。作用は出さず、鍵は手放す（W2・W5）', () => {
  for (const req of [staffAddRequest(TWO_NEW), staffRemoveRequest(REMOVE_S1)]) {
    const db = staffDb([req]);
    (db as any).batchMode = 'reject';
    const { gas, deps } = load(db);
    const before = staffSnapshot(db);
    let failed = false;
    try {
      const out = approve(gas, approvePayload({ operationId: opId() }));
      failed = !out || out.success !== true;
    } catch (e) {
      failed = /データは変わっていません/.test(String((e as Error).message));
    }
    assert.ok(failed, '一括書き込みが拒否されたのに承認できたことになった');
    assert.equal(staffSnapshot(db), before, '何かが書かれた');
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    for (const kind of ['mail', 'approvalMail', 'chat']) {
      assert.equal(deps.events.filter((e) => e.kind === kind).length, 0, `書けていないのに ${kind} を出した`);
    }
    assert.equal(deps.lock.held, false);
  }
});

test('★職員の追加の承認: 同じ操作ID の 2 回目は書かず前の結果を返し、案内メール・承認メール・Chat を二度出さない（W3）', () => {
  const db = staffDb([staffAddRequest(TWO_NEW)]);
  const { gas, deps } = load(db);
  const id = opId();
  const first = approve(gas, approvePayload({ operationId: id }));
  const again = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1);
  assert.equal(rowsOf(db, 'T_事業所職員').length, 4, '職員が二重に追加された');
  assert.equal(opRows(db).length, 1);
  assert.equal(again.success, true);
  assert.equal(again.alreadyApplied, true);
  assert.deepEqual(again.result, first.result);
  assert.equal(deps.events.filter((e) => e.kind === 'mail').length, 3, '案内メールが二重に送られた');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 1);
  assert.equal(deps.events.filter((e) => e.kind === 'chat').length, 1);
});

test('★職員の除籍・追加の承認: 処理済みの申請を別の操作ID で承認しようとすると「すでに処理済み」で断り、何も書かない', () => {
  for (const status of ['APPROVED', 'REJECTED']) {
    for (const req of [staffAddRequest(TWO_NEW, { 申請状態コード: status }), staffRemoveRequest(REMOVE_S1, { 申請状態コード: status })]) {
      const db = staffDb([req]);
      const { gas, deps } = load(db);
      const before = staffSnapshot(db);
      const out = approve(gas, approvePayload({ operationId: opId() }));
      assert.deepEqual(out, { success: false, error: `この申請はすでに処理済みです（${status}）` });
      assert.equal(db.batchCalls, 0);
      assert.equal(staffSnapshot(db), before);
      assert.equal(deps.events.filter((e) => SIDE_EFFECTS.includes(e.kind)).length, 0);
    }
  }
});

test('★職員の追加の承認: 職員数の上限を超える・番号が既存の会員や職員と重なる申請は、今どおり何も書かずに断る', () => {
  {
    // 在籍 2 名＋追加 2 名 > 上限 3
    const db = staffDb([staffAddRequest(TWO_NEW)], { staffLimit: 3 });
    const { gas, deps } = load(db);
    const before = staffSnapshot(db);
    const out = approve(gas, approvePayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, /職員数の上限を超えるため承認できません（在籍 2 名＋追加 2 名、上限 3 名）/);
    assert.equal(db.batchCalls, 0);
    assert.equal(staffSnapshot(db), before);
    assert.equal(deps.events.filter((e) => SIDE_EFFECTS.includes(e.kind)).length, 0);
  }
  {
    // 個別の上限が空なら全体既定（1）を使う
    const db = staffDb([staffAddRequest(TWO_NEW)], { staffLimit: '' });
    const { gas } = load(db, { settings: { DEFAULT_BUSINESS_STAFF_LIMIT: '1' } });
    const out = approve(gas, approvePayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, /上限 1 名/);
    assert.equal(db.batchCalls, 0);
  }
  for (const cm of ['22222222', '12345678']) {
    // 既存の職員 S1・既存の個人会員 M1 と同じ番号
    const db = staffDb([staffAddRequest([newStaff('★追加', '三郎', cm, 'add3@example.invalid')])]);
    const { gas, deps } = load(db);
    const before = staffSnapshot(db);
    const out = approve(gas, approvePayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, new RegExp(`介護支援専門員番号 ${cm} は、.*として登録済みです`));
    assert.equal(db.batchCalls, 0);
    assert.equal(staffSnapshot(db), before);
    assert.equal(deps.events.filter((e) => SIDE_EFFECTS.includes(e.kind)).length, 0);
  }
});

test('★職員の追加の承認: 同じ申請で番号が重なる 2 人目は追加せず、知らせる。ログインID・職員ID は重ならない（1 回の一括書き込み）', () => {
  const db = staffDb([staffAddRequest([
    newStaff('★追加', '一郎', '44444444', 'add1@example.invalid'),
    newStaff('★追加', '一郎', '44444444', 'add1@example.invalid'),
    newStaff('★追加', '四郎', '55555555', 'add4@example.invalid'),
  ])]);
  const { gas, deps } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  const added = rowsOf(db, 'T_事業所職員').slice(2);
  assert.deepEqual(added.map((r) => r['介護支援専門員番号']), ['44444444', '55555555'], '番号が重なる職員を 2 人とも追加した');
  const loginIds = rowsOf(db, 'T_認証アカウント').map((r) => String(r['ログインID']));
  assert.equal(new Set(loginIds).size, loginIds.length, 'ログインID が重なった');
  assert.equal(new Set(added.map((r) => r['職員ID'])).size, 2);
  assert.equal(out.result.staffAdded, 2);
  assert.equal(out.result.staffAddSkipped, 1);
  assert.equal(out.memberMailHeld, true, '反映できなかった内容があるのに承認メールを送る扱いになった');
  assert.ok(out.warnings.some((w: string) => w.includes('★追加 一郎') && w.includes('44444444')), '詳しい理由を管理者の画面へ返していない');
  const rec = JSON.parse(String(opRows(db)[0]['結果JSON']));
  assert.equal(rec.memberMailHeld, true);
  assert.equal(rec.warnings.length, 1);
  assert.ok(!JSON.stringify(rec).includes('★') && !JSON.stringify(rec).includes('44444444'), '操作記録に個人情報が入った');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 0, '反映できなかったのに申請者へ承認メールを送った');
  assert.deepEqual(deps.events.filter((e) => e.kind === 'mail' && e.detail.kind === 'STAFF_ADD_STAFF_EMAIL').map((e) => e.detail.to), ['add1@example.invalid', 'add4@example.invalid']);
  const anomaly = deps.events.filter((e) => e.kind === 'chat' && e.detail.type === 'ANOMALY');
  assert.equal(anomaly.length, 1);
  assert.equal(anomaly[0].detail.locked, false);
});

test('★職員の追加: 書き込み計画を渡すと、同じ計画の中で採番したログインID と重ねず、その場では書かない', () => {
  const db = staffDb([]);
  const { gas } = load(db);
  assert.equal(typeof gas.createSheetWriteTx_, 'function');
  const tx = gas.createSheetWriteTx_(db);
  const a = gas.ensureStaffAuthAccount_(db, 'B1', 'SX1', '44444444', tx);
  const b = gas.ensureStaffAuthAccount_(db, 'B1', 'SX2', '44444444', tx);
  assert.equal(a, '44444444');
  assert.equal(b, '144444444', '同じ計画で先に採番したログインID と重なった');
  assert.equal(db.directWrites.count, 0, '計画を渡したのにその場で書いた');
  assert.equal(tx.appends.length, 2);
  assert.equal(rowsOf(db, 'T_認証アカウント').length, 3);
});

test('★職員の除籍の承認: 職員の LEFT・認証の停止・申請の APPROVED・操作記録を 1 回の一括書き込みで書き、作用は鍵の外（E1・W2・W3・W5）', () => {
  const db = staffDb([staffRemoveRequest(REMOVE_S1)]);
  const { gas, deps } = load(db);
  const id = opId();
  const out = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の書き込みは 0');
  const s1 = staffOf(db, 'S1');
  assert.equal(s1['職員状態コード'], 'LEFT');
  assert.equal(s1['退会日'], serial('2026-12-19'));
  assert.equal(s1['職員権限コード'], 'STAFF');
  assert.equal(s1['削除フラグ'], false, '除籍で削除フラグを立てた（BR-12）');
  assert.notEqual(s1['更新日時'], '2020-04-01T00:00:00.000Z');
  assert.equal(staffOf(db, 'R1')['職員状態コード'], 'ENROLLED');
  assert.equal(authOf(db, 'A-S1')['アカウント有効フラグ'], false);
  assert.notEqual(authOf(db, 'A-S1')['更新日時'], '2020-04-01T00:00:00.000Z');
  assert.equal(authOf(db, 'A-R1')['アカウント有効フラグ'], true, '代表者のログインを止めた');
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { success: true, requestId: 'CR-1', result: { staffRemoved: 1, staffRemoveSkipped: 0 }, warnings: [], memberMailHeld: false });
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  const ev = deps.events;
  const unlockAt = idx(ev, 'unlock');
  for (const kind of ['approvalMail', 'chat', 'clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_']) {
    const list = ev.filter((e) => e.kind === kind);
    assert.ok(list.length >= 1, `${kind} を出していない`);
    for (const e of list) assert.ok(ev.indexOf(e) > unlockAt, `${kind} を書き込みの前か鍵の中で出した`);
  }
  // 同じ操作ID の 2 回目
  const again = approve(gas, approvePayload({ operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(ev.filter((e) => e.kind === 'approvalMail').length, 1, '承認メールが 2 通になった');
});

test('職員の除籍の承認: 特定できない職員は書かずに知らせ、承認メールを止める（今どおり・1 回の一括書き込み）', () => {
  const db = staffDb([staffRemoveRequest([...REMOVE_S1, { lastName: '★不明', firstName: '者', careManagerNumber: '99999999' }])]);
  const { gas, deps } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
  assert.deepEqual(out.result, { staffRemoved: 1, staffRemoveSkipped: 1 });
  assert.equal(out.memberMailHeld, true);
  assert.ok(out.warnings.some((w: string) => w.includes('除籍する職員を特定できなかった')));
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 0);
  assert.equal(deps.events.filter((e) => e.kind === 'chat' && e.detail.type === 'ANOMALY').length, 1);
});

test('★職員の除籍の承認: 代表者が含まれるときは 1 セルも書かずに止める', () => {
  {
    const db = staffDb([staffRemoveRequest([{ lastName: '★代表', firstName: '者', careManagerNumber: '11111111' }])]);
    const { gas } = load(db);
    const before = staffSnapshot(db);
    const out = approve(gas, approvePayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, /除籍の対象に代表者（★代表 者）が含まれています/);
    assert.equal(staffSnapshot(db), before);
    assert.equal(db.batchCalls, 0);
  }
});

test('★職員の除籍の承認: 同じ職員が 2 回書かれた申請は、1 回だけ除籍して 2 回目を「特定できなかった」と知らせる（今どおり・1 回の一括書き込み）', () => {
  // 直す前は 1 人ずつ書いて読み直していたので、2 回目は在籍の職員として見つからなかった
  const db = staffDb([staffRemoveRequest([...REMOVE_S1, ...REMOVE_S1])]);
  const { gas } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
  assert.deepEqual(out.result, { staffRemoved: 1, staffRemoveSkipped: 1 });
  assert.equal(out.memberMailHeld, true);
});

test('職員の除籍・追加の承認: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.6）', () => {
  for (const bad of [undefined, '', 'short']) {
    for (const req of [staffAddRequest(TWO_NEW), staffRemoveRequest(REMOVE_S1)]) {
      const db = staffDb([req]);
      const { gas, deps } = load(db);
      const before = staffSnapshot(db);
      let out: any;
      try { out = approve(gas, approvePayload({ operationId: bad })); } catch (e) { out = { thrown: String((e as Error).message) }; }
      assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), String(bad));
      assert.equal(staffSnapshot(db), before, `${String(bad)}: 何かが書かれた`);
      assert.equal(deps.events.filter((e) => SIDE_EFFECTS.includes(e.kind)).length, 0);
      assert.equal(deps.lock.held, false);
    }
  }
});

test('管理画面の除籍（計画を渡さない呼び方）は今どおりその場で書き、キャッシュを消す', () => {
  const db = staffDb([]);
  const { gas, deps } = load(db);
  const out = gas.removeStaffFromOffice_({ memberId: 'B1', staffId: 'S1' });
  assert.equal(out.removed, true);
  assert.equal(db.batchCalls, 0);
  assert.ok(db.directWrites.count >= 2, '職員と認証をその場で書いていない');
  assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
  assert.equal(authOf(db, 'A-S1')['アカウント有効フラグ'], false);
  for (const kind of ['clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_']) {
    assert.equal(deps.events.filter((e) => e.kind === kind).length, 1, `${kind} を消していない`);
  }
});

// ── 2d. 入会の承認: 会員・職員・認証・申請・操作記録を 1 回で、認証情報メールは後で鍵の外（2026-12-20・段 4 の 4 回目・E1・W2・W3・W5） ──
// 事業所 B1（代表者 R1・番号 11111111／職員 S1・22222222）・個人会員 M1（12345678）。ログインID 33333333 は M2 が使っている
const indApp = (over: Record<string, unknown> = {}) => ({
  memberType: 'INDIVIDUAL', lastName: '★入会', firstName: '花子', lastKana: 'ニュウカイ', firstKana: 'ハナコ', email: 'new-ind@example.invalid',
  careManagerNumber: '33333333', mailingPreference: 'EMAIL', preferredMailDestination: 'OFFICE', officeName: '★勤務先', ...over,
});
const appStaff = (role: string, lastName: string, cm: string, email: string) => ({
  role, lastName, firstName: '一郎', lastKana: 'シンキ', firstKana: 'イチロウ', email, careManagerNumber: cm,
});
const bizApp = (over: Record<string, unknown> = {}) => ({
  memberType: 'BUSINESS', officeName: '★新事業所', officeNumber: 'A123456789', phone: '072-111-1111',
  staff: [appStaff('REPRESENTATIVE', '★新代表', '44444444', 'new-rep@example.invalid'), appStaff('STAFF', '★新職員', '55555555', 'new-staff@example.invalid')],
  ...over,
});
const appRequest = (payload: Record<string, any>, over: Record<string, unknown> = {}) => crRow({
  会員ID: '', 会員種別コード: payload.memberType, 申請種別コード: 'MEMBER_APPLICATION', 申請状態コード: 'PENDING',
  連絡先メールアドレス: payload.email || 'new-rep@example.invalid', 申請者表示名: '★申込者', 申請内容JSON: JSON.stringify({ applicationPayload: payload }), ...over,
});
const newMembers = (db: any) => rowsOf(db, 'T_会員').slice(2);
const SECRET_OR_PII = ['PlainPw', 'SaltVal', 'HashOf', 'example.invalid', '★', '33333333', '44444444', '55555555', 'A123456789'];
const APP_EFFECTS = ['mail', 'approvalMail', 'chat', 'clearAllDataCache_', 'clearAdminDashboardCache_'];

test('★入会の承認（個人）: 会員の行・認証アカウント・申請の APPROVED・操作記録を 1 回の一括書き込みで書き、記録と応答に秘密と個人情報を入れない（E1・W2・W3）', () => {
  const db = staffDb([appRequest(indApp())]);
  const { gas, deps } = load(db, { secrets: true });
  const id = opId();
  const out = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の書き込みは 0');
  const members = newMembers(db);
  assert.equal(members.length, 1);
  const m = members[0];
  const memberId = String(m['会員ID']);
  assert.match(memberId, /^[1-9]\d{7}$/);
  assert.deepEqual([m['会員種別コード'], m['会員状態コード'], m['姓'], m['名'], m['セイ'], m['介護支援専門員番号'], m['代表メールアドレス'], m['入会日'], m['削除フラグ']],
    ['INDIVIDUAL', 'ACTIVE', '★入会', '花子', 'ニュウカイ', '33333333', 'new-ind@example.invalid', serial('2026-12-19'), false]);
  const auths = rowsOf(db, 'T_認証アカウント').slice(3);
  assert.equal(auths.length, 1);
  assert.deepEqual([String(auths[0]['会員ID']), auths[0]['職員ID'], auths[0]['ログインID'], auths[0]['アカウント有効フラグ'], auths[0]['システムロールコード']],
    [memberId, '', '133333333', true, 'MEMBER'], 'ログインID は番号から採番し、使われていれば先頭に数字を付ける（今どおり）');
  assert.match(String(auths[0]['パスワードハッシュ']), /^HashOf\(PlainPw-\d+\)$/, 'ハッシュを書いていない');
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  assert.equal(crRows(db)[0]['処理者メールアドレス'], ADMIN);
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'approveAdminChangeRequest');
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])),
    { success: true, requestId: 'CR-1', result: { created: true, memberId, staffCount: 0 }, warnings: [], memberMailHeld: false });
  const recText = String(rec[0]['結果JSON']);
  const outText = JSON.stringify(out);
  for (const s of SECRET_OR_PII) {
    assert.ok(!recText.includes(s), `操作記録に秘密か個人情報（${s}）が入った`);
    assert.ok(!outText.includes(s), `応答に秘密か個人情報（${s}）が入った`);
  }
  assert.equal(out.success, true);
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.result.memberId, memberId);
  // 認証情報メールは本人に届き、書いたハッシュと同じパスワードを載せる
  const cred = deps.events.filter((e) => e.kind === 'mail' && e.detail.kind === 'CREDENTIAL_EMAIL');
  assert.equal(cred.length, 1);
  assert.equal(cred[0].detail.to, 'new-ind@example.invalid');
  const pw = String(cred[0].detail.body).match(/PW=(\S+)/)![1];
  assert.equal(auths[0]['パスワードハッシュ'], `HashOf(${pw})`, 'メールのパスワードと書いたハッシュが食い違う');
  assert.match(String(cred[0].detail.body), /ID=133333333/);
  assert.equal(out.result.emailsSent, 1);
});

test('★入会の承認（事業所）: 会員・職員 2 人・認証アカウント 2 行・申請・操作記録を 1 回で書き、職員ID・ログインID を同じ計画の中で重ねない', () => {
  const db = staffDb([appRequest(bizApp())]);
  // 職員ID は getUuid の先頭 8 文字。同じ値が続いても同じ計画の中で重ねない
  const { gas, deps } = load(db, { secrets: true, uuids: ['AAAAAAAA-0', 'AAAAAAAA-1', 'AAAAAAAA-2', 'AAAAAAAA-3', 'AAAAAAAA-4'] });
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  const members = newMembers(db);
  assert.equal(members.length, 1);
  const memberId = String(members[0]['会員ID']);
  assert.deepEqual([members[0]['会員種別コード'], members[0]['勤務先名'], members[0]['事業所番号'], members[0]['姓'], members[0]['代表メールアドレス'], members[0]['職員数上限']],
    ['BUSINESS', '★新事業所', 'A123456789', '', '', 10]);
  const staff = rowsOf(db, 'T_事業所職員').slice(2);
  assert.deepEqual(staff.map((r) => [String(r['会員ID']), r['姓'], r['介護支援専門員番号'], r['職員権限コード'], r['職員状態コード'], r['セイ']]), [
    [memberId, '★新代表', '44444444', 'REPRESENTATIVE', 'ENROLLED', 'シンキ'],
    [memberId, '★新職員', '55555555', 'STAFF', 'ENROLLED', 'シンキ'],
  ]);
  const staffIds = staff.map((r) => String(r['職員ID']));
  assert.equal(new Set(staffIds).size, 2, '同じ申請で作った職員の職員ID が重なった');
  const auths = rowsOf(db, 'T_認証アカウント').slice(3);
  assert.deepEqual(auths.map((r) => [String(r['会員ID']), String(r['職員ID']), r['ログインID']]), [
    [memberId, staffIds[0], '44444444'],
    [memberId, staffIds[1], '55555555'],
  ]);
  const loginIds = rowsOf(db, 'T_認証アカウント').map((r) => String(r['ログインID']));
  assert.equal(new Set(loginIds).size, loginIds.length, 'ログインID が重なった');
  const rec = JSON.parse(String(opRows(db)[0]['結果JSON']));
  assert.deepEqual(rec, { success: true, requestId: 'CR-1', result: { created: true, memberId, staffCount: 2 }, warnings: [], memberMailHeld: false });
  const recText = String(opRows(db)[0]['結果JSON']);
  for (const s of SECRET_OR_PII) assert.ok(!recText.includes(s) && !JSON.stringify(out).includes(s), `操作記録か応答に秘密か個人情報（${s}）が入った`);
  const mails = deps.events.filter((e) => e.kind === 'mail').map((e) => [e.detail.kind, e.detail.to, String(e.detail.body).replace(/PlainPw-\d+/, 'PW')]);
  assert.deepEqual(mails, [
    ['BIZ_REP_EMAIL', 'new-rep@example.invalid', 'ID=44444444 PW=PW'],
    ['BIZ_STAFF_EMAIL', 'new-staff@example.invalid', 'ID=55555555 PW=PW'],
  ], '代表者・職員へ、採番したログインID と初期パスワードを送る（今どおり）');
  assert.equal(out.result.emailsSent, 2);
});

test('★入会の承認: 一括書き込みが拒否されたら会員は作られず、申請は審査待ちのまま。承認し直しても会員は 1 人だけ（docs/340 §9.1）', () => {
  for (const payload of [indApp(), bizApp(), indApp({ memberType: 'SUPPORT', careManagerNumber: '' })]) {
    const db = staffDb([appRequest(payload)]);
    (db as any).batchMode = 'reject';
    const { gas, deps } = load(db, { secrets: true });
    const before = staffSnapshot(db);
    let failed = false;
    try {
      const out = approve(gas, approvePayload({ operationId: opId() }));
      failed = !out || out.success !== true;
    } catch (e) {
      failed = /データは変わっていません/.test(String((e as Error).message));
    }
    assert.ok(failed, `${payload.memberType}: 一括書き込みが拒否されたのに承認できたことになった`);
    assert.equal(staffSnapshot(db), before, `${payload.memberType}: 何かが書かれた`);
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    for (const kind of ['mail', 'approvalMail', 'chat']) {
      assert.equal(deps.events.filter((e) => e.kind === kind).length, 0, `${payload.memberType}: 書けていないのに ${kind} を出した`);
    }
    assert.equal(deps.lock.held, false);
    // 承認し直す（別の操作ID）
    (db as any).batchMode = 'atomic';
    const again = approve(gas, approvePayload({ operationId: opId() }));
    assert.equal(again.success, true);
    assert.equal(newMembers(db).length, 1, `${payload.memberType}: 承認し直して会員が 2 人になった`);
    assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  }
});

test('★入会の承認: 同じ操作ID の 2 回目は会員を作らず前の結果を返し、認証情報メール・承認メール・Chat を二度出さない（W3）', () => {
  const db = staffDb([appRequest(bizApp())]);
  const { gas, deps } = load(db, { secrets: true });
  const id = opId();
  const first = approve(gas, approvePayload({ operationId: id }));
  const again = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1);
  assert.equal(newMembers(db).length, 1, '会員が二重に作られた');
  assert.equal(rowsOf(db, 'T_事業所職員').length, 4, '職員が二重に作られた');
  assert.equal(opRows(db).length, 1);
  assert.equal(again.success, true);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.result.memberId, first.result.memberId);
  assert.equal(again.result.staffCount, 2);
  assert.ok(!JSON.stringify(again).includes('PlainPw'), '2 回目の応答にパスワードが入った');
  assert.equal(deps.events.filter((e) => e.kind === 'mail').length, 2, '認証情報メールが二重に送られた');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 1);
  assert.equal(deps.events.filter((e) => e.kind === 'chat').length, 1);
});

test('★入会の承認: 書けた後に別の操作ID で承認し直すと「すでに処理済み」で断り、会員を作らずメールも送らない', () => {
  const db = staffDb([appRequest(indApp())]);
  const { gas, deps } = load(db);
  approve(gas, approvePayload({ operationId: opId() }));
  const mailsBefore = deps.events.filter((e) => e.kind === 'mail' || e.kind === 'approvalMail').length;
  const before = staffSnapshot(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.deepEqual(out, { success: false, error: 'この申請はすでに処理済みです（APPROVED）' });
  assert.equal(staffSnapshot(db), before);
  assert.equal(newMembers(db).length, 1);
  assert.equal(db.batchCalls, 1);
  assert.equal(deps.events.filter((e) => e.kind === 'mail' || e.kind === 'approvalMail').length, mailsBefore);
});

test('★入会の承認: 認証情報メール・承認メール・Chat・キャッシュの消去は、書けた後に鍵の外で出す（W5）', () => {
  const db = staffDb([appRequest(indApp())]);
  const { gas, deps } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  const ev = deps.events;
  const batchAt = idx(ev, 'batch');
  const unlockAt = idx(ev, 'unlock');
  assert.ok(batchAt >= 0 && idx(ev, 'lock') < batchAt && batchAt < unlockAt, '鍵の中で書いていない');
  for (const kind of APP_EFFECTS) {
    const list = ev.filter((e) => e.kind === kind);
    assert.ok(list.length >= 1, `${kind} を出していない`);
    for (const e of list) {
      assert.ok(ev.indexOf(e) > unlockAt, `${kind} を書き込みの前か鍵の中で出した`);
      if (e.detail && 'status' in e.detail) assert.equal(e.detail.status, 'APPROVED', `${kind} を APPROVED の前に出した`);
      if (e.detail && 'locked' in e.detail) assert.equal(e.detail.locked, false, `${kind} を鍵の中で出した`);
    }
  }
  const chats = ev.filter((e) => e.kind === 'chat');
  assert.deepEqual(chats.map((e) => [e.detail.type, e.detail.memberId]), [['FINAL', out.result.memberId]], 'Chat の確定通知を新しい会員ID で出していない');
});

test('★入会の承認: 認証情報メールを送れなくても承認は取り消さず、mailFailed で知らせる（W5）', () => {
  const db = staffDb([appRequest(indApp())]);
  const { gas, deps } = load(db, { failMailKinds: ['CREDENTIAL_EMAIL'] });
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(out.mailFailed, true);
  assert.equal(newMembers(db).length, 1);
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 1);
});

test('★入会の承認: 番号の重なり・代表者の人数・職員数の上限に合わない申込は、今どおりの文面で何も書かずに断る', () => {
  const cases: Array<[Record<string, unknown>, RegExp, Record<string, string>?]> = [
    [indApp({ careManagerNumber: '12345678' }), /介護支援専門員番号 12345678 は、既存の会員/],
    [bizApp({ staff: [appStaff('REPRESENTATIVE', '★新代表', '22222222', 'new-rep@example.invalid')] }), /介護支援専門員番号 22222222 は、事業所/],
    [bizApp({ staff: [appStaff('STAFF', '★新職員', '55555555', 'new-staff@example.invalid')] }), /代表者は必ず1名登録してください/],
    [bizApp(), /登録できる職員数の上限（1名）を超えています/, { DEFAULT_BUSINESS_STAFF_LIMIT: '1' }],
  ];
  for (const [payload, message, settings] of cases) {
    const db = staffDb([appRequest(payload)]);
    const { gas, deps } = load(db, { settings });
    const before = staffSnapshot(db);
    assert.throws(() => approve(gas, approvePayload({ operationId: opId() })), message);
    assert.equal(staffSnapshot(db), before, `${message}: 何かが書かれた`);
    assert.equal(db.batchCalls, 0);
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    assert.equal(deps.events.filter((e) => APP_EFFECTS.includes(e.kind)).length, 0);
    assert.equal(deps.lock.held, false);
  }
});

test('★入会の承認: 書き込み計画で先に採番したログインID と重ねず、その場では書かない', () => {
  const db = staffDb([]);
  const { gas } = load(db, { secrets: true });
  const tx = gas.createSheetWriteTx_(db);
  tx.plannedLoginIds = ['44444444'];
  const planned = gas.createMemberApplicationDirectLocked_(bizApp(), tx);
  assert.equal(db.directWrites.count, 0, '計画を渡したのにその場で書いた');
  assert.deepEqual(tx.appends.map((a: any) => a.table), ['T_会員', 'T_事業所職員', 'T_認証アカウント', 'T_事業所職員', 'T_認証アカウント']);
  assert.deepEqual(tx.appends.filter((a: any) => a.table === 'T_認証アカウント').map((a: any) => a.obj['ログインID']), ['144444444', '55555555'],
    '同じ計画で先に採番したログインID と重なった');
  assert.deepEqual(tx.plannedLoginIds, ['44444444', '144444444', '55555555']);
  assert.ok(!JSON.stringify(planned.result).includes('PlainPw'), '要約にパスワードが入った');
  assert.equal(planned.credentialMails.length, 2);
  assert.throws(() => gas.createMemberApplicationDirectLocked_(bizApp()), /書き込み計画/, '計画なしで呼べてしまう（その場で書く道が残っている）');
});

test('入会の承認: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.6）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = staffDb([appRequest(indApp())]);
    const { gas, deps } = load(db);
    const before = staffSnapshot(db);
    let out: any;
    try { out = approve(gas, approvePayload({ operationId: bad })); } catch (e) { out = { thrown: String((e as Error).message) }; }
    assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), String(bad));
    assert.equal(staffSnapshot(db), before, `${String(bad)}: 何かが書かれた`);
    assert.equal(deps.events.filter((e) => APP_EFFECTS.includes(e.kind)).length, 0);
    assert.equal(deps.lock.held, false);
  }
});

// ── 2e. 情報変更の承認: 会員・ログインID・職員の追加・除籍・情報変更・申請・操作記録を 1 回で、作用は後で鍵の外（2026-12-20・段 4 の 5 回目・E1・E2・W2・W3・W5） ──
// 事業所 B1: 代表者 R1・職員 S1・職員 S2。個人会員 M1（ログインID 12345678）。ログインID 33333333 は別の会員（M2）が使っている
const STAFF2 = 'staff2-old@example.invalid';
function muDb(crRowsIn: unknown[][], opts: { m2Login?: string } = {}) {
  const db = staffDb(crRowsIn);
  db.sheets['T_事業所職員'].values.push(realStaffRow({ 職員ID: 'S2', 姓: '★職員', 名: '次郎', メールアドレス: STAFF2, 介護支援専門員番号: '55555555' }));
  const auth = db.sheets['T_認証アカウント'].values;
  auth.push(authRow('A-S2', 'B1', true, { 職員ID: 'S2', ログインID: '55555555' }));
  auth.push(authRow('A-M1', 'M1', true, { ログインID: '12345678' }));
  if (opts.m2Login) auth[3] = authRow('A-M2', 'M2', true, { ログインID: opts.m2Login });
  return db;
}
const muRequest = (data: Record<string, unknown>, over: Record<string, unknown> = {}) => crRow({
  会員ID: 'B1', 会員種別コード: 'BUSINESS', 申請種別コード: 'MEMBER_UPDATE', 申請内容JSON: JSON.stringify(data), ...over,
});
const OFFICE_NO = '2712345678';
// 会員の項目・事業所番号（ログインID）・職員の追加・除籍・情報変更（番号とメール）をまとめた申請
const FULL_UPDATE = {
  fields: { officeName: '★新事業所', officeNumber: OFFICE_NO },
  staffAdd: [newStaff('★追加', '一郎', '44444444', 'add1@example.invalid')],
  staffRemove: [{ lastName: '★職員', firstName: '次郎', careManagerNumber: '55555555' }],
  staffUpdate: [{ staffId: 'S1', email: NEW_STAFF, careManagerNumber: '66666666' }],
};
const muSnapshot = (db: any) => JSON.stringify(['T_会員', 'T_事業所職員', 'T_認証アカウント', 'T_変更申請', 'T_操作記録'].map((n) => db.sheets[n].values));
const MU_EFFECTS = ['mail', 'approvalMail', 'chat', 'failureChat', 'audit', 'clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_'];
const MU_PII = ['example.invalid', '★', OFFICE_NO, '44444444', '55555555', '66666666', '22222222', '11111111'];

test('★情報変更の承認: 会員の行・ログインID・職員の追加・除籍・情報変更・申請の APPROVED・操作記録を 1 回の一括書き込みで書く（E1・W2・W3）', () => {
  const db = muDb([muRequest(FULL_UPDATE)]);
  const { gas } = load(db);
  const id = opId();
  const out = approve(gas, approvePayload({ operationId: id }));
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の書き込みは 0');
  const b1 = memberOf(db, 'B1');
  assert.equal(b1['勤務先名'], '★新事業所');
  assert.equal(b1['事業所番号'], OFFICE_NO, '事業所番号は書式なしテキストのまま');
  // 事業所番号のログインID は、会員ID が一致する最初の認証アカウント（今どおり）
  assert.equal(authOf(db, 'A-R1')['ログインID'], OFFICE_NO);
  // 職員の追加（3 回目と同じ計画）
  const added = rowsOf(db, 'T_事業所職員').slice(3);
  assert.deepEqual(added.map((r) => [r['会員ID'], r['姓'], r['名'], r['介護支援専門員番号'], r['職員状態コード']]), [['B1', '★追加', '一郎', '44444444', 'ENROLLED']]);
  const newAuth = rowsOf(db, 'T_認証アカウント').slice(5);
  assert.deepEqual(newAuth.map((r) => [r['職員ID'], r['ログインID'], r['アカウント有効フラグ']]), [[added[0]['職員ID'], '44444444', true]]);
  // 職員の除籍
  assert.equal(staffOf(db, 'S2')['職員状態コード'], 'LEFT');
  assert.equal(authOf(db, 'A-S2')['アカウント有効フラグ'], false);
  // 職員の情報変更（updateStaff_ と同じ値）と、番号に追従したログインID
  const s1 = staffOf(db, 'S1');
  assert.equal(s1['メールアドレス'], NEW_STAFF);
  assert.equal(s1['介護支援専門員番号'], '66666666');
  assert.notEqual(s1['更新日時'], '2020-04-01T00:00:00.000Z');
  assert.equal(s1['入会日'], '2020-04-01', '変わらない列は書かない');
  assert.equal(authOf(db, 'A-S1')['ログインID'], '66666666');
  assert.equal(staffOf(db, 'R1')['介護支援専門員番号'], '11111111', '申請に無い職員を変えた');
  // 申請と操作記録
  const cr = crRows(db)[0];
  assert.equal(cr['申請状態コード'], 'APPROVED');
  assert.equal(cr['処理者メールアドレス'], ADMIN);
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'approveAdminChangeRequest');
  const summary = {
    memberUpdated: true, loginIdChanged: true, staffAdded: 1, staffAddSkipped: 0, staffRemoved: 1, staffRemoveSkipped: 0,
    staffUpdateCount: 1, staffUpdateSkipped: 0, staffLoginIdChanges: 1, staffEmailNotifications: 1,
  };
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { success: true, requestId: 'CR-1', result: summary, warnings: [], memberMailHeld: false });
  const recText = String(rec[0]['結果JSON']);
  for (const pii of MU_PII) assert.ok(!recText.includes(pii), `操作記録に個人情報・番号（${pii}）が入った`);
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.deepEqual(out.result, summary);
  assert.deepEqual(out.warnings, []);
  assert.equal(out.memberMailHeld, false);
});

test('★情報変更の承認: メール・Chat・キャッシュの消去は書けた後に鍵の外で出し、宛先と本文は以前と同じ（W5・E3）', () => {
  const db = muDb([muRequest(FULL_UPDATE)]);
  const { gas, deps } = load(db);
  approve(gas, approvePayload({ operationId: opId() }));
  const ev = deps.events;
  const batchAt = idx(ev, 'batch');
  const unlockAt = idx(ev, 'unlock');
  assert.ok(batchAt >= 0 && idx(ev, 'lock') < batchAt && batchAt < unlockAt, '鍵の中で書いていない');
  for (const kind of MU_EFFECTS.filter((k) => k !== 'failureChat' && k !== 'audit')) {
    const list = ev.filter((e) => e.kind === kind);
    assert.ok(list.length >= 1, `${kind} を出していない`);
    for (const e of list) {
      assert.ok(ev.indexOf(e) > unlockAt, `${kind} を書き込みの前か鍵の中で出した`);
      if (e.detail && 'status' in e.detail) assert.equal(e.detail.status, 'APPROVED', `${kind} を APPROVED の前に出した`);
      if (e.detail && 'locked' in e.detail) assert.equal(e.detail.locked, false, `${kind} を鍵の中で出した`);
    }
  }
  const lid = { 氏名: '★職員 太郎', 旧ログインID: '22222222', 新ログインID: '66666666' };
  const cec = (kind: string) => ({ 氏名: '★職員 太郎', 旧メールアドレス: OLD_STAFF, 新メールアドレス: NEW_STAFF, 宛先区分: kind });
  const mails = ev.filter((e) => e.kind === 'mail').map((e) => [e.detail.kind, e.detail.to, e.detail.body]);
  assert.deepEqual(mails, [
    ['STAFF_ADD_STAFF_EMAIL', 'add1@example.invalid', 'ID=44444444'],
    ['STAFF_ADD_REP_EMAIL', STAFF_REP, '★追加 一郎'],
    ['LOGIN_ID_CHANGED', NEW_STAFF, 'LID-B:' + JSON.stringify(lid)],
    ['LOGIN_ID_CHANGED', REP, 'LID-B:' + JSON.stringify(lid)],
    ['CONTACT_EMAIL_CHANGED', OLD_STAFF, 'CEC-B:' + JSON.stringify(cec('旧アドレス'))],
    ['CONTACT_EMAIL_CHANGED', NEW_STAFF, 'CEC-B:' + JSON.stringify(cec('新アドレス'))],
    ['MEMBER_UPDATE_CONFIRM', REP, 'MUC-B:' + JSON.stringify({ 氏名: '★代表者' })],
    ['LOGIN_ID_CHANGED', REP, 'LID-B:' + JSON.stringify({ 氏名: '★代表者', 旧ログインID: '11111111', 新ログインID: OFFICE_NO })],
  ]);
  assert.equal(ev.filter((e) => e.kind === 'approvalMail').length, 1);
  assert.deepEqual(ev.filter((e) => e.kind === 'chat').map((e) => e.detail.type), ['FINAL']);
  assert.equal(ev.filter((e) => e.kind === 'failureChat').length, 0);
});

test('★情報変更の承認: 一括書き込みが拒否されたら会員・職員・認証・申請のどれも変わらず、審査待ちのまま。作用は出さず、鍵は手放す（W2・W5）', () => {
  for (const mode of ['reject', 'noResponse']) {
    const db = muDb([muRequest(FULL_UPDATE)]);
    (db as any).batchMode = mode;
    const { gas, deps } = load(db);
    const before = muSnapshot(db);
    assert.throws(() => approve(gas, approvePayload({ operationId: opId() })));
    assert.equal(muSnapshot(db), before, `${mode}: 何かが書かれた`);
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    assert.equal(db.directWrites.count, 0, `${mode}: その場で書いた`);
    for (const kind of MU_EFFECTS) assert.equal(deps.events.filter((e) => e.kind === kind).length, 0, `${mode}: 書けていないのに ${kind} を出した`);
    assert.equal(deps.lock.held, false);
  }
});

test('★情報変更の承認: 同じ操作ID の 2 回目は書かず前の結果を返し、メール・Chat を二度出さない（W3）', () => {
  const db = muDb([muRequest(FULL_UPDATE)]);
  const { gas, deps } = load(db);
  const id = opId();
  const first = approve(gas, approvePayload({ operationId: id }));
  const count = (kind: string) => deps.events.filter((e) => e.kind === kind).length;
  const afterFirst = MU_EFFECTS.map(count);
  const again = approve(gas, approvePayload({ operationId: id }));
  assert.equal(db.batchCalls, 1);
  assert.equal(opRows(db).length, 1);
  assert.equal(rowsOf(db, 'T_事業所職員').length, 4, '職員がもう 1 人足された');
  assert.equal(again.success, true);
  assert.equal(again.alreadyApplied, true);
  assert.deepEqual(again.result, first.result);
  assert.deepEqual(MU_EFFECTS.map(count), afterFirst, '2 回目でメール・Chat・キャッシュの消去を出した');
});

test('★情報変更の承認: 処理済みの申請を別の操作ID で承認しようとすると「すでに処理済み」で断り、何も書かない', () => {
  const db = muDb([muRequest(FULL_UPDATE, { 申請状態コード: 'APPROVED' })]);
  const { gas, deps } = load(db);
  const before = muSnapshot(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.deepEqual(out, { success: false, error: 'この申請はすでに処理済みです（APPROVED）' });
  assert.equal(db.batchCalls, 0);
  assert.equal(muSnapshot(db), before);
  for (const kind of MU_EFFECTS) assert.equal(deps.events.filter((e) => e.kind === kind).length, 0);
});

test('★情報変更の承認: 反映できない職員の項目は書く前に飛ばして知らせ、残りを 1 回で書く。本人への確認・承認メールは止める', () => {
  const db = muDb([muRequest({
    fields: { officeName: '★新事業所' },
    staffRemove: [{ lastName: '★職員', firstName: '次郎', careManagerNumber: '55555555' }],
    staffUpdate: [
      { staffId: 'S9', email: 'nobody@example.invalid' }, // 在籍していない
      { staffId: 'S2', email: 'x@example.invalid' }, // 同じ申請で除籍する
      { staffId: 'S1', lastKana: 'abc' }, // updateStaff_ の検証に通らない（カナ）
      { staffId: 'R1', email: 'rep-new@example.invalid' }, // 反映できる
      { staffId: 'R1', email: 'rep-again@example.invalid' }, // 同じ職員の 2 回目
    ],
  })]);
  const { gas, deps } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(memberOf(db, 'B1')['勤務先名'], '★新事業所');
  assert.equal(staffOf(db, 'S2')['職員状態コード'], 'LEFT');
  assert.equal(staffOf(db, 'S2')['メールアドレス'], STAFF2, '除籍した職員の情報を変えた');
  assert.equal(staffOf(db, 'S1')['セイ'], '', '検証に通らない職員の行に何かを書いた');
  assert.equal(staffOf(db, 'S1')['更新日時'], '2020-04-01T00:00:00.000Z', '検証に通らない職員の行に何かを書いた');
  assert.equal(staffOf(db, 'R1')['メールアドレス'], 'rep-new@example.invalid', '同じ職員の 2 回目で 1 回目を上書きした');
  assert.equal(crRows(db)[0]['申請状態コード'], 'APPROVED');
  assert.equal(out.warnings.length, 4, JSON.stringify(out.warnings));
  assert.equal(out.memberMailHeld, true);
  assert.equal(out.result.staffUpdateCount, 1);
  assert.equal(out.result.staffUpdateSkipped, 4);
  const recorded = JSON.parse(String(opRows(db)[0]['結果JSON']));
  assert.deepEqual(recorded.warnings, ['反映できなかった内容が 4 件あります。Chat の要確認と申請内容を確認してください。']);
  assert.equal(recorded.memberMailHeld, true);
  for (const pii of MU_PII) assert.ok(!JSON.stringify(recorded).includes(pii), `操作記録に個人情報（${pii}）が入った`);
  const mailKinds = deps.events.filter((e) => e.kind === 'mail').map((e) => e.detail.kind);
  assert.ok(!mailKinds.includes('MEMBER_UPDATE_CONFIRM'), '一部を反映できなかったのに「反映しました」と送った');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 0, '一部を反映できなかったのに承認メールを送った');
  assert.deepEqual(mailKinds, ['CONTACT_EMAIL_CHANGED', 'CONTACT_EMAIL_CHANGED'], '反映できた職員の連絡先変更だけを知らせる');
  const chats = deps.events.filter((e) => e.kind === 'chat');
  assert.deepEqual(chats.map((e) => e.detail.type), ['FINAL', 'ANOMALY']);
  assert.ok(chats.every((e) => e.detail.locked === false && e.detail.status === 'APPROVED'));
});

test('★情報変更の承認: 保護対象の番号（8 桁の数字でない）は変えず、ほかの項目は反映して知らせる', () => {
  const db = muDb([muRequest({ staffUpdate: [{ staffId: 'S1', careManagerNumber: '77777777', email: NEW_STAFF }] })]);
  db.sheets['T_事業所職員'].values[2] = realStaffRow({ 職員ID: 'S1', 姓: '★職員', 名: '太郎', メールアドレス: OLD_STAFF, 介護支援専門員番号: 'HN12345678' });
  const { gas } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(staffOf(db, 'S1')['介護支援専門員番号'], 'HN12345678');
  assert.equal(staffOf(db, 'S1')['メールアドレス'], NEW_STAFF);
  assert.equal(authOf(db, 'A-S1')['ログインID'], '22222222', '保護対象の番号なのにログインID を変えた');
  assert.equal(out.memberMailHeld, true);
  assert.match(out.warnings.join('\n'), /保護対象の資格番号/);
});

test('★情報変更の承認: 事業所番号が別のアカウントと重なったらログインID は変えず、書けた後に Chat で知らせる（承認メールは止めない）', () => {
  const db = muDb([muRequest({ fields: { officeNumber: OFFICE_NO } })], { m2Login: OFFICE_NO });
  const { gas, deps } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(memberOf(db, 'B1')['事業所番号'], OFFICE_NO);
  assert.equal(authOf(db, 'A-R1')['ログインID'], '11111111', '重なるのにログインID を変えた');
  assert.equal(out.result.loginIdChanged, false);
  assert.equal(out.memberMailHeld, false);
  const collision = deps.events.filter((e) => e.kind === 'failureChat');
  assert.equal(collision.length, 1);
  assert.equal(collision[0].detail.type, 'LOGIN_ID_COLLISION');
  assert.equal(collision[0].detail.locked, false, '鍵の中で知らせた');
  assert.equal(collision[0].detail.status, 'APPROVED', '書く前に知らせた');
  assert.ok(idx(deps.events, 'failureChat') > idx(deps.events, 'unlock'));
  assert.ok(!deps.events.some((e) => e.kind === 'mail' && e.detail.kind === 'LOGIN_ID_CHANGED'), '変えていないログインID を知らせた');
  assert.equal(deps.events.filter((e) => e.kind === 'approvalMail').length, 1);
});

test('★情報変更の承認（個人）: 番号を変えたらログインID を番号から採番し（使われていれば先頭に数字）、1 回で書いて書けた後に知らせる', () => {
  const db = muDb([muRequest({ fields: { careManagerNumber: '33333333', mobilePhone: '090-1111-2222' } }, {
    会員ID: 'M1', 会員種別コード: 'INDIVIDUAL', 連絡先メールアドレス: 'member@example.invalid', 申請者表示名: '★退会 花子',
  })]);
  const { gas, deps } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(memberOf(db, 'M1')['介護支援専門員番号'], '33333333');
  assert.equal(memberOf(db, 'M1')['携帯電話番号'], '090-1111-2222');
  assert.equal(authOf(db, 'A-M1')['ログインID'], '133333333', '別の会員と重なるのに番号のままにした');
  assert.equal(authOf(db, 'A-M2')['ログインID'], '33333333');
  assert.equal(out.result.loginIdChanged, true);
  const lid = deps.events.filter((e) => e.kind === 'mail' && e.detail.kind === 'LOGIN_ID_CHANGED');
  assert.equal(lid.length, 1);
  assert.equal(lid[0].detail.to, 'member@example.invalid');
  assert.equal(lid[0].detail.locked, false);
  assert.match(lid[0].detail.body, /"新ログインID":"133333333"/);
  assert.ok(!String(opRows(db)[0]['結果JSON']).includes('33333333'), '操作記録にログインID・番号が入った');
});

test('★情報変更の承認: 事業所番号で変えた認証アカウントのログインID は、同じ申請の職員の番号では変えず知らせる（計画で同じセルを 2 回書かない）', () => {
  const db = muDb([muRequest({ fields: { officeNumber: OFFICE_NO }, staffUpdate: [{ staffId: 'R1', careManagerNumber: '77777777' }] })]);
  const { gas } = load(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(db.batchCalls, 1);
  assert.equal(authOf(db, 'A-R1')['ログインID'], OFFICE_NO);
  assert.equal(staffOf(db, 'R1')['介護支援専門員番号'], '77777777', '職員の番号そのものは変える');
  assert.equal(out.memberMailHeld, true);
  assert.match(out.warnings.join('\n'), /職員のログインIDを更新できませんでした/);
});

test('★情報変更の承認: 事業所番号でログインID を変えた行の職員を同じ申請で除籍しても、計画は止まらない（更新日時を計画で 1 つにする）', () => {
  const db = muDb([muRequest({ fields: { officeNumber: OFFICE_NO }, staffRemove: [{ lastName: '★職員', firstName: '次郎', careManagerNumber: '55555555' }] })]);
  // 事業所番号のログインID は会員ID が一致する最初の行を変える。その行を除籍する S2 の行にする
  const auth = db.sheets['T_認証アカウント'].values;
  const s2 = auth.splice(4, 1)[0];
  auth.splice(1, 0, s2);
  const { gas } = load(db, { tickingClock: true });
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(authOf(db, 'A-S2')['ログインID'], OFFICE_NO);
  assert.equal(authOf(db, 'A-S2')['アカウント有効フラグ'], false);
  assert.equal(staffOf(db, 'S2')['職員状態コード'], 'LEFT');
});

test('★情報変更の承認: 会員の検証に通らない・職員数の上限を超える申請は何も書かずに止める', () => {
  {
    const db = muDb([muRequest({ fields: { email: 'not-an-email' }, staffUpdate: [{ staffId: 'S1', email: NEW_STAFF }] })]);
    const { gas, deps } = load(db);
    const before = muSnapshot(db);
    assert.throws(() => approve(gas, approvePayload({ operationId: opId() })));
    assert.equal(muSnapshot(db), before);
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    for (const kind of MU_EFFECTS) assert.equal(deps.events.filter((e) => e.kind === kind).length, 0);
  }
  {
    const db = muDb([muRequest({ fields: { officeName: '★新事業所' }, staffAdd: [newStaff('★追加', '一郎', '44444444', 'add1@example.invalid'), newStaff('★追加', '二郎', '88888888', 'add2@example.invalid')] })]);
    db.sheets['T_会員'].values[2] = memberRow({ 会員ID: 'B1', 会員種別コード: 'BUSINESS', 姓: '', 名: '', セイ: '', メイ: '', 介護支援専門員番号: '', 職員数上限: 4 });
    const { gas } = load(db);
    const before = muSnapshot(db);
    const out = approve(gas, approvePayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, /職員数の上限を超えるため承認できません/);
    assert.equal(muSnapshot(db), before);
    assert.equal(db.directWrites.count, 0);
  }
});

test('情報変更の承認: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.6）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = muDb([muRequest(FULL_UPDATE)]);
    const { gas, deps } = load(db);
    const before = muSnapshot(db);
    let out: any;
    try { out = approve(gas, approvePayload({ operationId: bad })); } catch (e) { out = { thrown: String((e as Error).message) }; }
    assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), `${String(bad)}: ${JSON.stringify(out)}`);
    assert.equal(muSnapshot(db), before, `${String(bad)}: 何かが書かれた`);
    assert.equal(db.directWrites.count, 0);
    for (const kind of MU_EFFECTS) assert.equal(deps.events.filter((e) => e.kind === kind).length, 0);
    assert.equal(deps.lock.held, false);
  }
});

test('★承認: 知らない申請種別は書かずに断る（以前は何も反映せずに APPROVED にしていた）', () => {
  const db = muDb([muRequest({}, { 申請種別コード: 'SOMETHING_ELSE' })]);
  const { gas, deps } = load(db);
  const before = muSnapshot(db);
  const out = approve(gas, approvePayload({ operationId: opId() }));
  assert.deepEqual(out, { success: false, error: 'この申請種別は承認できません（SOMETHING_ELSE）' });
  assert.equal(muSnapshot(db), before);
  assert.equal(db.directWrites.count, 0);
  for (const kind of MU_EFFECTS) assert.equal(deps.events.filter((e) => e.kind === kind).length, 0);
});

test('★職員の更新: 書き込み計画を渡すと権限・状態の変更は受け付けず、何も積まない。計画なしは今どおりその場で書く', () => {
  const db = muDb([]);
  const { gas, deps } = load(db);
  for (const extra of [{ role: 'ADMIN' }, { status: 'LEFT' }]) {
    const tx = gas.createSheetWriteTx_(db);
    assert.throws(() => gas.updateStaff_({ staffId: 'S1', memberId: 'B1', email: NEW_STAFF, ...extra }, tx), /権限・状態の変更は書き込み計画に積めません/);
    assert.deepEqual([tx.updates.length, tx.appends.length], [0, 0]);
  }
  {
    const tx = gas.createSheetWriteTx_(db);
    const before = muSnapshot(db);
    gas.updateStaff_({ staffId: 'S1', memberId: 'B1', email: NEW_STAFF }, tx);
    assert.equal(muSnapshot(db), before, '計画を渡したのにその場で書いた');
    assert.deepEqual(tx.updates.map((u: any) => u.header).sort(), ['メールアドレス', '更新日時']);
    assert.equal(deps.events.filter((e) => e.kind.startsWith('clear')).length, 0, '計画を渡したのにキャッシュを消した');
    assert.throws(() => gas.updateStaff_({ staffId: 'S1', memberId: 'B1', email: 'again@example.invalid' }, tx), /同じ操作の中でもう変更しています/);
  }
  gas.updateStaff_({ staffId: 'S1', memberId: 'B1', email: NEW_STAFF });
  assert.equal(staffOf(db, 'S1')['メールアドレス'], NEW_STAFF);
  assert.ok(db.directWrites.count >= 1);
  assert.ok(deps.events.some((e) => e.kind === 'clearAllDataCache_'));
});

// ── 3. 配線 ─────────────────────────────────────────────────────────────
test('配線: 却下の入口は却下の関数を直接呼び、鍵は却下の関数の中で取る（メールを鍵の外で送るため）', () => {
  const at = source.indexOf("if (action === 'rejectAdminChangeRequest') {");
  assert.notEqual(at, -1);
  const branch = source.slice(at, source.indexOf('}', source.indexOf('return JSON.stringify({ success: true', at)));
  assert.ok(branch.includes('rejectAdminChangeRequest_(parsedPayload)'));
  assert.ok(!branch.includes('withChangeRequestDecisionLock_'), '入口でも鍵を取ると、内側の解放で外側の鍵まで外れる');
  assert.ok(fn('rejectAdminChangeRequest_').includes('withChangeRequestDecisionLock_(function()'), '却下の関数が鍵を取っていない');
});

test('配線: 承認の入口は承認の関数を直接呼び、鍵は承認の関数の中で取る（退会の作用を鍵の外で出すため）', () => {
  const at = source.indexOf("if (action === 'approveAdminChangeRequest') {");
  assert.notEqual(at, -1);
  const branch = source.slice(at, source.indexOf('}', source.indexOf('return JSON.stringify({ success: true', at)));
  assert.ok(branch.includes('approveChangeRequestWithLock_(parsedPayload)'), '承認の入口が鍵を取る関数を呼んでいない');
  assert.ok(!branch.includes('withChangeRequestDecisionLock_'), '入口でも鍵を取ると、内側の解放で外側の鍵まで外れる');
  assert.ok(fn('approveChangeRequestWithLock_').includes('withChangeRequestDecisionLock_(function()'), '承認の関数が鍵を取っていない');
});

test('配線: 変更申請管理は承認・却下を useSubmitGuard で止め、どちらも操作ID と照会で送る（W3・W4）', () => {
  const src = readSrc('src/components/ChangeRequestConsole.tsx');
  assert.ok(src.includes('useSubmitGuard()'), '送信中の同期的な印を使っていない');
  assert.ok(src.includes('submitWithOutcomeCheck'), '却下が操作ID をつけて送っていない');
  const approveAt = src.indexOf('const handleApprove = ');
  assert.notEqual(approveAt, -1);
  const approveBody = src.slice(approveAt, src.indexOf('const handleReject = '));
  assert.ok(approveBody.includes('submitWithOutcomeCheck'), '承認が操作ID をつけて送っていない');
  assert.ok(approveBody.includes("callApi<ApproveResult>('approveAdminChangeRequest'"), '承認の送り先が違う');
  assert.ok(approveBody.includes("'getOperationResult'"), '承認で通信が失敗したときの照会が無い');
  assert.ok(src.includes("'getOperationResult'"), '通信が失敗したときの照会が無い');
  assert.ok(!src.includes('const [busy, setBusy]'), '非同期の状態で止めている');
});

test('配線: 公開の入会申込・変更申請・退会申請は useSubmitGuard で止め、送信中は「戻る」も止める（W4）', () => {
  for (const rel of [
    'src/public-portal/components/MemberUpdateForm.tsx',
    'src/public-portal/components/WithdrawalRequestForm.tsx',
    'src/components/application/MemberApplicationForm.tsx',
  ]) {
    const src = readSrc(rel);
    assert.ok(src.includes('useSubmitGuard()'), `${rel}: useSubmitGuard を使っていない`);
    assert.ok(!src.includes('const [busy, setBusy] = useState(false)') && !src.includes('const [submitting, setSubmitting] = useState(false)'),
      `${rel}: 非同期の状態で止めている`);
    assert.ok(/<fieldset[^>]*disabled=\{(busy|submitting)\}/.test(src), `${rel}: 送信中に入力欄を止めていない`);
  }
  const verify = readSrc('src/public-portal/components/IdentityVerifyStep.tsx');
  assert.ok(/<fieldset[^>]*disabled=\{busy\}/.test(verify), '本人確認の入力欄を送信中に止めていない');
  assert.ok(/onClick=\{onBackToTypeSelect\}[^>]*disabled=\{busy\}|disabled=\{busy\}[^>]*onClick=\{onBackToTypeSelect\}/.test(verify), '本人確認の「戻る」を送信中に止めていない');
});
