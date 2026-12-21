// BUILD_INPUT_SHA256: bc6e79d9ba443dfb462d612ee38bae8554269627d721c8e76c80a39fb7d5e7c5
// gas-src/00_core_env.gs — 環境（本番かどうか）・DB の ID・設定のキー。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// 2026-11-12 docs/325 手順 0b（一度きり・段 1 のリリースで撤去）: スクリプト全体の評価にかかる時間を計るため、ファイルの最初の文に置く。
var API_PROFILE_EVAL_STARTED_AT_MS_ = Date.now();
var DB_SPREADSHEET_ID_KEY = 'DB_SPREADSHEET_ID';
var DB_SPREADSHEET_NAME = '枚方市ケアマネ協議会_DB';
// 2026-12-02（TRD §3）: DB のスプレッドシートの時刻帯。日時のセルはこの時刻帯で解釈されるので、違うと時刻が黙ってずれる
// （ステージングの DB が未設定で、14:00 の研修が 23:00 と表示された）。実行環境の時刻帯（America/New_York）とは別物
var DB_TIME_ZONE_EXPECTED_ = 'Asia/Tokyo';
var DB_TIME_ZONE_CHECKED_KEY_ = 'DB_TIME_ZONE_CHECKED_DATE';
// AGENTS §3 ハードコーディング原則: 環境識別子は Script Properties の
// DB_SPREADSHEET_ID_OVERRIDE で上書き可能とし、未設定時のみ現行本番の既定値を使う
// （環境切替・DB 移行時にコード改変不要）。IIFE 直書きなのは build pruner の
// 到達性解析に依存しないための意図（feedback_build_pruning_bug）。
// 2026-11-15 環境の分離（TRD §1.8・docs/334 §10.2）: 本番かどうかはスクリプト ID で決める（設定のフラグは
// 設定し忘れると本番扱いになるため使わない）。本番でないプロジェクトは本番 DB を既定値にせず、上書きが
// 本番 DB を指しても空にする（openById が失敗して止まる）。一覧は doGet の振り分けの既定値と同じ 3 つ。
var PRODUCTION_SCRIPT_IDS_ = [
  '11YRlyWVgWRFw5_zByfLnA_vUlZzLeBSgiaanQCvZZoHMAfay8yK7RdkL',
  '1ZKFJKNr4IzbguZvO4KbtSOE1BzkrzOG8OV2tF0RFdk28EnZTCL4Sx3dJ',
  '1tlBJ-OJjqNQQxzb5tY3iRUlS4DmQD9sYqw5j842tXD1SPVHutBUeKTRi'
];
var PRODUCTION_DB_SPREADSHEET_ID_ = '1GVlIzOG1Tsqw8fBXgZ__c8u4oMu-4_WCf0H3aVLESKs';
var DB_SPREADSHEET_ID_FIXED = (function() {
  var production = false;
  try { production = PRODUCTION_SCRIPT_IDS_.indexOf(ScriptApp.getScriptId()) >= 0; } catch (idErr) {}
  var v = '';
  try {
    v = PropertiesService.getScriptProperties().getProperty('DB_SPREADSHEET_ID_OVERRIDE') || '';
  } catch (e) {}
  if (production) return v || PRODUCTION_DB_SPREADSHEET_ID_;
  v = String(v).trim();
  return v && v !== PRODUCTION_DB_SPREADSHEET_ID_ ? v : '';
})();

/** 本番の 3 つのスクリプトのどれかで動いているか。取れなければ本番でないとみなす（fail closed・TRD §1.8） */
function isProductionScript_() {
  try {
    return PRODUCTION_SCRIPT_IDS_.indexOf(ScriptApp.getScriptId()) >= 0;
  } catch (e) {
    return false;
  }
}
var DB_BACKUP_SPREADSHEET_NAME_PREFIX = '枚方市ケアマネ協議会_DB_Backup';
var DB_BACKUP_MANIFEST_SHEET = '_BACKUP_MANIFEST';
var LAST_EXTERNAL_BACKUP_SPREADSHEET_ID_KEY = 'LAST_EXTERNAL_BACKUP_SPREADSHEET_ID';
var LAST_EXTERNAL_BACKUP_SPREADSHEET_URL_KEY = 'LAST_EXTERNAL_BACKUP_SPREADSHEET_URL';
var LAST_EXTERNAL_BACKUP_SUFFIX_KEY = 'LAST_EXTERNAL_BACKUP_SUFFIX';
var SCHEMA_INITIALIZED_KEY = 'DB_SCHEMA_INITIALIZED';
var SCHEMA_INITIALIZED_VERSION_KEY = 'DB_SCHEMA_INITIALIZED_VERSION';
var WITHDRAWAL_POLICY_LAST_APPLIED_DATE_KEY = 'WITHDRAWAL_POLICY_LAST_APPLIED_DATE';
var DEFAULT_BUSINESS_STAFF_LIMIT_KEY = 'DEFAULT_BUSINESS_STAFF_LIMIT';
var TRAINING_HISTORY_LOOKBACK_MONTHS_KEY = 'TRAINING_HISTORY_LOOKBACK_MONTHS';
var LOCK_WAIT_TIMEOUT_MS = 10000; // AGENTS §3: LockService 待機の共通タイムアウト
var ALL_DATA_CACHE_TTL_SECONDS = 600;
var ANNUAL_FEE_CACHE_TTL_SECONDS = 600;
// 版を上げるリリースの前に rehearseSchemaMigrationOnCopy_APPLY を本番 DB のコピーで流し、OK を確かめてから上げる。
// push するとトリガーが最新のコードで動くため、先に上げて push すると確かめる前に本番で整備が走る。
// 2026-10-19: BR-21 の 4 列。リハーサル OK（既存データの変化 0・2 回目の変化 0・書いて読む 22 列）
// 2026-10-25: T_支払い.職員ID（末尾）。リハーサル OK（既存データの変化 0・2 回目の変化 0・書いて読む 34 列・docs/311）
// 2026-10-25: 数字の文字列の列を書式なしテキストに（TEXT_FORMAT_COLUMNS_）。リハーサル OK（変化 0・書いて読む 83 列・同じ数字の文字列へ 797 セル・docs/311 §5.5）
// 2026-10-25: T_画面文テンプレート（案内文の定型文・docs/313）。リハーサル OK（既存データの変化 0・2 回目の変化 0・シート 1 追加・設定 4 行追加）
// 2026-12-19: T_操作記録（操作ID と操作記録・データ・IF §15・docs/340 段 1）。シート 1 追加だけ。
//   ステージングで先に確かめる。本番に上げる前に本番 DB のコピーでリハーサルする（未実施）
var DB_SCHEMA_VERSION = '2026-12-19-operation-record';

// v251: 会員専用 split プロジェクト URL を正本とする（scriptId ベースルーティング移行）
// AGENTS §3: Script Properties の MEMBER_PORTAL_URL_OVERRIDE で上書き可能（deployment 変更時にコード改変不要）
var MEMBER_PORTAL_URL = (function() {
  try {
    var v = PropertiesService.getScriptProperties().getProperty('MEMBER_PORTAL_URL_OVERRIDE');
    if (v) return v;
  } catch (e) {}
  return 'https://script.google.com/macros/s/AKfycbxd_6HlH5aWLhxYOtLUHehI3ODiHg4fpc5SCzNdEBIDbDpaBuU3KTuqDRbeBmhWZxSQ_g/exec';
})();
// gas-src/01_core_schema.gs — テーブル定義・マスタ定義・スキーマの整備・DB を開く。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

var マスタ定義 = {
  M_会員種別: ['コード', '名称', '表示順', '有効フラグ', '年会費金額'],
  M_会員状態: ['コード', '名称', '表示順', '有効フラグ'],
  M_発送方法: ['コード', '名称', '表示順', '有効フラグ'],
  M_郵送先区分: ['コード', '名称', '表示順', '有効フラグ'],
  M_職員権限: ['コード', '名称', '表示順', '有効フラグ'],
  M_職員状態: ['コード', '名称', '表示順', '有効フラグ'],
  M_システムロール: ['コード', '名称', '表示順', '有効フラグ'],
  M_研修状態: ['コード', '名称', '表示順', '有効フラグ'],
  M_申込状態: ['コード', '名称', '表示順', '有効フラグ'],
  M_会費納入状態: ['コード', '名称', '表示順', '有効フラグ'],
  M_申込者区分: ['コード', '名称', '表示順', '削除フラグ'],
  M_管理者権限: ['コード', '名称', '表示順', '有効フラグ'],
  // v295: 役員管理マスタ（CRUD 可能 — システム設定から管理）
  M_組織マスタ: ['組織コード', '組織名', '組織種別', '表示順', '全役員表示フラグ', '有効フラグ', '削除フラグ', '作成日時', '更新日時'],
  M_役職マスタ: ['役職コード', '役職名', '組織コード', '委員長フラグ', '表示順', '有効フラグ', '削除フラグ', '作成日時', '更新日時'],
  M_支払い種別マスタ: ['種別コード', '種別名', '対象区分', '表示順', '有効フラグ', '削除フラグ', '作成日時', '更新日時'],
  M_業務分類: ['業務分類コード', '業務分類名', '組織コード', '単価', '表示順', '有効フラグ', '削除フラグ', '作成日時', '更新日時'],
  // v360: 研修当日出欠状態マスタ
  M_出欠状態: ['コード', '名称', '表示順', '有効フラグ'],
};

var マスタ初期値 = {
  M_会員種別: [
    ['INDIVIDUAL', '個人会員', 1, true, 3000],
    ['BUSINESS', '事業所会員', 2, true, 8000],
    ['SUPPORT', '賛助会員', 3, true, 5000],
  ],
  M_会員状態: [
    ['ACTIVE', '有効', 1, true],
    ['WITHDRAWAL_SCHEDULED', '退会予定', 2, true],
    ['WITHDRAWN', '退会', 3, true],
    ['TRANSFERRED', '移行済み', 4, true],
  ],
  M_発送方法: [
    ['EMAIL', 'メール', 1, true],
    ['POST', '郵送', 2, true],
  ],
  M_郵送先区分: [
    ['HOME', '自宅', 1, true],
    ['OFFICE', '勤務先', 2, true],
  ],
  M_職員権限: [
    ['REPRESENTATIVE', '代表者', 1, true],
    ['ADMIN', '管理者', 2, true],
    ['STAFF', '一般', 3, true],
  ],
  M_職員状態: [
    ['ENROLLED', '在籍', 1, true],
    ['LEFT', '退職', 2, true],
  ],
  M_システムロール: [
    ['OFFICE_ADMIN', '事務局管理者', 1, true],
    ['INDIVIDUAL_MEMBER', '個人会員', 2, true],
    ['BUSINESS_ADMIN', '事業所管理者', 3, true],
    ['BUSINESS_MEMBER', '事業所メンバー', 4, true],
  ],
  M_研修状態: [
    ['DRAFT', '下書き', 1, true],
    ['PUBLISHED', '公開', 2, true],
    ['CANCELLED', '中止', 3, true],
    ['ARCHIVED', 'アーカイブ', 4, true],
    ['OPEN', '受付中（旧）', 90, false],
    ['CLOSED', '受付終了（旧）', 91, false],
  ],
  M_申込状態: [
    ['APPLIED', '申込済', 1, true],
    ['CANCELED', '取消', 2, true],
  ],
  M_会費納入状態: [
    ['PAID', '納入済', 1, true],
    ['UNPAID', '未納', 2, true],
  ],
  M_申込者区分: [
    ['MEMBER', '会員', 1, false],
    ['EXTERNAL', '非会員', 2, false],
  ],
  M_管理者権限: [
    ['MASTER', 'マスター', 1, true],
    ['ADMIN', '管理者', 2, true],
    ['TRAINING_MANAGER', '研修管理者', 3, true],
    ['TRAINING_REGISTRAR', '研修登録者', 4, true],
    ['GENERAL', '一般', 5, true],
  ],
  // v295: 役員管理マスタ初期値
  // ['組織コード','組織名','組織種別','表示順','全役員表示フラグ','有効フラグ','削除フラグ','作成日時','更新日時']
  M_組織マスタ: [
    ['HQ',          '本部',            '本部',  1, true,  true, false, '', ''],
    ['DIRECTORS',   '理事会',          '委員会', 2, true,  true, false, '', ''],
    ['AUDITORS',    '監事会',          '委員会', 3, false, true, false, '', ''],
    ['SECRETARIAT', '事務局',          '事務局', 4, true,  true, false, '', ''],
    ['REGIONAL',    '圏域委員会',      '委員会', 5, false, true, false, '', ''],
    ['PR',          '広報組織化委員会','委員会', 6, false, true, false, '', ''],
    ['TRAINING',    '研修委員会',      '委員会', 7, false, true, false, '', ''],
    ['RESEARCH',    '調査研究委員会',  '委員会', 8, false, true, false, '', ''],
  ],
  // ['役職コード','役職名','組織コード','委員長フラグ','表示順','有効フラグ','削除フラグ','作成日時','更新日時']
  M_役職マスタ: [
    ['CHAIRMAN',          '会長',             'HQ',          false,  1, true, false, '', ''],
    ['VICE_CHAIRMAN',     '副会長',           'HQ',          false,  2, true, false, '', ''],
    ['DIRECTOR',          '理事',             'DIRECTORS',   false,  3, true, false, '', ''],
    ['AUDITOR',           '監事',             'AUDITORS',    false,  4, true, false, '', ''],
    ['SECRETARY_GENERAL', '事務局長',         'SECRETARIAT', false,  5, true, false, '', ''],
    ['SECRETARY',         '事務局員',         'SECRETARIAT', false,  6, true, false, '', ''],
    ['REGIONAL_CHAIR',    '圏域委員長',       'REGIONAL',    true,   7, true, false, '', ''],
    ['REGIONAL_MEMBER',   '圏域委員',         'REGIONAL',    false,  8, true, false, '', ''],
    ['PR_CHAIR',          '広報組織化委員長', 'PR',          true,   9, true, false, '', ''],
    ['PR_MEMBER',         '広報組織会員',     'PR',          false, 10, true, false, '', ''],
    ['TRAINING_CHAIR',    '研修委員長',       'TRAINING',    true,  11, true, false, '', ''],
    ['TRAINING_MEMBER',   '研修委員',         'TRAINING',    false, 12, true, false, '', ''],
    ['RESEARCH_CHAIR',    '調査研究委員長',   'RESEARCH',    true,  13, true, false, '', ''],
    ['RESEARCH_MEMBER',   '調査研究委員',     'RESEARCH',    false, 14, true, false, '', ''],
  ],
  // ['種別コード','種別名','対象区分','表示順','有効フラグ','削除フラグ','作成日時','更新日時']
  M_支払い種別マスタ: [
    ['COMPENSATION', '役員報酬', '両方', 1, true, false, '', ''],
    ['ACTIVITY',     '活動費',   '両方', 2, true, false, '', ''],
    ['HONORARIUM',   '謝礼',     '両方', 3, true, false, '', ''],
    ['TRANSPORT',    '交通費',   '両方', 4, true, false, '', ''],
    ['SUPPLIES',     '消耗品費', '両方', 5, true, false, '', ''],
    ['OTHER',        'その他',   '両方', 6, true, false, '', ''],
  ],
  // ['業務分類コード','業務分類名','組織コード','単価','表示順','有効フラグ','削除フラグ','作成日時','更新日時']
  M_業務分類: [
    ['MEETING_ATTENDANCE', '会議出席', 'HQ', 0, 1, true, false, '', ''],
  ],
  // v360: 研修当日出欠状態
  M_出欠状態: [
    ['UNRECORDED', '未記録', 1, true],
    ['PRESENT', '出席', 2, true],
    ['ABSENT', '欠席', 3, true],
    ['LATE', '遅刻', 4, true],
    ['SAMEDAY_CANCEL', '当日キャンセル', 5, true],
  ],
};

var テーブル定義 = {
  T_会員: [
    '会員ID',
    '会員種別コード',
    '会員状態コード',
    '入会日',
    '退会日',
    '移行日',
    '退会処理日',
    '姓',
    '名',
    'セイ',
    'メイ',
    '代表メールアドレス',
    '携帯電話番号',
    '勤務先名',
    '勤務先郵便番号',
    '勤務先都道府県',
    '勤務先市区町村',
    '勤務先住所',
    '勤務先住所2',
    '勤務先電話番号',
    '勤務先FAX番号',
    '自宅郵便番号',
    '自宅都道府県',
    '自宅市区町村',
    '自宅住所',
    '自宅住所2',
    '発送方法コード',
    '郵送先区分コード',
    '職員数上限',
    '作成日時',
    '更新日時',
    '削除フラグ',
    '介護支援専門員番号',
    '事業所番号',
    'ステータスメモ',
  ],
  T_システム設定: [
    '設定キー',
    '設定値',
    '説明',
    '更新日時',
  ],
  T_事業所職員: [
    '職員ID',
    '会員ID',
    '姓',
    '名',
    'セイ',
    'メイ',
    '氏名',
    'フリガナ',
    'メールアドレス',
    '職員権限コード',
    '職員状態コード',
    '入会日',
    '退会日',
    '介護支援専門員番号',
    'メール配信希望コード',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  T_認証アカウント: [
    '認証ID',
    '認証方式',
    'ログインID',
    'パスワードハッシュ',
    'パスワードソルト',
    'GoogleユーザーID',
    'Googleメール',
    'システムロールコード',
    '会員ID',
    '職員ID',
    '最終ログイン日時',
    'パスワード更新日時',
    'アカウント有効フラグ',
    'ログイン失敗回数',
    'ロック状態',
    'ロック解除予定日時',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  T_ログイン履歴: [
    'ログイン履歴ID',
    '認証ID',
    'ログインID',
    '認証方式',
    'ログイン結果',
    '失敗理由',
    '接続元IP',
    'ユーザーエージェント',
    '実行日時',
  ],
  T_管理者Googleホワイトリスト: [
    'ホワイトリストID',
    'Googleメール',
    '紐付け認証ID',
    '紐付け会員ID',
    '権限コード',
    // docs/246 Phase 1-B: 新 RBAC 用ロールID 列（並行運用）。
    // 移行 APPLY 完了後はこちらが authoritative、権限コード は legacy 後方互換用として保持。
    'ロールID',
    '有効フラグ',
    '変更者メール',
    '変更日時',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  // docs/246 Phase 1-B: メニュー単位カスタムロールの永続化テーブル。
  // 値は scripts/menu-registry.mjs::INITIAL_ROLE_DEFINITIONS を seed として投入。
  T_権限ロール: [
    'ロールID',
    'ロール名',
    '説明',
    '許可メニューJSON',
    '研修編集スコープ',
    '組込フラグ',
    'マスターフラグ',
    '表示順',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  // v376.42: 全メール種別のテンプレート管理（名前付きスナップショット）を集約する単一テーブル。
  // ※このリテラル内コメントに関数名（末尾アンダースコア識別子）を書かないこと。
  //   build pruner が public/member ビルドで unreachable 関数名をコメント誤マッチし、
  //   テーブル定義ごと削除する既知バグ（feedback_build_pruning_bug）の trigger になるため。
  // カテゴリ列で種別を区別し、汎用 CRUD で操作。旧 JSON 保存分はスキーマ初期化時に本テーブルへ移行。
  // runtime のメール本文は従来どおり T_システム設定を使用し、本テーブルは保存/読込専用。
  T_メールテンプレート: [
    'テンプレートID',
    'カテゴリ',
    '名前',
    '件名',
    '本文',
    '既定フラグ',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  T_画面項目権限: [
    '権限定義ID',
    'システムロールコード',
    '画面コード',
    '項目コード',
    '閲覧可',
    '登録可',
    '変更可',
    '削除可',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  T_研修: [
    '研修ID',
    '研修名',
    '開催日',
    '開催終了時刻',
    '定員',
    '申込者数',
    '開催場所',
    '研修状態コード',
    '主催者',
    '法定外研修フラグ',
    '研修概要',
    '研修内容',
    '費用JSON',
    '申込開始日',
    '申込締切日',
    '講師',
    '案内状URL',
    '案内状サムネイルURL',
    '項目設定JSON',
    '登録者メール',
    '作成日時',
    '更新日時',
    '削除フラグ',
    // v376.30: 外部申込フォーム URL（Google フォーム等、任意項目）
    // 末尾追加: normalizeTableColumns_ + writeSheetHeaders_ name-based shift で既存データ保持
    '申込URL',
  ],
  T_研修申込: [
    '申込ID',
    '研修ID',
    '会員ID',
    '職員ID',
    '申込状態コード',
    '申込日時',
    '取消日時',
    '備考',
    '申込者区分コード',
    '申込者ID',
    '作成日時',
    '更新日時',
    '削除フラグ',
    // v360: 2-FK XOR 化 + 出欠管理（末尾追加・schema-shift guard 経由で安全に migrate）
    '外部申込者ID',
    '出欠状態コード',
    '出欠記録日時',
    '出欠記録者メール',
    '事務局メモ',
    // 2026-10-18 BR-21: 公開ポータル申込の会員照合（末尾追加）
    '会員照合結果コード',
    '照合会員ID',
    '照合職員ID',
    '申告介護支援専門員番号',
  ],
  T_外部申込者: [
    '外部申込者ID',
    '氏名',
    'フリガナ',
    'メールアドレス',
    '電話番号',
    '事業所名',
    '同意日時',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  T_年会費納入履歴: [
    '年会費履歴ID',
    '会員ID',
    '対象年度',
    '会費納入状態コード',
    '納入確認日',
    '金額',
    '備考',
    '作成日時',
    '更新日時',
    '削除フラグ',
  ],
  T_年会費更新履歴: [
    '年会費更新履歴ID',
    '年会費履歴ID',
    '会員ID',
    '対象年度',
    '操作種別',
    '更新前JSON',
    '更新後JSON',
    '実行者メール',
    '実行日時',
  ],
  // v194: メール一括送信ログ（append-only。個人メールアドレス・本文は記録しない）
  // v360: 研修ID 列を追加（nullable・研修関連送信時のみ populate）
  T_メール送信ログ: [
    'ログID',
    '送信日時',
    '送信者メール',
    '件名テンプレート',
    '宛先数',
    '成功数',
    'エラー数',
    '送信種別',
    '研修ID',
    '削除フラグ',
  ],
  // v360: メール送信明細（per-recipient detail）— Header-Detail パターン
  T_メール送信明細: [
    '明細ID',
    'ログID',
    '研修ID',
    '受信者区分',
    '受信者ID',
    '受信者メール',
    '送信結果',
    'エラー詳細',
    '作成日時',
    '削除フラグ',
  ],
  // v143: 管理者操作の監査ログ（append-only）
  T_監査ログ: [
    '監査ログID',
    '操作日時',
    '操作者メール',
    '操作種別',
    '対象テーブル',
    '対象レコードID',
    'フィールド名',
    '旧値',
    '新値',
  ],
  // v232: 物理削除ログ（MASTER権限専用。append-only）
  T_削除ログ: [
    'ログID',
    '操作日時',
    '操作者メール',
    '対象会員IDリスト',
    '削除前スナップショットJSON',
  ],
};

// v264: 公開ポータル変更申請テーブル（管理者承認待ちキュー）
// v376.65（案C Phase 1）: 規程・重要事項マスタ。
// 入会申込画面の「事務局からのお願い（重要事項）」と定款リンクの正本。
// 従来はフロント（MEMBERSHIP_NOTICE_HIGHLIGHTS / INCORPORATION_URL）にハードコードされており
// 事務局が改定できなかった。本文の正本はこのテーブル 1 箇所に集約する。
// 区分コード: NOTICE=重要事項カード / REGULATION=規程・定款（外部リンク中心）
// 対象会員種別: ALL / INDIVIDUAL / BUSINESS / SUPPORT（M_会員種別.コード + ALL）
// 版数・施行日は Phase 2（同意記録）で「どの版に同意したか」を指すために使う。
テーブル定義['T_規程'] = [
  '規程ID', '区分コード', 'タイトル', '本文',
  '外部リンクURL', '外部リンク文言', '対象会員種別',
  '版数', '施行日', '表示順', '公開フラグ',
  '更新者メール', '削除フラグ', '作成日時', '更新日時',
];
// 2026-10-25 docs/313: 公開ポータルの案内文の定型文。設定（T_システム設定）には選んだテンプレートID だけを持つ。
// 用途コードは SCREEN_TEXT_TEMPLATE_PURPOSES_。選択中・用途の最後の 1 件は削除できない（サーバーで止める）。
テーブル定義['T_画面文テンプレート'] = [
  'テンプレートID', '用途コード', '名前', '本文', '表示順', '作成日時', '更新日時', '削除フラグ',
];
テーブル定義['T_変更申請'] = [
  '申請ID', '会員ID', '会員種別コード', '申請種別コード', '申請状態コード',
  '申請内容JSON', '連絡先メールアドレス', '申請者表示名', '申請日時',
  '処理日時', '処理者メールアドレス', '処理備考', '作成日時', '更新日時', '削除フラグ',
];
// v335: 同一人物移行・重複修復ログ（append-only）
テーブル定義['T_人物統合ログ'] = [
  'ログID', '処理種別', '介護支援専門員番号',
  '旧会員ID', '旧職員ID', '新会員ID', '新職員ID',
  '結果コード', '詳細JSON', '実行者メール', '実行日時',
  '作成日時', '削除フラグ',
];
// 2026-12-19: 操作記録（操作ID の完了の記録・データ・IF §15・TRD §3.3 W3・docs/340 D1）。
// 本体と同じ一括書き込みで 1 操作 1 行を足し、同じ操作ID の 2 回目は実行せず記録した結果を返す。
// 結果JSON に個人情報を入れない（画面を進めるのに要る ID・件数・状態だけ）。90 日で定期ジョブが物理削除する。
テーブル定義['T_操作記録'] = [
  '操作ID', 'action', '境界', '実行者', '結果JSON', '実行日時',
];
// v295: 役員管理テーブル（5テーブル追加）
// v297: 職員ID追加（事業所職員も役員になれる双方向対応）
// 会員ID（個人・賛助会員）と職員ID（事業所職員）はXOR — どちらか一方のみ non-empty
テーブル定義['T_役員'] = [
  '役員ID', '会員ID', '職員ID', '役職コード', '組織コード',
  '就任日', '退任日', '備考',
  '削除フラグ', '作成日時', '更新日時',
];
テーブル定義['T_振込口座'] = [
  '口座ID', '会員ID', '職員ID',
  '金融機関名', '金融機関コード', '支店名', '支店コード',
  '口座種別', '口座番号', '口座名義カナ', '備考',
  '削除フラグ', '作成日時', '更新日時',
];
// 2026-10-25: 職員ID を末尾に追加（事業所職員の役員にも支払う。受取人は役員本人・operator 決定）。
// 会員ID（個人・賛助会員）と職員ID（事業所職員）はXOR — T_役員・T_振込口座・T_請求 と同じ人物の参照。
テーブル定義['T_支払い'] = [
  '支払いID', '会員ID',
  '支払い日', '支払い方法', '合計金額',
  '振込先口座JSON', '登録者メール', '備考',
  '削除フラグ', '作成日時', '更新日時',
  '職員ID',
];
テーブル定義['T_支払い明細'] = [
  '明細ID', '支払いID', '請求ID',
  '役職コード', '組織コード', '種別コード',
  '金額', '対象期間FROM', '対象期間TO', '摘要',
  '削除フラグ', '作成日時', '更新日時',
];
テーブル定義['T_請求'] = [
  '請求ID', '会員ID', '職員ID', '役職コード', '組織コード', '種別コード',
  '請求種別', '業務分類コード', '単価', '数量',
  '請求金額', '活動日', '活動内容', '添付ファイルURL',
  '請求状態', '却下理由', '承認者メール', '承認日時',
  '削除フラグ', '作成日時', '更新日時',
];
// v309: 管理者共有メモ（申し送りホワイトボード）
テーブル定義['T_共有メモ'] = [
  'キー', '内容', '更新者メール', '更新者名', '更新日時', 'バージョン',
];
// v374.1: 公式 LINE 投稿依頼テーブル（管理者ポータル → LINE 担当者への依頼集約）
// polymorphic association: 対象種別 + 対象ID で将来の連携対象を任意拡張可能（GENERAL / TRAINING / 将来 EVENT 等）
テーブル定義['T_LINE投稿依頼'] = [
  '投稿依頼ID', 'ステータス',
  'テキスト', '研修申込リンク',
  '添付ファイルURL', '添付ファイル種別', '添付ファイル名',
  '対象種別', '対象ID',
  '作成者メール', '作成日時', '更新日時',
  '投稿依頼日時', '投稿日時', '投稿マーク者メール',
  '備考', '削除フラグ',
  // v376.45: 依頼者/投稿者の表示名をデノーマライズ（read 時 lookup 不要）
  '作成者名', '投稿マーク者名',
];

// ── 会員系削除の cascade アーカイブ（docs/249・a1 単一化モデル）───────────────
// v259/v376.36 の T_会員/T_事業所職員 の2本から、会員系13テーブルへ拡張（v376.52）。
// 削除時は live から行を除去し、元テーブルと同スキーマ + サロゲート3列の archive へ「移動」する。
// - アーカイブID: 行個別の一意キー（UUID。Spreadsheet は一意制約を強制できないため冪等性・追跡性用）
// - 削除バッチID: T_削除ログ の ログID。復元は「同一 削除バッチID の全行を戻す」＝会員単位でアトミック
// - アーカイブ日時: 移動時刻 ISO
// 注意: T_ログイン履歴 は archive せず物理 purge（高volume・PII 最小化。docs/249 §4.1）。
var ARCHIVE_SURROGATE_COLUMNS = ['アーカイブID', '削除バッチID', 'アーカイブ日時'];
var ARCHIVE_SOURCE_TABLES = [
  'T_会員', 'T_事業所職員', 'T_認証アカウント', 'T_管理者Googleホワイトリスト',
  'T_研修申込', 'T_年会費納入履歴', 'T_年会費更新履歴', 'T_役員',
  'T_振込口座', 'T_支払い', 'T_支払い明細', 'T_請求', 'T_変更申請',
];
for (var archiveSrcIdx = 0; archiveSrcIdx < ARCHIVE_SOURCE_TABLES.length; archiveSrcIdx += 1) {
  var archiveSrcName = ARCHIVE_SOURCE_TABLES[archiveSrcIdx];
  テーブル定義[archiveSrcName + '_archive'] = テーブル定義[archiveSrcName].slice().concat(ARCHIVE_SURROGATE_COLUMNS);
}

// ─── テストデータの印（2026-10-11・docs/303） ─────────────────────────────
// テストで作る会員・職員・外部申込者は、名前の先頭に★を付け、メールアドレスを
// @example.invalid（RFC 6761 の予約ドメイン。どこにも届かない）にする。
// **両方を満たすものだけ**をテストデータとみなす。片方だけでは消さない
// （実在の会員の名前に★が入っても、メールアドレスが本物なら対象にならない）。
// 判定はこの関数群が正本。作成（scripts/create-test-member.mjs・dryRun）と
// 物理削除（previewTestDataPurge_LOG / executeTestDataPurge_APPLY）が同じものを使う。
var TEST_DATA_NAME_PREFIX = '★';
var TEST_DATA_EMAIL_DOMAIN = '@example.invalid';



// 個人会員・賛助会員は姓、事業所会員は事業所名（T_会員.勤務先名）に印を付ける。
// 事業所会員は入会申込の承認で代表メールアドレスが空になる（連絡先は代表者の職員が持つ）。
// 空のときだけ、代表者の職員のメールアドレスで見る（2026-10-25 の本番確認で、申込から作った★事業所が消せなかった）。



// 承認前の入会申込は会員IDを持たないので、申請者名（氏名・事業所名）と連絡先で判定する。

// 物理削除で、テーブルごとにどう扱うか（ゴミを残さないための分類）。
// テーブル定義に表を足したら、ここにも分類を足す。未分類は test:test-data-purge が落とす。
//   CASCADE  getCascadeMatchers_ の会員・職員の連動。本番の表と *_archive の両方から消す
//   PURGE    表ごとの条件で消す（buildTestDataPurgePlan_ / getTestDataPurgeLogMatchers_）
//   KEEP     消さない
//   NONE     会員・職員・外部申込者と結び付かない
var TEST_DATA_PURGE_TABLE_POLICY = {
  'T_会員': 'CASCADE',
  'T_事業所職員': 'CASCADE',
  'T_認証アカウント': 'CASCADE',
  'T_管理者Googleホワイトリスト': 'CASCADE',
  'T_研修申込': 'CASCADE',          // ＋テストの外部申込者の申込
  'T_年会費納入履歴': 'CASCADE',
  'T_年会費更新履歴': 'CASCADE',
  'T_役員': 'CASCADE',
  'T_振込口座': 'CASCADE',
  'T_支払い': 'CASCADE',
  'T_支払い明細': 'CASCADE',
  'T_請求': 'CASCADE',              // 添付ファイル（Drive）は請求添付フォルダ内のものだけゴミ箱へ
  'T_変更申請': 'CASCADE',          // ＋承認前のテストの入会申込（isTestChangeRequestRow_）
  'T_外部申込者': 'PURGE',          // isTestExternalApplicantRow_
  'T_ログイン履歴': 'PURGE',        // 消す認証アカウントのもの（ログ用スプレッドシート）
  'T_メール送信明細': 'PURGE',      // 受信者が消す会員・職員・外部申込者のもの（ログ用スプレッドシート）
  'T_削除ログ': 'PURGE',            // 対象がすべて消す会員・職員のもの。スナップショットに個人データを持つ
  'T_人物統合ログ': 'PURGE',        // 新旧のIDがすべて消す会員・職員のもの
  'T_監査ログ': 'KEEP',             // 操作の記録。IDだけで個人データを持たない。物理削除そのものもここに残す
  'T_操作記録': 'KEEP',             // 操作ID の完了の記録。ID と状態だけで個人データを持たない。90 日で定期ジョブが消す
  'T_メール送信ログ': 'KEEP',       // 送信のまとまり（件数）だけ。宛先は明細側にある
  'T_研修': 'NONE',
  'T_システム設定': 'NONE',
  'T_権限ロール': 'NONE',
  'T_メールテンプレート': 'NONE',
  'T_画面項目権限': 'NONE',
  'T_規程': 'NONE',
  'T_画面文テンプレート': 'NONE',
  'T_共有メモ': 'NONE',
  'T_LINE投稿依頼': 'NONE',
};

var 入力規則定義 = [
  ['T_会員', '会員種別コード', 'M_会員種別'],
  ['T_会員', '会員状態コード', 'M_会員状態'],
  ['T_会員', '発送方法コード', 'M_発送方法'],
  ['T_会員', '郵送先区分コード', 'M_郵送先区分'],
  ['T_事業所職員', '職員権限コード', 'M_職員権限'],
  ['T_事業所職員', '職員状態コード', 'M_職員状態'],
  ['T_認証アカウント', 'システムロールコード', 'M_システムロール'],
  ['T_研修', '研修状態コード', 'M_研修状態'],
  ['T_研修申込', '申込状態コード', 'M_申込状態'],
  ['T_研修申込', '申込者区分コード', 'M_申込者区分'],
  ['T_年会費納入履歴', '会費納入状態コード', 'M_会費納入状態'],
  ['T_画面項目権限', 'システムロールコード', 'M_システムロール'],
  ['T_管理者Googleホワイトリスト', '権限コード', 'M_管理者権限'],
  // v295: 役員管理FK検証
  ['T_役員',       '役職コード', 'M_役職マスタ'],
  ['T_役員',       '組織コード', 'M_組織マスタ'],
  ['T_支払い明細', '種別コード', 'M_支払い種別マスタ'],
  ['T_支払い明細', '組織コード', 'M_組織マスタ'],
  ['T_請求',       '種別コード', 'M_支払い種別マスタ'],
  ['T_請求',       '業務分類コード', 'M_業務分類'],
  ['T_請求',       '組織コード', 'M_組織マスタ'],
  // 2026-10-02: マスタを参照しているのに宣言が漏れていた分（docs/294 §2-6）。
  // 入力規則は人がシートを直接編集するときにしか効かない（setValues は素通りする）。
  // 実効的な検証は isKnownMasterCode_ 側で行い、ここは手編集に対する保険として足す。
  ['T_研修申込',   '出欠状態コード', 'M_出欠状態'],
  ['T_請求',       '役職コード', 'M_役職マスタ'],
  ['T_支払い明細', '役職コード', 'M_役職マスタ'],
  ['M_役職マスタ', '組織コード', 'M_組織マスタ'],
  ['M_業務分類',   '組織コード', 'M_組織マスタ'],
];

var DEMO_TRANSFER_ACCOUNT = {
  bankName: 'ゆうちょ銀行',
  branchName: '四〇八支店',
  accountType: '普通',
  accountNumber: '1234567',
  accountName: 'ヒラカタシカイゴシエンセンモンインレンラクキョウギカイ',
  note: '振込手数料は会員様負担でお願いします。',
};

// ── 研修案内PDF サムネイル バッチ生成（時間ベーストリガーで定期実行）──────────

// 開けなかったときに待つ時間（ミリ秒）。要素の数がやり直しの回数（TRD §1.8.1 D2）
var DB_OPEN_RETRY_WAITS_MS_ = [500, 1500];

// DB を開く（TRD §1.8.1）。名前は経緯で残す（D4）: **DB は作らない**。作るのは人が実行する保守ツールだけ。
// 開く ID は DB_SPREADSHEET_ID_FIXED の 1 つ（D1）。プロパティ DB_SPREADSHEET_ID は読まない・書かない。
// 2026-12-21 本番障害: 以前はプロパティ → 固定 ID の両方が一瞬開けないと新しい空の表を作って以後そちらを使い、
// 管理者全員がホワイトリスト未登録で締め出された。
function getOrCreateDatabase_() {
  var id = DB_SPREADSHEET_ID_FIXED;
  if (!id) {
    // E1（TRD §1.8）: 本番でないプロジェクトで上書きが無い・本番 DB を指している
    throw new Error('本番でないプロジェクトの DB が設定されていません。スクリプトプロパティ DB_SPREADSHEET_ID_OVERRIDE に'
      + 'ステージングの DB を設定してください（本番 DB は指定できません・docs/334 §10）。');
  }
  var lastError = null;
  for (var attempt = 0; attempt <= DB_OPEN_RETRY_WAITS_MS_.length; attempt += 1) {
    if (attempt > 0) Utilities.sleep(DB_OPEN_RETRY_WAITS_MS_[attempt - 1]);
    try {
      return SpreadsheetApp.openById(id);
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error('DB を開けません（ID ' + id + '・' + (DB_OPEN_RETRY_WAITS_MS_.length + 1) + ' 回試しました）。'
    + '新しい DB は作りません。DB の場所と共有の設定を確かめてください: '
    + (lastError && lastError.message ? lastError.message : String(lastError)));
}

/**
 * v259: ログスプレッドシートを返す。
 * Script Properties に LOG_SPREADSHEET_ID が設定されていればそちらを返す。
 * 未設定またはアクセス失敗時はメインDBにフォールバック（移行前・設定前は既存動作を維持）。
 */
function getLogSs_() {
  var id = PropertiesService.getScriptProperties().getProperty('LOG_SPREADSHEET_ID');
  if (!id) return getOrCreateDatabase_();
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    Logger.log('getLogSs_: ログSSへのアクセス失敗。メインDBにフォールバック: ' + e.message);
    return getOrCreateDatabase_();
  }
}

/**
 * 初期化順序の不変条件 (v342, docs/204 再発防止):
 *   1. createMasterSheets_ は writeSheetHeaders_ の name-based shift により、
 *      master sheet の列追加でデータ列が残存していても安全に migrate される。
 *   2. ensureTableSheetsExist_ は欠落シートのみ追加。既存シートのヘッダーは触らない。
 *   3. normalizeTableColumns_ が各 T_* テーブルの name-based shift を実施する。
 *   4. auditDeleteFlagColumns_ は migration 後の sanity check (read-only) であり、
 *      schema-drift の取りこぼしを Logger.log で警告する。
 * createTableSheets_ は v340 以降 initializeSchema_ から外している。既存シートの
 * ヘッダー上書きより前に name-based migration を走らせる目的。
 */
// 2026-10-25: 数字だけの文字列を入れる列は、書式を「書式なしテキスト」にする。
// 書式の無いセルへ '0005' を書くと、シートが数値の 5 に変える（振込口座の金融機関コード・口座番号、
// 0 始まりの電話番号）。書き込みの経路は多い（appendRowsByHeaders_・行ごとの setValues）ので、列の書式で守る。
// アーカイブ（*_archive）も同じ列を持つ。足すときは audit:db-model が「〜番号」などの列の漏れを落とす。
var TEXT_FORMAT_COLUMNS_ = {
  'T_会員': ['携帯電話番号', '勤務先郵便番号', '勤務先電話番号', '勤務先FAX番号', '自宅郵便番号', '介護支援専門員番号', '事業所番号'],
  'T_事業所職員': ['介護支援専門員番号'],
  'T_認証アカウント': ['ログインID'],
  'T_研修申込': ['申告介護支援専門員番号'],
  'T_外部申込者': ['電話番号'],
  'T_人物統合ログ': ['介護支援専門員番号'],
  'T_振込口座': ['金融機関コード', '支店コード', '口座番号'],
};

// 既に数値になっていたセルは、同じ数字の文字列になる（27012345 → '27012345'。リハーサルで確かめる。
// 消えた先頭の 0 は戻らない）。新しく書く値は 0 始まりのまま残る。
function applyTextColumnFormats_(ss) {
  Object.keys(TEXT_FORMAT_COLUMNS_).forEach(function(tableName) {
    [tableName, tableName + '_archive'].forEach(function(sheetName) {
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet || sheet.getLastColumn() < 1) return;
      var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) { return String(h); });
      TEXT_FORMAT_COLUMNS_[tableName].forEach(function(column) {
        var index = headers.indexOf(column);
        if (index >= 0) sheet.getRange(1, index + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
      });
    });
  });
}

function initializeSchema_(ss) {
  // v376.31: 各 step を try/catch + Logger.log で計装。
  //   - "critical" step（migration / 列追加 / seed）はエラーを伝播してロールバック (markSchemaInitialized_ 未到達)
  //   - "post" step（validation 適用 / 保護 / cleanup / audit）はログのみで続行
  //     → 後処理ステップの軽微なエラーで毎リクエスト再初期化ループに陥る v376.30 の事象を回避
  //   - 計装サマリは Logger に「[initializeSchema_] passed N / failed M (post: K)」で出力
  var passed = 0;
  var critFailed = [];
  var postFailed = [];

  function critical(label, fn) {
    try { fn(); passed += 1; } catch (e) {
      critFailed.push({ step: label, error: e && e.message ? e.message : String(e) });
      Logger.log('[initializeSchema_][CRITICAL FAIL] ' + label + ': ' + (e && e.message ? e.message : String(e)));
      throw e; // 伝播してロールバック
    }
  }
  function post(label, fn) {
    try { fn(); passed += 1; } catch (e) {
      postFailed.push({ step: label, error: e && e.message ? e.message : String(e) });
      Logger.log('[initializeSchema_][POST FAIL] ' + label + ': ' + (e && e.message ? e.message : String(e)));
      // post-step は伝播しない（処理続行）
    }
  }

  // ── critical: スキーマ整備 ───────────────────────────
  critical('createMasterSheets_',                 function() { createMasterSheets_(ss); });
  critical('ensureMemberTypeAnnualFeeAmounts_',   function() { ensureMemberTypeAnnualFeeAmounts_(ss); });
  critical('ensureTableSheetsExist_',             function() { ensureTableSheetsExist_(ss); });
  critical('normalize T_会員',                    function() { normalizeTableColumns_(ss, 'T_会員'); });
  critical('normalize T_事業所職員',              function() { normalizeTableColumns_(ss, 'T_事業所職員'); });
  critical('normalize T_研修',                    function() { normalizeTableColumns_(ss, 'T_研修'); });
  critical('normalize T_年会費納入履歴',          function() { normalizeTableColumns_(ss, 'T_年会費納入履歴'); });
  critical('normalize T_年会費更新履歴',          function() { normalizeTableColumns_(ss, 'T_年会費更新履歴'); });
  critical('normalize T_管理者Googleホワイトリスト', function() { normalizeTableColumns_(ss, 'T_管理者Googleホワイトリスト'); });
  // docs/246 Phase 1-B: メニュー単位カスタムロール RBAC
  critical('normalize T_権限ロール',              function() { normalizeTableColumns_(ss, 'T_権限ロール'); });
  critical('seedInitialPermissionRoles_',         function() { seedInitialPermissionRoles_(ss); });
  // v376.42: 全メール種別テンプレート管理テーブル + 旧 credential JSON の移行
  critical('normalize T_メールテンプレート',      function() { normalizeTableColumns_(ss, 'T_メールテンプレート'); });
  critical('migrateCredentialTemplatesToTable_',  function() { migrateCredentialTemplatesToTable_(ss); });
  // v376.45: 公式LINE投稿依頼に 作成者名/投稿マーク者名 列を追加（name-based shift で既存行保持）
  critical('normalize T_LINE投稿依頼',            function() { normalizeTableColumns_(ss, 'T_LINE投稿依頼'); });
  // v376.65（案C Phase 1）: 規程・重要事項マスタ。初回のみ現行のハードコード文面を移行 seed する。
  critical('normalize T_規程',                    function() { normalizeTableColumns_(ss, 'T_規程'); });
  critical('seedRegulationsIfEmpty_',             function() { seedRegulationsIfEmpty_(ss); });
  critical('normalize T_認証アカウント',          function() { normalizeTableColumns_(ss, 'T_認証アカウント'); });
  critical('normalize T_ログイン履歴',            function() { normalizeTableColumns_(ss, 'T_ログイン履歴'); });
  critical('normalize T_研修申込',                function() { normalizeTableColumns_(ss, 'T_研修申込'); });
  critical('normalize T_監査ログ',                function() { normalizeTableColumns_(ss, 'T_監査ログ'); });
  // v376.52: cascade アーカイブ13本（docs/249）。ARCHIVE_SOURCE_TABLES を単一情報源にループ整備
  critical('normalize *_archive (13)',            function() {
    for (var ai = 0; ai < ARCHIVE_SOURCE_TABLES.length; ai += 1) {
      normalizeTableColumns_(ss, ARCHIVE_SOURCE_TABLES[ai] + '_archive');
    }
  });
  critical('normalize T_変更申請',                function() { normalizeTableColumns_(ss, 'T_変更申請'); });
  critical('normalize T_人物統合ログ',            function() { normalizeTableColumns_(ss, 'T_人物統合ログ'); });
  critical('normalize T_操作記録',                function() { normalizeTableColumns_(ss, 'T_操作記録'); });
  critical('normalize T_役員',                    function() { normalizeTableColumns_(ss, 'T_役員'); });
  critical('normalize T_振込口座',                function() { normalizeTableColumns_(ss, 'T_振込口座'); });
  critical('normalize T_支払い',                  function() { normalizeTableColumns_(ss, 'T_支払い'); });
  critical('normalize T_支払い明細',              function() { normalizeTableColumns_(ss, 'T_支払い明細'); });
  critical('normalize T_請求',                    function() { normalizeTableColumns_(ss, 'T_請求'); });
  critical('ensureSystemSettingsRows_',           function() { ensureSystemSettingsRows_(ss); });
  // 2026-10-25 docs/313: 案内文の定型文。設定行がそろってから、今の表示と同じ文面を移す
  critical('normalize T_画面文テンプレート',      function() { normalizeTableColumns_(ss, 'T_画面文テンプレート'); });
  critical('seedScreenTextTemplates_',            function() { seedScreenTextTemplates_(ss); });
  critical('seedPermissionMatrixIfNeeded_',       function() { seedPermissionMatrixIfNeeded_(ss); });

  // ── post: 補助処理（失敗してもスキーマ整合は保たれるためログのみで続行）─────
  post('applyDataValidationRules_',              function() { applyDataValidationRules_(ss); });
  post('applyTextColumnFormats_',                function() { applyTextColumnFormats_(ss); });
  post('protectHeaderRows_',                     function() { protectHeaderRows_(ss); });
  post('cleanupNonSchemaSheets_',                function() { cleanupNonSchemaSheets_(ss); });
  post('backfillBusinessStaffNameColumns_',      function() { backfillBusinessStaffNameColumns_(ss); });
  post('auditDeleteFlagColumns_',                function() { auditDeleteFlagColumns_(ss); });
  // マスタの初期値・列の整備を書いたかもしれないので、選択肢のキャッシュを捨てる
  post('invalidateMasterOptionsCache_',          function() { invalidateMasterOptionsCache_(); });

  Logger.log('[initializeSchema_] passed=' + passed + ' criticalFailed=' + critFailed.length + ' postFailed=' + postFailed.length +
    (postFailed.length > 0 ? ' (post detail: ' + JSON.stringify(postFailed) + ')' : ''));
}

/**
 * v342: 削除フラグ列の sanity check (docs/204 再発防止 §3)。
 * schema-shift が writeSheetHeaders_ で取りこぼされた場合、削除フラグ列に
 * boolean 以外の文字列（介護支援専門員番号など）が混入する事象が発生する。
 * 全 T_* テーブルを走査し、true/false/空 以外の値があれば Logger に警告。
 */
function auditDeleteFlagColumns_(ss) {
  var tableNames = Object.keys(テーブル定義);
  var warnings = [];
  for (var i = 0; i < tableNames.length; i += 1) {
    var tableName = tableNames[i];
    var headers = テーブル定義[tableName];
    var deleteFlagIndex = headers.indexOf('削除フラグ');
    if (deleteFlagIndex < 0) continue;
    var sheet = ss.getSheetByName(tableName);
    if (!sheet) continue;
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) continue;
    var values = sheet.getRange(2, deleteFlagIndex + 1, lastRow - 1, 1).getValues();
    var badCount = 0;
    var firstBadRow = -1;
    var firstBadValue = '';
    for (var r = 0; r < values.length; r += 1) {
      var v = values[r][0];
      if (v === '' || v === null || v === true || v === false) continue;
      var s = String(v);
      if (s === 'TRUE' || s === 'FALSE' || s === 'true' || s === 'false') continue;
      badCount += 1;
      if (firstBadRow < 0) {
        firstBadRow = r + 2;
        firstBadValue = s.substring(0, 40);
      }
    }
    if (badCount > 0) {
      warnings.push(tableName + ': ' + badCount + ' rows with non-boolean 削除フラグ (first row=' + firstBadRow + ', value="' + firstBadValue + '")');
    }
  }
  if (warnings.length > 0) {
    Logger.log('auditDeleteFlagColumns_: schema-drift suspected. ' + warnings.join(' | '));
  }
}

// 2026-10-19 docs/307 S18: 列の整え方を決める（シートには触らない）。
//   same    … 定義と同じ。何もしない
//   append  … 今の列が定義の先頭と同じで、末尾に足すだけ。見出しのセルを書き足す（行・書式・入力規則に触らない）
//   rebuild … 並べ替えが要る。消える列は無い
//   blocked … 定義に無い列・名前の重なった列・見出しの無い列にデータがある。消さずに止める
// columnHasData[i] は今の i 列目に（見出しを除いて）値が 1 つでもあるか。
function planTableColumnNormalization_(currentHeaders, targetHeaders, columnHasData) {
  var current = [];
  for (var i = 0; i < currentHeaders.length; i += 1) current.push(String(currentHeaders[i] == null ? '' : currentHeaders[i]));
  // 末尾の、見出しもデータも無い列は数えない（getLastColumn が書式だけの列を含むことがある）
  while (current.length > 0 && current[current.length - 1] === '' && !(columnHasData && columnHasData[current.length - 1])) {
    current.pop();
  }
  var target = [];
  var targetSet = {};
  for (var t = 0; t < targetHeaders.length; t += 1) {
    target.push(String(targetHeaders[t]));
    targetSet[String(targetHeaders[t])] = true;
  }

  var dropped = [];
  var seen = {};
  for (var c = 0; c < current.length; c += 1) {
    var name = current[c];
    var hasData = !!(columnHasData && columnHasData[c]);
    if (name === '') {
      if (hasData) dropped.push('（見出しなし・' + (c + 1) + '列目）');
      continue;
    }
    if (seen[name]) { dropped.push(name + '（重複・' + (c + 1) + '列目）'); continue; }
    seen[name] = true;
    if (!targetSet[name]) dropped.push(name);
  }
  var added = [];
  for (var a = 0; a < target.length; a += 1) {
    if (!seen[target[a]]) added.push(target[a]);
  }
  if (dropped.length > 0) return { mode: 'blocked', added: added, dropped: dropped };

  var isPrefix = current.length <= target.length;
  for (var p = 0; isPrefix && p < current.length; p += 1) {
    if (current[p] !== target[p]) isPrefix = false;
  }
  if (isPrefix && current.length === target.length) return { mode: 'same', added: [], dropped: [] };
  if (isPrefix) return { mode: 'append', added: target.slice(current.length), dropped: [] };
  return { mode: 'rebuild', added: added, dropped: [] };
}

function normalizeTableColumns_(ss, tableName) {
  var targetHeaders = テーブル定義[tableName];
  if (!targetHeaders || targetHeaders.length === 0) return { mode: 'same', added: [], dropped: [] };

  var sheet = ss.getSheetByName(tableName);
  if (!sheet) return { mode: 'same', added: [], dropped: [] };
  var lastCol = Math.max(1, sheet.getLastColumn());
  var currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  var oldRows = [];
  if (sheet.getLastRow() > 1) {
    oldRows = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getValues();
  }
  var columnHasData = [];
  for (var ch = 0; ch < lastCol; ch += 1) {
    var has = false;
    for (var rr = 0; rr < oldRows.length && !has; rr += 1) {
      var cell = oldRows[rr][ch];
      if (cell !== '' && cell !== null && cell !== undefined) has = true;
    }
    columnHasData.push(has);
  }

  var plan = planTableColumnNormalization_(currentHeaders, targetHeaders, columnHasData);
  if (plan.mode === 'same') return plan;
  if (plan.mode === 'blocked') {
    // 消さずに止める。critical step なので initializeSchema_ ごと止まり、初期化済みの印も付かない
    Logger.log('[normalizeTableColumns_][BLOCKED] ' + tableName + ' dropped=' + JSON.stringify(plan.dropped));
    throw new Error('スキーマ整備を止めました: ' + tableName + ' の列 ' + plan.dropped.join('・') +
      ' は定義に無いため、データを消さずに止めました。列名を定義へ足すか、データを移してから列を外してください。');
  }
  if (plan.mode === 'append') {
    var startCol = targetHeaders.length - plan.added.length + 1;
    if (sheet.getMaxColumns() < targetHeaders.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), targetHeaders.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, startCol, 1, plan.added.length).setValues([plan.added]);
    Logger.log('[normalizeTableColumns_][APPEND] ' + tableName + ' added=' + JSON.stringify(plan.added));
    return plan;
  }

  var oldHeaderIndex = {};
  for (var h = 0; h < currentHeaders.length; h += 1) {
    var headerKey = String(currentHeaders[h] || '');
    if (headerKey && oldHeaderIndex[headerKey] == null) oldHeaderIndex[headerKey] = h;
  }

  var tempName = '__TMP_' + tableName + '_' + Utilities.getUuid().substring(0, 8);
  var tempSheet = ss.insertSheet(tempName);
  tempSheet.getRange(1, 1, 1, targetHeaders.length).setValues([targetHeaders]);

  if (oldRows.length > 0) {
    var mapRow = function(row, fill) {
      return targetHeaders.map(function(header) {
        var idx = oldHeaderIndex[String(header || '')];
        return idx == null ? fill : row[idx];
      });
    };
    // 書式を先に移す。書式の無いセルへ文字列を書くと '0123' が数値 123 になる
    var oldFormats = sheet.getRange(2, 1, oldRows.length, lastCol).getNumberFormats();
    var dataRange = tempSheet.getRange(2, 1, oldRows.length, targetHeaders.length);
    dataRange.setNumberFormats(oldFormats.map(function(row) { return mapRow(row, 'General'); }));
    dataRange.setValues(oldRows.map(function(row) { return mapRow(row, ''); }));
  }
  Logger.log('[normalizeTableColumns_][REBUILD] ' + tableName + ' added=' + JSON.stringify(plan.added));

  var oldIndex = sheet.getIndex();
  ss.deleteSheet(sheet);
  tempSheet.setName(tableName);
  ss.setActiveSheet(tempSheet);
  ss.moveActiveSheet(oldIndex);
  return plan;
}

function markSchemaInitialized_() {
  var props = PropertiesService.getScriptProperties();
  props.setProperty(SCHEMA_INITIALIZED_KEY, 'true');
  props.setProperty(SCHEMA_INITIALIZED_VERSION_KEY, DB_SCHEMA_VERSION);
}

var _schemaChecked = false; // v150: インメモリフラグで同一実行コンテキスト内の重複PropertiesService呼び出しをスキップ
function initializeSchemaIfNeeded_(ss) {
  if (_schemaChecked) return;
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(SCHEMA_INITIALIZED_KEY) === 'true' &&
      props.getProperty(SCHEMA_INITIALIZED_VERSION_KEY) === DB_SCHEMA_VERSION) {
    _schemaChecked = true;
    return;
  }

  var lock = LockService.getScriptLock();
  lock.tryLock(5000);
  try {
    if (props.getProperty(SCHEMA_INITIALIZED_KEY) === 'true' &&
        props.getProperty(SCHEMA_INITIALIZED_VERSION_KEY) === DB_SCHEMA_VERSION) {
      return;
    }
    var targetSs = ss || getOrCreateDatabase_();
    initializeSchema_(targetSs);
    markSchemaInitialized_();
    _schemaChecked = true;
  } finally {
    lock.releaseLock();
  }
}

function seedPermissionMatrixIfNeeded_(ss) {
  var sheet = ss.getSheetByName('T_画面項目権限');
  if (!sheet || sheet.getLastRow() > 1) {
    return;
  }
  var now = new Date().toISOString();
  var rows = [
    // 事業所管理者
    ['P001', 'BUSINESS_ADMIN', '会員マイページ', '会員基本情報', true, false, true, false, now, now, false],
    ['P002', 'BUSINESS_ADMIN', '会員マイページ', '事業所職員一覧', true, true, true, true, now, now, false],
    ['P003', 'BUSINESS_ADMIN', '会員マイページ', '発送通信設定', true, false, true, false, now, now, false],
    ['P004', 'BUSINESS_ADMIN', '会員マイページ', '研修申込', true, true, true, true, now, now, false],
    // 事業所メンバー
    ['P101', 'BUSINESS_MEMBER', '会員マイページ', '会員基本情報', true, false, false, false, now, now, false],
    ['P102', 'BUSINESS_MEMBER', '会員マイページ', '事業所職員一覧', true, false, false, false, now, now, false],
    ['P103', 'BUSINESS_MEMBER', '会員マイページ', '発送通信設定', true, false, false, false, now, now, false],
    ['P104', 'BUSINESS_MEMBER', '会員マイページ', '研修申込', true, true, true, false, now, now, false],
    // 個人会員
    ['P201', 'INDIVIDUAL_MEMBER', '会員マイページ', '会員基本情報', true, false, true, false, now, now, false],
    ['P202', 'INDIVIDUAL_MEMBER', '会員マイページ', '発送通信設定', true, false, true, false, now, now, false],
    ['P203', 'INDIVIDUAL_MEMBER', '会員マイページ', '研修申込', true, true, true, false, now, now, false],
    // 事務局管理者
    ['P901', 'OFFICE_ADMIN', '管理画面', '全機能', true, true, true, true, now, now, false],
  ];
  sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
}

function createMasterSheets_(ss) {
  var masterNames = Object.keys(マスタ定義);
  for (var i = 0; i < masterNames.length; i += 1) {
    var sheetName = masterNames[i];
    var headers = マスタ定義[sheetName];
    var rows = マスタ初期値[sheetName] || [];
    var sheet = getOrCreateSheet_(ss, sheetName);
    writeSheetHeaders_(sheet, headers);
    writeMasterRows_(sheet, rows);
  }
}

// v376.64: 年会費金額は設定画面（会費設定）から変更できる運用値になったため、
// スキーマ初期化では「未設定（空欄・非数値・0以下）のときだけ既定値を補完」する。
// 以前は毎回 3000/8000/5000 で上書きしていたため、管理者が変更しても次回ログインの
// initializeSchema_ で元に戻ってしまう（設定として成立しない）。
function ensureMemberTypeAnnualFeeAmounts_(ss) {
  var sheet = ss.getSheetByName('M_会員種別');
  if (!sheet || sheet.getLastRow() < 2) return;
  var cols = buildColumnIndex_(sheet);
  requireColumns_(cols, ['コード', '年会費金額']);
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  var changed = false;
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    var code = String(row[cols['コード']] || '');
    if (!Object.prototype.hasOwnProperty.call(MEMBER_TYPE_ANNUAL_FEE_DEFAULTS, code)) continue;
    // 空欄（未設定）と 0 円（会費無料として設定済み）を区別する。
    // Number('') は 0 になるため、生値が空かどうかを先に見る。
    var rawAmount = row[cols['年会費金額']];
    var isBlank = rawAmount === '' || rawAmount === null || rawAmount === undefined;
    var current = Number(rawAmount);
    if (!isBlank && isFinite(current) && current >= 0) continue; // 設定済みの金額は尊重する
    row[cols['年会費金額']] = Number(MEMBER_TYPE_ANNUAL_FEE_DEFAULTS[code]);
    changed = true;
  }
  if (changed) {
    sheet.getRange(2, 1, rows.length, sheet.getLastColumn()).setValues(rows);
    invalidateMasterOptionsCache_();
  }
}

// 会員種別ごとの年会費を M_会員種別 に書き込む（設定画面「会費設定」から呼ばれる）。
// 正本は M_会員種別.年会費金額 の 1 箇所のみ（年会費請求・メール差し込みも同じ列を読む）。



function ensureTableSheetsExist_(ss) {
  var tableNames = Object.keys(テーブル定義);
  for (var i = 0; i < tableNames.length; i += 1) {
    var tableName = tableNames[i];
    var existing = ss.getSheetByName(tableName);
    if (existing) {
      // v376.44: 既存だがヘッダー欠落（列数0）のシートを自己修復する。
      // getOrCreateSheet_ 等でヘッダー無しに作られたシートが永久に壊れたまま残るのを防ぐ。
      if (existing.getLastColumn() < 1) {
        writeSheetHeaders_(existing, テーブル定義[tableName]);
      }
      continue;
    }
    var sheet = ss.insertSheet(tableName);
    writeSheetHeaders_(sheet, テーブル定義[tableName]);
  }
}

function ensureSystemSettingsRows_(ss) {
  var now = new Date().toISOString();
  var sheet = ss.getSheetByName('T_システム設定');
  if (!sheet) return;

  var existing = getRowsAsObjects_(ss, 'T_システム設定');
  var byKey = {};
  for (var i = 0; i < existing.length; i += 1) {
    var key = String(existing[i]['設定キー'] || '');
    if (key) byKey[key] = existing[i];
  }

  var scriptProperties = PropertiesService.getScriptProperties();
  var defaultLimit = Number(scriptProperties.getProperty(DEFAULT_BUSINESS_STAFF_LIMIT_KEY) || 10);
  var historyLookback = Number(scriptProperties.getProperty(TRAINING_HISTORY_LOOKBACK_MONTHS_KEY) || 18);
  var defaultAnnualFeeGuidance = '年会費が未納の場合は、下記の振込先をご確認のうえお手続きください。\n振込名義は会員番号と氏名を記載してください。';
  var defaultAnnualFeeTransferAccount = JSON.stringify(DEMO_TRANSFER_ACCOUNT);
  if (!isFinite(defaultLimit) || defaultLimit < 1) defaultLimit = 10;
  if (!isFinite(historyLookback) || historyLookback < 1) historyLookback = 18;

  if (!byKey['DEFAULT_BUSINESS_STAFF_LIMIT']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'DEFAULT_BUSINESS_STAFF_LIMIT',
      設定値: String(Math.floor(defaultLimit)),
      説明: '事業所会員メンバー上限（全体デフォルト）',
      更新日時: now,
    }]);
  }

  if (!byKey['DB_SCHEMA_VERSION']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'DB_SCHEMA_VERSION',
      設定値: DB_SCHEMA_VERSION,
      説明: 'DBスキーマバージョン',
      更新日時: now,
    }]);
  }

  if (!byKey['TRAINING_HISTORY_LOOKBACK_MONTHS']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'TRAINING_HISTORY_LOOKBACK_MONTHS',
      設定値: String(Math.floor(historyLookback)),
      説明: '研修履歴の表示期間（月）',
      更新日時: now,
    }]);
  }

  if (!byKey['ANNUAL_FEE_PAYMENT_GUIDANCE']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'ANNUAL_FEE_PAYMENT_GUIDANCE',
      設定値: defaultAnnualFeeGuidance,
      説明: '年会費未納時の会員向け納入案内',
      更新日時: now,
    }]);
  }

  if (!byKey['ANNUAL_FEE_TRANSFER_ACCOUNT']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'ANNUAL_FEE_TRANSFER_ACCOUNT',
      設定値: defaultAnnualFeeTransferAccount,
      説明: '年会費未納時の共通振込先',
      更新日時: now,
    }]);
  }
  // v194: PDF名簿出力 & 一括メール設定
  // v373.7 (S5 Phase 2): ROSTER_TEMPLATE_SS_ID / REMINDER_TEMPLATE_SS_ID の seed 撤去（旧 RosterExport 関連）
  if (!byKey['BULK_MAIL_AUTO_ATTACH_FOLDER_ID']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'BULK_MAIL_AUTO_ATTACH_FOLDER_ID',
      設定値: '',
      説明: '一括メール個別自動添付DriveフォルダID',
      更新日時: now,
    }]);
  }
  if (!byKey['EMAIL_LOG_VIEWER_ROLE']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'EMAIL_LOG_VIEWER_ROLE',
      設定値: 'MASTER',
      説明: 'メール送信ログ閲覧権限（MASTER / MASTER,ADMIN）',
      更新日時: now,
    }]);
  }
  var publicPortalTextSettings = [
    { key: 'PUBLIC_PORTAL_HERO_BADGE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.heroBadgeEnabled ? 'true' : 'false', desc: '公開ポータル：トップ補助ラベルを表示するか' },
    { key: 'PUBLIC_PORTAL_HERO_BADGE_LABEL', value: PUBLIC_PORTAL_DEFAULTS.heroBadgeLabel, desc: '公開ポータル：トップ補助ラベル文言' },
    { key: 'PUBLIC_PORTAL_PRIVACY_POLICY_URL', value: PUBLIC_PORTAL_DEFAULTS.privacyPolicyUrl, desc: '公開ポータル：プライバシーポリシーの掲載先URL（空ならリンクを出さない）' },
    { key: 'PUBLIC_PORTAL_HERO_TITLE', value: PUBLIC_PORTAL_DEFAULTS.heroTitle, desc: '公開ポータル：トップ見出し' },
    { key: 'PUBLIC_PORTAL_HERO_DESCRIPTION_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.heroDescriptionEnabled ? 'true' : 'false', desc: '公開ポータル：トップ説明文を表示するか' },
    { key: 'PUBLIC_PORTAL_HERO_DESCRIPTION', value: PUBLIC_PORTAL_DEFAULTS.heroDescription, desc: '公開ポータル：トップ説明文' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_BADGE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.membershipBadgeEnabled ? 'true' : 'false', desc: '公開ポータル：入会カード補助ラベルを表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_BADGE_LABEL', value: PUBLIC_PORTAL_DEFAULTS.membershipBadgeLabel, desc: '公開ポータル：入会カード補助ラベル文言' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_TITLE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.membershipTitleEnabled ? 'true' : 'false', desc: '公開ポータル：入会カード見出しを表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_TITLE', value: PUBLIC_PORTAL_DEFAULTS.membershipTitle, desc: '公開ポータル：入会カード見出し' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_DESCRIPTION_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.membershipDescriptionEnabled ? 'true' : 'false', desc: '公開ポータル：入会カード説明文を表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_DESCRIPTION', value: PUBLIC_PORTAL_DEFAULTS.membershipDescription, desc: '公開ポータル：入会カード説明文' },
    { key: 'PUBLIC_PORTAL_MEMBERSHIP_CTA_LABEL', value: PUBLIC_PORTAL_DEFAULTS.membershipCtaLabel, desc: '公開ポータル：入会カードボタン文言' },
    { key: 'PUBLIC_PORTAL_COMPLETION_GUIDANCE_VISIBLE', value: PUBLIC_PORTAL_DEFAULTS.completionGuidanceVisible ? 'true' : 'false', desc: '公開ポータル：入会完了画面の今後のご案内ブロックを表示するか' },
    // 2026-10-25 docs/313: 案内文の本文 4 つと旧い補完 2 つは定型文（T_画面文テンプレート）へ移した。seedScreenTextTemplates_ が入れる
    { key: 'PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_BLOCK_VISIBLE', value: PUBLIC_PORTAL_DEFAULTS.completionLoginInfoBlockVisible ? 'true' : 'false', desc: '公開ポータル：入会完了画面のログイン情報ブロックを表示するか' },
    { key: 'PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_VISIBLE', value: PUBLIC_PORTAL_DEFAULTS.completionLoginInfoVisible ? 'true' : 'false', desc: '公開ポータル：入会完了画面のログイン情報を表示するか' },
    { key: 'PUBLIC_PORTAL_TRAINING_BADGE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.trainingBadgeEnabled ? 'true' : 'false', desc: '公開ポータル：研修カード補助ラベルを表示するか' },
    { key: 'PUBLIC_PORTAL_TRAINING_BADGE_LABEL', value: PUBLIC_PORTAL_DEFAULTS.trainingBadgeLabel, desc: '公開ポータル：研修カード補助ラベル文言' },
    { key: 'PUBLIC_PORTAL_TRAINING_TITLE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.trainingTitleEnabled ? 'true' : 'false', desc: '公開ポータル：研修カード見出しを表示するか' },
    { key: 'PUBLIC_PORTAL_TRAINING_TITLE', value: PUBLIC_PORTAL_DEFAULTS.trainingTitle, desc: '公開ポータル：研修カード見出し' },
    { key: 'PUBLIC_PORTAL_TRAINING_DESCRIPTION_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.trainingDescriptionEnabled ? 'true' : 'false', desc: '公開ポータル：研修カード説明文を表示するか' },
    { key: 'PUBLIC_PORTAL_TRAINING_DESCRIPTION', value: PUBLIC_PORTAL_DEFAULTS.trainingDescription, desc: '公開ポータル：研修カード説明文' },
    { key: 'PUBLIC_PORTAL_TRAINING_CTA_LABEL', value: PUBLIC_PORTAL_DEFAULTS.trainingCtaLabel, desc: '公開ポータル：研修カードボタン文言' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_MENU_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateMenuEnabled ? 'true' : 'false', desc: '公開ポータル：登録情報変更メニューを表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_BADGE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateBadgeEnabled ? 'true' : 'false', desc: '公開ポータル：登録情報変更カード補助ラベルを表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_BADGE_LABEL', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateBadgeLabel, desc: '公開ポータル：登録情報変更カード補助ラベル文言' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_TITLE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateTitleEnabled ? 'true' : 'false', desc: '公開ポータル：登録情報変更カード見出しを表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_TITLE', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateTitle, desc: '公開ポータル：登録情報変更カード見出し' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_DESCRIPTION_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateDescriptionEnabled ? 'true' : 'false', desc: '公開ポータル：登録情報変更カード説明文を表示するか' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_DESCRIPTION', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateDescription, desc: '公開ポータル：登録情報変更カード説明文' },
    { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_CTA_LABEL', value: PUBLIC_PORTAL_DEFAULTS.memberUpdateCtaLabel, desc: '公開ポータル：登録情報変更カードボタン文言' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_MENU_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.withdrawalMenuEnabled ? 'true' : 'false', desc: '公開ポータル：退会申込メニューを表示するか' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_BADGE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.withdrawalBadgeEnabled ? 'true' : 'false', desc: '公開ポータル：退会カード補助ラベルを表示するか' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_BADGE_LABEL', value: PUBLIC_PORTAL_DEFAULTS.withdrawalBadgeLabel, desc: '公開ポータル：退会カード補助ラベル文言' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_TITLE_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.withdrawalTitleEnabled ? 'true' : 'false', desc: '公開ポータル：退会カード見出しを表示するか' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_TITLE', value: PUBLIC_PORTAL_DEFAULTS.withdrawalTitle, desc: '公開ポータル：退会カード見出し' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_DESCRIPTION_ENABLED', value: PUBLIC_PORTAL_DEFAULTS.withdrawalDescriptionEnabled ? 'true' : 'false', desc: '公開ポータル：退会カード説明文を表示するか' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_DESCRIPTION', value: PUBLIC_PORTAL_DEFAULTS.withdrawalDescription, desc: '公開ポータル：退会カード説明文' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_CTA_LABEL', value: PUBLIC_PORTAL_DEFAULTS.withdrawalCtaLabel, desc: '公開ポータル：退会カードボタン文言' },
    { key: 'PUBLIC_PORTAL_WITHDRAWAL_CONFIRMATION_ITEMS', value: '', desc: '公開ポータル：退会確認項目の表示・文言設定' },
  ];
  publicPortalTextSettings.forEach(function(item) {
    if (!byKey[item.key]) {
      appendRowsByHeaders_(ss, 'T_システム設定', [{
        設定キー: item.key,
        設定値: item.value,
        説明: item.desc,
        更新日時: now,
      }]);
    }
  });

  // 研修ファイル保存先フォルダID（未設定ならアップロードを止める。設定は設定画面のボタン・docs/337）
  if (!byKey['TRAINING_FILE_FOLDER_ID']) {
    // Script Properties に保存済みの場合は引き継ぐ
    var existingFolderId = PropertiesService.getScriptProperties().getProperty('TRAINING_FILE_FOLDER_ID') || '';
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'TRAINING_FILE_FOLDER_ID',
      設定値: existingFolderId,
      説明: '研修ファイル保存先 Google Drive フォルダ ID（公開用の共有ドライブ。空・開けないときはアップロードを止める。設定画面のボタンで設定）',
      更新日時: now,
    }]);
  }

  // v265: 個人・賛助会員メール ON/OFF デフォルト初期化
  if (!byKey['IND_SUPP_EMAIL_ENABLED']) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      設定キー: 'IND_SUPP_EMAIL_ENABLED',
      設定値: 'true',
      説明: '入会時：個人・賛助会員メール送信ON/OFF',
      更新日時: now,
    }]);
  }

  // v265: 事業所入会・職員追加メール設定 デフォルト初期化
  var bizEmailDefaults = [
    { key: 'BIZ_REP_EMAIL_ENABLED',        value: 'true',                                  desc: '事業所入会時：代表者メール送信ON/OFF' },
    { key: 'BIZ_REP_EMAIL_SUBJECT',         value: BIZ_REP_EMAIL_DEFAULT_SUBJECT,           desc: '事業所入会時：代表者メール件名' },
    { key: 'BIZ_REP_EMAIL_BODY',            value: BIZ_REP_EMAIL_DEFAULT_BODY,              desc: '事業所入会時：代表者メール本文' },
    { key: 'BIZ_STAFF_EMAIL_ENABLED',       value: 'true',                                  desc: '事業所入会時：メンバーメール送信ON/OFF' },
    { key: 'BIZ_STAFF_EMAIL_SUBJECT',       value: BIZ_STAFF_EMAIL_DEFAULT_SUBJECT,         desc: '事業所入会時：メンバーメール件名' },
    { key: 'BIZ_STAFF_EMAIL_BODY',          value: BIZ_STAFF_EMAIL_DEFAULT_BODY,            desc: '事業所入会時：メンバーメール本文' },
    { key: 'STAFF_ADD_STAFF_EMAIL_ENABLED', value: 'true',                                  desc: '職員追加承認時：追加職員メール送信ON/OFF' },
    { key: 'STAFF_ADD_STAFF_EMAIL_SUBJECT', value: STAFF_ADD_STAFF_EMAIL_DEFAULT_SUBJECT,   desc: '職員追加承認時：追加職員メール件名' },
    { key: 'STAFF_ADD_STAFF_EMAIL_BODY',    value: STAFF_ADD_STAFF_EMAIL_DEFAULT_BODY,      desc: '職員追加承認時：追加職員メール本文' },
    { key: 'STAFF_ADD_REP_EMAIL_ENABLED',   value: 'true',                                  desc: '職員追加承認時：代表者通知メール送信ON/OFF' },
    { key: 'STAFF_ADD_REP_EMAIL_SUBJECT',   value: STAFF_ADD_REP_EMAIL_DEFAULT_SUBJECT,     desc: '職員追加承認時：代表者通知メール件名' },
    { key: 'STAFF_ADD_REP_EMAIL_BODY',      value: STAFF_ADD_REP_EMAIL_DEFAULT_BODY,        desc: '職員追加承認時：代表者通知メール本文' },
  ];
  bizEmailDefaults.forEach(function(item) {
    if (!byKey[item.key]) {
      appendRowsByHeaders_(ss, 'T_システム設定', [{
        設定キー: item.key,
        設定値: item.value,
        説明: item.desc,
        更新日時: now,
      }]);
    }
  });

  // v368: 申込受付メール / 承認通知メール / 却下通知メール デフォルト初期化
  var changeRequestEmailDefaults = [
    { key: 'APPLICATION_RECEIPT_ENABLED', value: 'true', desc: '公開ポータル申請受付時：受付確認メール送信ON/OFF' },
    { key: 'APPLICATION_RECEIPT_SUBJECT', value: APPLICATION_RECEIPT_DEFAULT_SUBJECT, desc: '公開ポータル申請受付時：受付確認メール件名' },
    { key: 'APPLICATION_RECEIPT_BODY',    value: APPLICATION_RECEIPT_DEFAULT_BODY,    desc: '公開ポータル申請受付時：受付確認メール本文' },
    { key: 'APPROVAL_NOTIFICATION_ENABLED', value: 'true', desc: '管理者承認時：承認通知メール送信ON/OFF' },
    { key: 'APPROVAL_NOTIFICATION_SUBJECT', value: APPROVAL_NOTIFICATION_DEFAULT_SUBJECT, desc: '管理者承認時：承認通知メール件名' },
    { key: 'APPROVAL_NOTIFICATION_BODY',    value: APPROVAL_NOTIFICATION_DEFAULT_BODY,    desc: '管理者承認時：承認通知メール本文' },
    { key: 'REJECTION_NOTIFICATION_ENABLED', value: 'true', desc: '管理者却下時：却下通知メール送信ON/OFF' },
    { key: 'REJECTION_NOTIFICATION_SUBJECT', value: REJECTION_NOTIFICATION_DEFAULT_SUBJECT, desc: '管理者却下時：却下通知メール件名' },
    { key: 'REJECTION_NOTIFICATION_BODY',    value: REJECTION_NOTIFICATION_DEFAULT_BODY,    desc: '管理者却下時：却下通知メール本文' },
    // v376.43 (Phase B): 従来ハードコード6メールの件名/本文
    { key: 'TRAINING_APPLY_RECEIPT_SUBJECT', value: TRAINING_APPLY_RECEIPT_DEFAULT_SUBJECT,  desc: '研修申込確認メール件名' },
    { key: 'TRAINING_APPLY_RECEIPT_BODY',    value: TRAINING_APPLY_RECEIPT_DEFAULT_BODY,     desc: '研修申込確認メール本文' },
    { key: 'TRAINING_REMINDER_SUBJECT',      value: TRAINING_REMINDER_DEFAULT_SUBJECT,       desc: '研修リマインダーメール件名' },
    { key: 'TRAINING_REMINDER_BODY',         value: TRAINING_REMINDER_DEFAULT_BODY,          desc: '研修リマインダーメール本文' },
    { key: 'AUTH_OTP_SUBJECT',               value: AUTH_OTP_DEFAULT_SUBJECT,                desc: '公開ポータルOTPメール件名' },
    { key: 'AUTH_OTP_BODY',                  value: AUTH_OTP_DEFAULT_BODY,                   desc: '公開ポータルOTPメール本文' },
    { key: 'LOGIN_ID_CHANGED_SUBJECT',       value: LOGIN_ID_CHANGED_DEFAULT_SUBJECT,       desc: 'ログインID変更のお知らせ件名' },
    { key: 'LOGIN_ID_CHANGED_BODY',          value: LOGIN_ID_CHANGED_DEFAULT_BODY,          desc: 'ログインID変更のお知らせ本文' },
    { key: 'CONTACT_EMAIL_CHANGED_SUBJECT',  value: CONTACT_EMAIL_CHANGED_DEFAULT_SUBJECT,  desc: 'メールアドレス変更のお知らせ件名' },
    { key: 'CONTACT_EMAIL_CHANGED_BODY',     value: CONTACT_EMAIL_CHANGED_DEFAULT_BODY,     desc: 'メールアドレス変更のお知らせ本文' },
    { key: 'MEMBER_UPDATE_CONFIRM_SUBJECT',  value: MEMBER_UPDATE_CONFIRM_DEFAULT_SUBJECT,   desc: '会員情報変更確認メール件名' },
    { key: 'MEMBER_UPDATE_CONFIRM_BODY',     value: MEMBER_UPDATE_CONFIRM_DEFAULT_BODY,      desc: '会員情報変更確認メール本文' },
    { key: 'WITHDRAWAL_CONFIRM_SUBJECT',     value: WITHDRAWAL_CONFIRM_DEFAULT_SUBJECT,      desc: '退会申請受付確認メール件名' },
    { key: 'WITHDRAWAL_CONFIRM_BODY',        value: WITHDRAWAL_CONFIRM_DEFAULT_BODY,         desc: '退会申請受付確認メール本文' },
    { key: 'PASSWORD_RESET_SUBJECT',         value: PASSWORD_RESET_DEFAULT_SUBJECT,          desc: 'パスワード再設定コードメール件名' },
    { key: 'PASSWORD_RESET_BODY',            value: PASSWORD_RESET_DEFAULT_BODY,             desc: 'パスワード再設定コードメール本文' },
  ];
  changeRequestEmailDefaults.forEach(function(item) {
    if (!byKey[item.key]) {
      appendRowsByHeaders_(ss, 'T_システム設定', [{
        設定キー: item.key,
        設定値: item.value,
        説明: item.desc,
        更新日時: now,
      }]);
    }
  });

  // 旧キーは既存デプロイメントとの互換用。MAIL_DELIVERY_STATE は管理画面の保存時にだけ
  // 作成する。ここで STOPPED を初期投入すると、既存環境の LIVE を誤って停止させるため。
  var mailGuardDefaults = [
    { key: 'MAIL_GLOBAL_ENABLED',         value: 'false', desc: 'メール送信のグローバルキルスイッチ（false で全停止）' },
    { key: 'MAIL_DELIVERY_MODE',          value: 'LIVE',  desc: '旧互換: 配信モード' },
    { key: 'MAIL_REDIRECT_ALLOWLIST',     value: '',      desc: 'REDIRECT モード時の送信先（カンマ区切り）' },
    { key: 'TRAINING_APPLY_RECEIPT_ENABLED', value: 'true', desc: '研修申込確認メール送信ON/OFF' },
    { key: 'TRAINING_REMINDER_ENABLED',   value: 'true', desc: '研修リマインダーメール送信ON/OFF' },
    { key: 'BULK_MAIL_ENABLED',           value: 'true', desc: '一括メール送信ON/OFF' },
    { key: 'AUTH_OTP_ENABLED',            value: 'true', desc: '公開ポータル OTP メール送信ON/OFF' },
    { key: 'LOGIN_ID_CHANGED_ENABLED', value: 'true', desc: 'ログインID変更のお知らせ送信ON/OFF' },
    { key: 'CONTACT_EMAIL_CHANGED_ENABLED', value: 'true', desc: 'メールアドレス変更のお知らせ送信ON/OFF' },
    { key: 'MEMBER_UPDATE_CONFIRM_ENABLED', value: 'true', desc: '会員情報変更確認メール送信ON/OFF' },
    { key: 'WITHDRAWAL_CONFIRM_ENABLED',  value: 'true', desc: '退会申請受付確認メール送信ON/OFF' },
    { key: 'PASSWORD_RESET_ENABLED',      value: 'true', desc: 'パスワード再設定確認コードメール送信ON/OFF' },
  ];
  mailGuardDefaults.forEach(function(item) {
    if (!byKey[item.key]) {
      appendRowsByHeaders_(ss, 'T_システム設定', [{
        設定キー: item.key,
        設定値: item.value,
        説明: item.desc,
        更新日時: now,
      }]);
    }
  });

  // Google Chat の接続先は Script Properties 専用。ここには有効化と本文だけを保存する。
  var chatMembershipDefaults = [
    { key: 'CHAT_MEMBERSHIP_NOTIFICATION_ENABLED', value: 'false', desc: 'Google Chat 会員手続き通知の全体有効化（Webhook URL は Script Properties）' },
    { key: 'CHAT_MEMBERSHIP_REQUEST_ENABLED', value: 'true', desc: 'Google Chat 会員手続きの受付通知' },
    { key: 'CHAT_MEMBERSHIP_FINAL_ENABLED', value: 'true', desc: 'Google Chat 会員手続きの確定通知' },
    { key: 'CHAT_MEMBERSHIP_ANOMALY_ENABLED', value: 'true', desc: 'Google Chat 会員手続きの異常通知' },
    { key: 'CHAT_MEMBERSHIP_REQUEST_BODY', value: CHAT_MEMBERSHIP_REQUEST_DEFAULT_BODY, desc: 'Google Chat 会員手続きの受付通知本文' },
    { key: 'CHAT_MEMBERSHIP_FINAL_BODY', value: CHAT_MEMBERSHIP_FINAL_DEFAULT_BODY, desc: 'Google Chat 会員手続きの確定通知本文' },
    { key: 'CHAT_MEMBERSHIP_ANOMALY_BODY', value: CHAT_MEMBERSHIP_ANOMALY_DEFAULT_BODY, desc: 'Google Chat 会員手続きの異常通知本文' },
  ];
  chatMembershipDefaults.forEach(function(item) {
    if (!byKey[item.key]) {
      appendRowsByHeaders_(ss, 'T_システム設定', [{
        設定キー: item.key, 設定値: item.value, 説明: item.desc, 更新日時: now,
      }]);
    }
  });
  invalidateSettingsCache_(); // docs/330 §4.2: 書いた後に設定のキャッシュを捨てる
}

function writeMasterRows_(sheet, rows) {
  if (!rows || rows.length === 0) {
    return;
  }
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    return;
  }
  var existing = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  var existingCodes = {};
  for (var i = 0; i < existing.length; i += 1) {
    existingCodes[String(existing[i][0] || '')] = true;
  }
  var appendRows = [];
  for (var j = 0; j < rows.length; j += 1) {
    var code = String(rows[j][0] || '');
    if (!existingCodes[code]) {
      appendRows.push(rows[j]);
    }
  }
  if (appendRows.length > 0) {
    sheet.getRange(lastRow + 1, 1, appendRows.length, rows[0].length).setValues(appendRows);
  }
}

/**
 * v342: シート header を schema 定義と一致させる。
 *
 * 旧挙動はヘッダー行のみを上書きしていたため、列追加・列挿入・列名変更を伴う
 * schema 変更時にデータ行が旧 column 位置のまま残置され、T_会員 / M_組織マスタ
 * schema-shift incident (2026-05-12, docs/204) と同じ列ズレを再発させる原因となっていた。
 *
 * 現挙動:
 *   - 空シート: ヘッダーを追記
 *   - ヘッダー完全一致: no-op
 *   - データ行なし & ヘッダー不一致: ヘッダーだけ書換 + 余剰列をクリア
 *   - データ行あり & ヘッダー不一致: name-based shift でデータ行を新 schema 位置へリマップ
 *
 * 旧ヘッダーに存在しない新列は '' で埋め、新ヘッダーに存在しない旧列は破棄する。
 * 同名ヘッダーが旧側に複数ある場合は最初に出現した列を採用する。
 */
function writeSheetHeaders_(sheet, headers) {
  var currentLastRow = sheet.getLastRow();
  if (currentLastRow === 0) {
    sheet.appendRow(headers);
    return;
  }

  var currentLastCol = Math.max(1, sheet.getLastColumn());
  var readWidth = Math.max(currentLastCol, headers.length);
  var existingHeaders = sheet.getRange(1, 1, 1, readWidth).getValues()[0];

  var matches = currentLastCol === headers.length;
  if (matches) {
    for (var i = 0; i < headers.length; i += 1) {
      if (String(existingHeaders[i] == null ? '' : existingHeaders[i]) !== String(headers[i] == null ? '' : headers[i])) {
        matches = false;
        break;
      }
    }
  }
  if (matches) return;

  if (currentLastRow < 2) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (currentLastCol > headers.length) {
      sheet.getRange(1, headers.length + 1, 1, currentLastCol - headers.length).clearContent();
    }
    return;
  }

  var oldHeaderIndex = {};
  for (var h = 0; h < currentLastCol; h += 1) {
    var name = String(existingHeaders[h] == null ? '' : existingHeaders[h]);
    if (name && !Object.prototype.hasOwnProperty.call(oldHeaderIndex, name)) {
      oldHeaderIndex[name] = h;
    }
  }

  var oldRows = sheet.getRange(2, 1, currentLastRow - 1, currentLastCol).getValues();
  var migrated = oldRows.map(function(row) {
    return headers.map(function(header) {
      var idx = oldHeaderIndex[String(header == null ? '' : header)];
      return idx == null ? '' : row[idx];
    });
  });

  Logger.log('writeSheetHeaders_: schema drift detected on "' + sheet.getName() +
    '". Migrating ' + migrated.length + ' rows from ' + currentLastCol +
    ' to ' + headers.length + ' columns by header name.');

  if (currentLastCol > headers.length) {
    sheet.getRange(1, headers.length + 1, currentLastRow, currentLastCol - headers.length).clearContent();
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(2, 1, migrated.length, headers.length).setValues(migrated);
}

function applyDataValidationRules_(ss) {
  for (var i = 0; i < 入力規則定義.length; i += 1) {
    var ruleDef = 入力規則定義[i];
    var tableName = ruleDef[0];
    var columnName = ruleDef[1];
    var masterName = ruleDef[2];

    var tableSheet = ss.getSheetByName(tableName);
    var masterSheet = ss.getSheetByName(masterName);
    if (!tableSheet || !masterSheet) {
      continue;
    }

    // v376.31: 空 tableSheet（lastColumn=0）を skip（getRange が throw して初期化失敗するのを防ぐ）
    var tableLastCol = tableSheet.getLastColumn();
    if (tableLastCol < 1) {
      Logger.log('applyDataValidationRules_: skip empty sheet "' + tableName + '" (lastColumn=0)');
      continue;
    }
    var headerRow = tableSheet.getRange(1, 1, 1, tableLastCol).getValues()[0];
    var columnIndex = headerRow.indexOf(columnName) + 1;
    if (columnIndex <= 0) {
      continue;
    }

    var masterLastRow = masterSheet.getLastRow();
    if (masterLastRow < 2) {
      continue;
    }

      var masterCodeRange = masterSheet.getRange(2, 1, masterLastRow - 1, 1);
      var validation = SpreadsheetApp.newDataValidation()
        .requireValueInRange(masterCodeRange, true)
        .setAllowInvalid(true)
        .build();

    tableSheet
      .getRange(2, columnIndex, Math.max(tableSheet.getMaxRows() - 1, 1), 1)
      .setDataValidation(validation);
  }
}

function protectHeaderRows_(ss) {
  var allSheetNames = Object.keys(マスタ定義).concat(Object.keys(テーブル定義));
  for (var i = 0; i < allSheetNames.length; i += 1) {
    var sheet = ss.getSheetByName(allSheetNames[i]);
    if (!sheet) {
      continue;
    }
    // v376.31: 空シート（lastColumn=0）を skip。これに当たると getRange が
    //   "範囲の列数には 1 以上を指定してください" を throw して初期化全体が失敗していた。
    var lastCol = sheet.getLastColumn();
    if (lastCol < 1) {
      Logger.log('protectHeaderRows_: skip empty sheet "' + allSheetNames[i] + '" (lastColumn=0)');
      continue;
    }
    var headerRange = sheet.getRange(1, 1, 1, lastCol);
    var protections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE);
    var exists = false;
    for (var p = 0; p < protections.length; p += 1) {
      var range = protections[p].getRange();
      if (range.getA1Notation() === headerRange.getA1Notation()) {
        exists = true;
        break;
      }
    }
    if (!exists) {
      var protection = headerRange.protect();
      protection.setDescription('ヘッダー保護: ' + sheet.getName());
      protection.setWarningOnly(true);
    }
  }
}

function getOrCreateSheet_(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (sheet) {
    return sheet;
  }
  return ss.insertSheet(sheetName);
}

function cleanupNonSchemaSheets_(ss) {
  var allowed = {};
  var schemaNames = Object.keys(マスタ定義).concat(Object.keys(テーブル定義));
  for (var i = 0; i < schemaNames.length; i += 1) {
    allowed[schemaNames[i]] = true;
  }
  allowed['_CREDENTIALS_TEMP'] = true;
  allowed[MIGRATION_REPORT_SHEETS.summary] = true;
  allowed[MIGRATION_REPORT_SHEETS.map] = true;
  allowed[MIGRATION_REPORT_SHEETS.skipped] = true;

  var sheets = ss.getSheets();
  var deleted = [];
  for (var j = sheets.length - 1; j >= 0; j -= 1) {
    var sheet = sheets[j];
    var name = sheet.getName();
    if (allowed[name]) {
      continue;
    }
    if (ss.getSheets().length <= 1) {
      break;
    }
    try {
      ss.deleteSheet(sheet);
      deleted.push(name);
    } catch (e) {
      // シートが既に削除済みの場合は無視
    }
  }
  return deleted;
}

// gas-src/02_core_data.gs — シートの読み書き・キャッシュ・Sheets REST・書き込みのまとめ。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

function getAllDataCacheKey_() {
  return 'fetchAllData:' + DB_SCHEMA_VERSION;
}

function getAdminDashboardCacheKey_() {
  // v362: kana 列追加のためキャッシュ key を bump
  return 'adminDashboard:' + DB_SCHEMA_VERSION + ':v362-kana';
}

function getTrainingManagementCacheKey_() {
  return 'trainingManagement:' + DB_SCHEMA_VERSION;
}

// v150: CacheService チャンキング（100KB上限対応、putAll/getAll バッチ操作）
var CACHE_CHUNK_SIZE = 90000; // 90KB safety margin



function removeChunkedCache_(cache, key) {
  var chunkCount = cache.get(key + ':chunks');
  cache.remove(key);
  cache.remove(key + ':chunks');
  if (chunkCount !== null) {
    var n = parseInt(chunkCount, 10);
    for (var i = 0; i < n; i++) cache.remove(key + ':' + i);
  }
}

function clearAllDataCache_() {
  var cache = CacheService.getScriptCache();
  removeChunkedCache_(cache, getAllDataCacheKey_());
  clearRecentAnnualFeeAdminCaches_();
}

function clearAdminDashboardCache_() {
  removeChunkedCache_(CacheService.getScriptCache(), getAdminDashboardCacheKey_());
  markSnapshotStale_('dashboard'); // docs/332 S1: 38 か所の書き込みがここを通る
}

// getTrainingManagementData_ のキャッシュの鍵の版。取り出す側と消す側が必ずこの 1 か所を見る。
// 2026-11-03 是正: v376.141 で取り出す側だけ _v3 にし、消す側は _v2 のままだった。研修の保存・削除・申込の後も
// 管理画面の研修一覧が最大 10 分（ALL_DATA_CACHE_TTL_SECONDS）古いままだった。
var TRAINING_MANAGEMENT_CACHE_VERSION_ = '_v3';

function clearTrainingManagementCache_() {
  // 古い版の鍵も消す（版を上げた直後に残っている分）
  var cache = CacheService.getScriptCache();
  var baseKey = getTrainingManagementCacheKey_();
  removeChunkedCache_(cache, baseKey);
  removeChunkedCache_(cache, baseKey + '_v2');
  removeChunkedCache_(cache, baseKey + TRAINING_MANAGEMENT_CACHE_VERSION_);
}


function buildSheetLookup_(ss) {
  var map = {};
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i += 1) {
    map[sheets[i].getName()] = sheets[i];
  }
  return map;
}

function getRowsAsObjectsFromSheet_(sheet) {
  if (!sheet) return [];
  return rowsFromValues_(sheet.getDataRange().getValues());
}

function getRowsAsObjectsBatch_(ss, sheetNames) {
  var sheetLookup = buildSheetLookup_(ss);
  var rowsBySheet = {};
  for (var i = 0; i < sheetNames.length; i += 1) {
    var sheetName = sheetNames[i];
    rowsBySheet[sheetName] = getRowsAsObjectsFromSheet_(sheetLookup[sheetName]);
  }
  return rowsBySheet;
}

function buildTrainingApplicationRelationContextFromRows_(rowsBySheet) {
  var trainingMap = {};
  var memberMap = {};
  var staffMap = {};
  var externalMap = {};

  var trainingRows = rowsBySheet['T_研修'] || [];
  var memberRows = rowsBySheet['T_会員'] || [];
  var staffRows = rowsBySheet['T_事業所職員'] || [];
  var externalRows = rowsBySheet['T_外部申込者'] || [];

  for (var i = 0; i < trainingRows.length; i += 1) {
    if (!toBoolean_(trainingRows[i]['削除フラグ'])) {
      trainingMap[String(trainingRows[i]['研修ID'] || '')] = trainingRows[i];
    }
  }
  for (var j = 0; j < memberRows.length; j += 1) {
    if (!toBoolean_(memberRows[j]['削除フラグ'])) {
      memberMap[String(memberRows[j]['会員ID'] || '')] = memberRows[j];
    }
  }
  for (var k = 0; k < staffRows.length; k += 1) {
    if (!toBoolean_(staffRows[k]['削除フラグ'])) {
      staffMap[String(staffRows[k]['職員ID'] || '')] = staffRows[k];
    }
  }
  for (var m = 0; m < externalRows.length; m += 1) {
    if (!toBoolean_(externalRows[m]['削除フラグ'])) {
      externalMap[String(externalRows[m]['外部申込者ID'] || '')] = externalRows[m];
    }
  }

  return {
    trainingMap: trainingMap,
    memberMap: memberMap,
    staffMap: staffMap,
    externalMap: externalMap,
  };
}


function uniqueStrings_(arr) {
  var out = [];
  var seen = {};
  for (var i = 0; i < arr.length; i += 1) {
    var v = String(arr[i] || '');
    if (!v || seen[v]) continue;
    seen[v] = true;
    out.push(v);
  }
  return out;
}



function appendRowsByHeaders_(ss, sheetName, objectRows) {
  if (!objectRows || objectRows.length === 0) return;
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('シートが見つかりません: ' + sheetName);
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var rows = objectRows.map(function(obj) {
    var row = [];
    for (var i = 0; i < headers.length; i += 1) {
      row.push(obj[headers[i]] !== undefined ? obj[headers[i]] : '');
    }
    return row;
  });
  var startRow = sheet.getLastRow() + 1;
  // シートの最大行数を超える場合は行を追加する（restoreSheetFromBackupSpreadsheet_ で復元したシートは行数が固定のため）
  var neededRows = startRow + rows.length - 1;
  var maxRow = sheet.getMaxRows();
  if (neededRows > maxRow) {
    sheet.insertRowsAfter(maxRow, neededRows - maxRow);
  }
  var targetRange = sheet.getRange(startRow, 1, rows.length, headers.length);
  // シード投入時は既存入力規則に阻害されないよう、投入範囲の検証だけ解除してから書き込む。
  targetRange.clearDataValidations();
  // 数字だけの文字列の列は書く前に書式なしテキストにする（足した行・作り直した表の新しい行は書式を持たない）
  var baseName = String(sheetName);
  if (baseName.slice(-8) === '_archive') baseName = baseName.slice(0, -8);
  (TEXT_FORMAT_COLUMNS_[baseName] || []).forEach(function(column) {
    var index = headers.indexOf(column);
    if (index >= 0) sheet.getRange(startRow, index + 1, rows.length, 1).setNumberFormat('@');
  });
  targetRange.setValues(rows);
}

function getRowsAsObjects_(ss, sheetName) {
  return getRowsAsObjectsFromSheet_(ss.getSheetByName(sheetName));
}


function parsePayload_(payload) {
  if (!payload) {
    return null;
  }
  if (typeof payload !== 'string') {
    return payload;
  }
  try {
    return JSON.parse(payload);
  } catch (e) {
    throw new Error('payloadのJSONパースに失敗しました。');
  }
}

// ─── 2026-11-12 docs/332 §10.5: Sheets REST で 1 回に読む ─────────────────────────────────────
// 範囲は本文（POST）で送る（values:batchGetByDataFilter）。表名を URL に並べると 2 KB の上限を超える（34 表で約 2,500 字）。

// SpreadsheetApp の getValues と同じ形の行にする（見出しはそのまま・末尾の省かれた空セルは ''）
function rowsFromValues_(values) {
  if (!values || values.length < 2) return [];
  var headers = values[0] || [];
  var rows = [];
  for (var r = 1; r < values.length; r += 1) {
    var row = values[r] || [];
    var obj = {};
    for (var c = 0; c < headers.length; c += 1) obj[headers[c]] = c < row.length ? row[c] : '';
    rows.push(obj);
  }
  return rows;
}

// ranges の順に値の配列を返す。失敗したら null（呼び出し側は SpreadsheetApp で読む）
function fetchSheetsValuesBatch_(ss, ranges, majorDimension) {
  try {
    var res = UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + ss.getId() + '/values:batchGetByDataFilter', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      payload: JSON.stringify({
        dataFilters: ranges.map(function(r) { return { a1Range: r }; }),
        majorDimension: majorDimension || 'ROWS',
        valueRenderOption: 'UNFORMATTED_VALUE',
        dateTimeRenderOption: 'FORMATTED_STRING',
      }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) return null;
    var body = JSON.parse(res.getContentText());
    var items = body && body.valueRanges;
    if (!items || items.length !== ranges.length) return null;
    var byRange = {};
    items.forEach(function(item) {
      var filters = item.dataFilters || [];
      var key = filters.length && filters[0].a1Range ? filters[0].a1Range : '';
      byRange[key] = (item.valueRange && item.valueRange.values) || [];
    });
    var out = [];
    for (var i = 0; i < ranges.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(byRange, ranges[i])) return null;
      out.push(byRange[ranges[i]]);
    }
    return out;
  } catch (e) {
    return null;
  }
}

// 必要な列だけを 1 回の通信で読む。列の位置はテーブル定義の順から求め、同じ呼び出しで読んだ見出しと合うか確かめる。
// 合わない・定義が無い・失敗したら null（呼び出し側は全体を 1 回で読む）。パスワードなど要らない列は範囲に入れない。

// 見出しから列を探して読む。まず REST 1 回（必要な列だけ）、だめなら全体を 1 回で読む。必要な列が無ければ null。
// 返り値: { rowCount, columns: { 列名: [値…] } }。docs/328（管理者認証）・docs/330（件数）・docs/332 §10.5

// 変更申請の未処理件数（PENDING かつ削除されていない行）。2 列だけ読む。数えられなければ null。docs/330 §3


// 移行の書込み前に、参照の付け替えに必要な構造を検証する。
// 対象行が 0 件でも、表・列の不在は「確認不能」として区別する。
// ── 2026-10-31 docs/316 §4・docs/317 I: 書き込み計画（tx）と一括更新 ───────────────────────
// 移行の書込みは、その場で setValues せず tx に集め、最後に Sheets API の 1 回の batchUpdate で書く。
// 同じスプレッドシート内の要求は全部反映されるか、何も反映されない（docs/317 §9.1 P2 で実測）。
// - 行の更新は元の行との差分セルだけを書く（列単位。関係しない列・人を書き戻さない）
// - 値の型は既存の書き方（SpreadsheetApp の setValues）と揃える（P5）。書式なしテキスト列以外では
//   yyyy-MM-dd の文字列は日付、数字だけの文字列は数値になる（setValues と同じ）
// - API で書いた後は、同じ実行で SpreadsheetApp で読まない・書かない（P0: 古い内容が見える）
function createSheetWriteTx_(ss) {
  return { ss: ss, updates: [], appends: [], cells: {}, headers: {} };
}

function txHeaders_(tx, tableName) {
  if (!tx.headers[tableName]) {
    var sheet = tx.ss.getSheetByName(tableName);
    if (!sheet) throw new Error('表「' + tableName + '」がありません。');
    tx.headers[tableName] = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  }
  return tx.headers[tableName];
}

// 行の更新を予約する。originalRow（読んだまま）と newRow（書きたい行）の差分セルだけ
function txUpdateRow_(tx, tableName, rowNumber, originalRow, newRow) {
  var headers = txHeaders_(tx, tableName);
  for (var c = 0; c < newRow.length && c < headers.length; c += 1) {
    if (rehearsalCellKey_(originalRow[c]) === rehearsalCellKey_(newRow[c])) continue;
    var key = tableName + '|' + rowNumber + '|' + c;
    if (Object.prototype.hasOwnProperty.call(tx.cells, key)) {
      if (rehearsalCellKey_(tx.cells[key]) !== rehearsalCellKey_(newRow[c])) {
        throw new Error('同じセルに異なる値を書こうとしました（' + tableName + ' ' + rowNumber + '行目「' + headers[c] + '」）。移行を中止します。');
      }
      continue;
    }
    tx.cells[key] = newRow[c];
    tx.updates.push({ table: tableName, row: rowNumber, col: c + 1, header: headers[c], value: newRow[c] });
  }
}

// 行の追加を予約する（シートの見出し順で並べるのは commit のとき）
function txAppend_(tx, tableName, obj) {
  txHeaders_(tx, tableName);
  tx.appends.push({ table: tableName, obj: obj });
}

function isPlainDateString_(s) {
  if (s.length !== 10 || s.charAt(4) !== '-' || s.charAt(7) !== '-') return false;
  for (var i = 0; i < 10; i += 1) {
    if (i === 4 || i === 7) continue;
    var ch = s.charCodeAt(i);
    if (ch < 48 || ch > 57) return false;
  }
  var m = Number(s.slice(5, 7));
  var d = Number(s.slice(8, 10));
  return m >= 1 && m <= 12 && d >= 1 && d <= 31;
}

// 数字だけ（先頭の - と小数点 1 つまで）。15 桁を超えるものは精度が落ちるので文字列のまま
function isPlainNumberString_(s) {
  if (!s || s.length > 15) return false;
  var start = s.charAt(0) === '-' ? 1 : 0;
  if (start >= s.length) return false;
  var dots = 0;
  for (var i = start; i < s.length; i += 1) {
    var ch = s.charCodeAt(i);
    if (ch === 46) { dots += 1; if (dots > 1 || i === start || i === s.length - 1) return false; continue; }
    if (ch < 48 || ch > 57) return false;
  }
  return true;
}

// yyyy-MM-dd → スプレッドシートのシリアル値（1899-12-30 起点の日数。日付だけなので時差は関係しない）
function dateStringToSheetSerial_(s) {
  return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86400000 + 25569;
}

// 1 セルを setValues と同じ型で書くための CellData と fields
function sheetsApiUserEnteredCell_(tableName, header, value) {
  if (value === true || value === false) return { cell: { userEnteredValue: { boolValue: value } }, fields: 'userEnteredValue' };
  if (typeof value === 'number') return { cell: { userEnteredValue: { numberValue: value } }, fields: 'userEnteredValue' };
  if (Object.prototype.toString.call(value) === '[object Date]') {
    throw new Error('日付オブジェクトの書込みには対応していません（' + tableName + '「' + header + '」）。移行を中止します。');
  }
  var s = String(value == null ? '' : value);
  var isText = (TEXT_FORMAT_COLUMNS_[tableName] || []).indexOf(header) >= 0;
  if (isText) {
    return { cell: { userEnteredValue: { stringValue: s }, userEnteredFormat: { numberFormat: { type: 'TEXT' } } }, fields: 'userEnteredValue,userEnteredFormat.numberFormat' };
  }
  // 日時・時刻の列（2026-12-20・docs/340 §13.2）: 研修の開催日（yyyy-MM-ddTHH:mm）と開催終了時刻（HH:mm）は、
  // setValues では日時・時刻として読み取られていた（SpreadsheetApp で読むと Date）。同じ型で書く。ほかの表・列は変えない
  var timeKind = tableName === 'T_研修' ? ({ '開催日': 'DATE_TIME', '開催終了時刻': 'TIME' })[header] || '' : '';
  if (timeKind) {
    var hm = s;
    var dayPart = '';
    if (timeKind === 'DATE_TIME') {
      var sep = s.charAt(10);
      if ((sep === 'T' || sep === ' ') && isPlainDateString_(s.slice(0, 10))) { dayPart = s.slice(0, 10); hm = s.slice(11); }
      else hm = '';
    }
    var colon = hm.indexOf(':');
    var hh = colon > 0 ? hm.slice(0, colon) : '';
    var mm = colon > 0 ? hm.slice(colon + 1, colon + 3) : '';
    var tail = colon > 0 ? hm.slice(colon + 3) : 'x';
    var digitsOnly = function(t) { return t.length > 0 && isPlainNumberString_(t) && t.indexOf('-') < 0 && t.indexOf('.') < 0; };
    var validTime = hh.length <= 2 && digitsOnly(hh) && mm.length === 2 && digitsOnly(mm) && Number(hh) < 24 && Number(mm) < 60
      && (tail === '' || (tail.length === 3 && tail.charAt(0) === ':' && digitsOnly(tail.slice(1))));
    if (validTime && (timeKind === 'TIME' || dayPart)) {
      var fraction = (Number(hh) * 60 + Number(mm)) / 1440 + (tail ? Number(tail.slice(1)) / 86400 : 0);
      return {
        cell: {
          userEnteredValue: { numberValue: timeKind === 'TIME' ? fraction : dateStringToSheetSerial_(dayPart) + fraction },
          userEnteredFormat: { numberFormat: { type: timeKind, pattern: timeKind === 'TIME' ? 'hh:mm' : 'yyyy-mm-dd hh:mm' } },
        },
        fields: 'userEnteredValue,userEnteredFormat.numberFormat',
      };
    }
  }
  if (isPlainDateString_(s)) {
    return { cell: { userEnteredValue: { numberValue: dateStringToSheetSerial_(s) }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' } } },
      fields: 'userEnteredValue,userEnteredFormat.numberFormat' };
  }
  if (isPlainNumberString_(s)) return { cell: { userEnteredValue: { numberValue: Number(s) } }, fields: 'userEnteredValue' };
  return { cell: { userEnteredValue: { stringValue: s } }, fields: 'userEnteredValue' };
}

function txBuildRequests_(tx) {
  var requests = [];
  tx.updates.forEach(function(u) {
    var sheet = tx.ss.getSheetByName(u.table);
    var conv = sheetsApiUserEnteredCell_(u.table, u.header, u.value);
    requests.push({ updateCells: {
      start: { sheetId: sheet.getSheetId(), rowIndex: u.row - 1, columnIndex: u.col - 1 },
      rows: [{ values: [conv.cell] }],
      fields: conv.fields,
    } });
  });
  tx.appends.forEach(function(a) {
    var sheet = tx.ss.getSheetByName(a.table);
    var values = txHeaders_(tx, a.table).map(function(h) {
      return sheetsApiUserEnteredCell_(a.table, h, a.obj[h] !== undefined ? a.obj[h] : '').cell;
    });
    requests.push({ appendCells: { sheetId: sheet.getSheetId(), rows: [{ values: values }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } });
  });
  return requests;
}

// Sheets API spreadsheets.batchUpdate を 1 回呼ぶ。例外にせず、状態コードと所要時間を返す。
// 2026-12-19: 保守ツールのファイルから共通の層へ移した（公開・会員の書き込みも一括書き込みを使う・TRD §3.3 W2・docs/340 段 1）
function sheetsApiBatchUpdate_(spreadsheetId, requests) {
  var started = Date.now();
  var body = JSON.stringify({ requests: requests });
  var res = UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) + ':batchUpdate', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: body,
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var parsed = null;
  try { parsed = JSON.parse(res.getContentText() || 'null'); } catch (e) { parsed = null; }
  var errorStatus = parsed && parsed.error ? String(parsed.error.status || '') : '';
  return { ok: code >= 200 && code < 300, code: code, errorStatus: errorStatus, replies: parsed && parsed.replies ? parsed.replies.length : 0, bytes: body.length, ms: Date.now() - started };
}

// 予約した書込みを 1 回で書く。status: APPLIED（反映）/ NOT_APPLIED（拒否・何も変わっていない）/ UNKNOWN（結果不明）
function txCommit_(tx) {
  var requests = txBuildRequests_(tx); // 変換できない値はここで止まる（まだ何も書いていない）
  if (!requests.length) return { status: 'APPLIED', requests: 0 };
  SpreadsheetApp.flush(); // それまでの SpreadsheetApp の書込み（シートの作成など）を先に確定させる
  var res;
  try {
    res = sheetsApiBatchUpdate_(tx.ss.getId(), requests);
  } catch (e) {
    return { status: 'UNKNOWN', requests: requests.length, reason: 'NO_RESPONSE' };
  }
  if (res.ok) return { status: 'APPLIED', requests: requests.length, ms: res.ms };
  // 5xx は処理されたかが分からない。4xx（429 を含む）は受け付けられていない
  return { status: res.code >= 500 ? 'UNKNOWN' : 'NOT_APPLIED', requests: requests.length, code: res.code, errorStatus: res.errorStatus };
}


function findRowByColumnValue_(sheet, columnName, targetValue) {
  if (sheet.getLastRow() < 2) {
    return null;
  }
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var columns = {};
  for (var i = 0; i < headers.length; i += 1) {
    columns[headers[i]] = i;
  }
  if (columns[columnName] == null) {
    return null;
  }
  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var r = 0; r < data.length; r += 1) {
    if (String(data[r][columns[columnName]] || '') === String(targetValue)) {
      return {
        rowNumber: r + 2,
        row: data[r],
        columns: columns,
      };
    }
  }
  return null;
}

function requireColumns_(columns, names) {
  for (var i = 0; i < names.length; i += 1) {
    if (columns[names[i]] == null) {
      throw new Error('スキーマ不足: 列「' + names[i] + '」が見つかりません。rebuildDatabaseSchema() を実行してください。');
    }
  }
}

// v259: ログSSが設定されている場合はそちらに書き込む
function appendLoginHistory_(ss, authId, loginId, authMethod, result, reason) {
  var historySheet = getLogSs_().getSheetByName('T_ログイン履歴');
  if (!historySheet) {
    return;
  }
  historySheet.appendRow([
    'LH-' + Utilities.getUuid(),
    authId || '',
    loginId || '',
    authMethod || '',
    result || '',
    reason || '',
    '',
    '',
    new Date().toISOString(),
  ]);
}

function toBoolean_(v) {
  if (v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1') {
    return true;
  }
  return false;
}

function generateSalt_() {
  return Utilities.getUuid().replace(/-/g, '');
}









// ─── 低水準ヘルパー（公開ポータル用追加） ───────────────────────────────────

/**
 * シートの全行をオブジェクト配列として返す（getRowsAsObjects_ のシートオブジェクト版）。
 */
// v376.20: getSheetData_ は getRowsAsObjectsFromSheet_ と機能同一だったため統合・削除。
//   呼び出しは getRowsAsObjectsFromSheet_ に置換済み。


/**
 * シートにオブジェクト1行を追記する（cols順で値をマッピング）。
 */

/**
 * keyColumn が keyValue と一致する行の指定フィールドを更新する。
 */
// gas-src/03_core_snapshot.gs — 完成品の置き場（スナップショット）。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ─── 2026-11-12 docs/328: 管理者認証の完成品（スクリプトプロパティ・管理プロジェクトだけ） ─────────────
// ホワイトリストの有効な行と、紐付く認証行の必要な列だけを JSON にして置く。パスワードハッシュ・ソルトは読まない・置かない。
// 正本はシートのまま。無い・壊れている・5 分を超えた・DB の最終更新日時が新しい・最終更新日時を確かめられない
// → シートから作り直してから判定する（TRD §1.4・§3.2.1・RD §12）。
var ADMIN_AUTH_SNAPSHOT_KEY_ = 'ADMIN_AUTH_SNAPSHOT_V1';
var ADMIN_AUTH_SNAPSHOT_OK_CACHE_KEY_ = 'admin_auth_snap_ok_v1';
var ADMIN_AUTH_SNAPSHOT_MAX_AGE_MS_ = 60 * 60 * 1000; // 2026-11-12 operator 決定 D1（以前は 5 分）・docs/332 §10.4
var ADMIN_AUTH_SNAPSHOT_CHECK_TTL_SECONDS_ = 30;
var ADMIN_AUTH_SNAPSHOT_MAX_CHARS_ = 8000;
var ADMIN_AUTH_SNAPSHOT_AUTH_COLUMNS_ = ['認証ID', 'システムロールコード', '会員ID', '職員ID', '削除フラグ'];

// DB の最終更新日時（ms）。読めなければ null（呼び出し側は「確かめられない」として正本へ）。
function getDbLastModifiedMs_(ss) {
  try {
    return DriveApp.getFileById(ss.getId()).getLastUpdated().getTime();
  } catch (e) {
    return null;
  }
}

// T_認証アカウント から、指定の認証IDの行の必要な列だけを読む。ハッシュ・ソルトの列には触れない。
// 削除済みの行は飛ばし、同じ認証IDが複数あれば上の行（以前の「最初に一致」と同じ）。
// 必要な列が無ければ空を返す（紐付けを確かめられない → 全員「紐付け無し」で拒否＝fail-closed）。

// 見出しから列を探し、隣り合う列はまとめて読む。必要な列が 1 つでも無ければ null（確かめられない）。
// 返り値: { rowCount, columns: { 列名: [値…] } }。docs/328（管理者認証）・docs/330（件数）で共有。
// ─── 2026-11-12 docs/332 S1: 完成品の置き場（スクリプトプロパティ・TRD §3.2.1） ─────────────────────
// JSON を gzip＋base64 にし、1 件 8,000 バイト以下に分けて SNAP:<名前>:<世代>:<番号> に書く。
// 書き終えてから SNAP:<名前>（現在の世代）を替え、古い世代を消す（書きかけを読まない）。
// 古い印は SNAPSTALE:<名前> に時刻で置き、印より前に作り始めた完成品だけを古いとみなす（作り直しの途中の書き込みを取りこぼさない）。
// 時間トリガーは HEAD、web アプリは版のコードで動くため、形式の番号が違えば使わない。
var SNAPSHOT_FORMAT_ = 1;
var SNAPSHOT_PREFIX_ = 'SNAP:';
var SNAPSHOT_STALE_PREFIX_ = 'SNAPSTALE:';
var SNAPSHOT_CHUNK_BYTES_ = 8000;
var SNAPSHOT_TOTAL_LIMIT_BYTES_ = 400 * 1024;
var SNAPSHOT_MAX_AGE_MASTERS_MS_ = 10 * 60 * 1000;
var SNAPSHOT_MAX_AGE_MASTERS_ADMIN_MS_ = 60 * 60 * 1000;
var SNAPSHOT_MAX_AGE_SETTINGS_MS_ = 60 * 60 * 1000;
var SNAPSHOT_MAX_AGE_DASHBOARD_MS_ = 60 * 60 * 1000;
var SNAPSHOT_MAX_AGE_PUBLIC_SETTINGS_MS_ = 10 * 60 * 1000; // 公開ポータルの設定は最大 10 分遅れてよい（operator 了承 2026-11-12・docs/332 §14）

// 2026-11-15 docs/332 §13.9 A: マスタの完成品の上限。管理はトリガーが DB の最終更新日時で直接編集も拾うので 60 分。
// 公開・会員はトリガーが無く書き込みを知らないので 10 分。トリガーと表示の読みの両方がここを使う
// （表示の読みだけ 10 分に残すと、トリガーが作らなくなった後に API の中で作り直しが起きて遅くなる）。
function mastersSnapshotMaxAgeMs_() {
  return APP_SECURITY_BOUNDARY === 'admin' ? SNAPSHOT_MAX_AGE_MASTERS_ADMIN_MS_ : SNAPSHOT_MAX_AGE_MASTERS_MS_;
}

function utf8ByteLength_(text) {
  var s = String(text == null ? '' : text);
  var n = 0;
  for (var i = 0; i < s.length; i += 1) {
    var c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDBFF) { n += 4; i += 1; }
    else n += 3;
  }
  return n;
}

function encodeSnapshotPayload_(data) {
  return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(data), 'application/json')).getBytes());
}

function decodeSnapshotPayload_(text) {
  return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(text), 'application/x-gzip')).getDataAsString('UTF-8'));
}

// meta: { dbModifiedAtMs, buildStartedAtMs }。書けなかったら false（呼び出し側は作った中身でそのまま答える）
function writeSnapshot_(name, data, meta) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(2000)) {
    console.warn('完成品 ' + name + ' を書けませんでした（ロックが取れない）。今回は書かずに答えます');
    return false;
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var all = props.getProperties();
    var pointerKey = SNAPSHOT_PREFIX_ + name;
    var chunkPrefix = pointerKey + ':';
    var payload = encodeSnapshotPayload_(data);
    var gen = String(Date.now()) + String(Math.floor(Math.random() * 1000));
    var next = {};
    var count = 0;
    for (var i = 0; i < payload.length; i += SNAPSHOT_CHUNK_BYTES_) {
      next[chunkPrefix + gen + ':' + count] = payload.slice(i, i + SNAPSHOT_CHUNK_BYTES_);
      count += 1;
    }
    var pointer = JSON.stringify({
      format: SNAPSHOT_FORMAT_,
      gen: gen,
      count: count,
      builtAtMs: Date.now(),
      buildStartedAtMs: meta && typeof meta.buildStartedAtMs === 'number' ? meta.buildStartedAtMs : Date.now(),
      dbModifiedAtMs: meta && typeof meta.dbModifiedAtMs === 'number' ? meta.dbModifiedAtMs : -1,
      dbId: DB_SPREADSHEET_ID_FIXED, // 作った DB（TRD §3.2.1）。今の DB と違えば読む側が使わない
    });
    // 切り替えの間は新旧 2 世代が並ぶ。その合計で上限を見る
    var total = 0;
    Object.keys(all).forEach(function(k) { if (k !== pointerKey) total += utf8ByteLength_(k) + utf8ByteLength_(all[k]); });
    Object.keys(next).forEach(function(k) { total += k.length + next[k].length; });
    total += pointerKey.length + pointer.length;
    if (total > SNAPSHOT_TOTAL_LIMIT_BYTES_) {
      console.warn('完成品 ' + name + ' を書くと全プロパティが ' + total + ' バイトになり上限 400 KB を超えるため書きません（正本から答えます）');
      return false;
    }
    props.setProperties(next, false);
    props.setProperty(pointerKey, pointer);
    Object.keys(all).forEach(function(k) { if (k.indexOf(chunkPrefix) === 0) props.deleteProperty(k); });
    return true;
  } catch (e) {
    console.warn('完成品 ' + name + ' を書けませんでした: ' + (e && e.message ? e.message : e));
    return false;
  } finally {
    lock.releaseLock();
  }
}

// all は getProperties() の結果。無い・欠けた・壊れた・形式が違うものは null
function readSnapshot_(name, all) {
  var pointer = null;
  try { pointer = JSON.parse(all[SNAPSHOT_PREFIX_ + name] || 'null'); } catch (e) { return null; }
  if (!pointer || pointer.format !== SNAPSHOT_FORMAT_ || !pointer.gen || !(pointer.count > 0)) return null;
  // 別の DB で作った・DB の ID を持たない完成品は使わない（TRD §3.2.1）。DB の最終更新日時は別の DB どうしで比べられない
  // （2026-12-21 本番障害: 空の DB で作った完成品が、本番 DB に戻した後も使われた）
  if (!pointer.dbId || pointer.dbId !== DB_SPREADSHEET_ID_FIXED) return null;
  var parts = [];
  for (var i = 0; i < pointer.count; i += 1) {
    var v = all[SNAPSHOT_PREFIX_ + name + ':' + pointer.gen + ':' + i];
    if (typeof v !== 'string') return null;
    parts.push(v);
  }
  var data;
  try { data = decodeSnapshotPayload_(parts.join('')); } catch (e) { return null; }
  var staleAt = Number(all[SNAPSHOT_STALE_PREFIX_ + name] || 0);
  return {
    data: data,
    gen: String(pointer.gen), // 版（画面が持つ版と比べ、同じなら送らない・docs/332 §13.9 B）
    builtAtMs: Number(pointer.builtAtMs) || 0,
    dbModifiedAtMs: typeof pointer.dbModifiedAtMs === 'number' ? pointer.dbModifiedAtMs : -1,
    stale: staleAt > 0 && staleAt >= (Number(pointer.buildStartedAtMs) || 0),
  };
}

// 書き込みの最下層で呼ぶ。印より前に作り始めた完成品は古いとみなされる
function markSnapshotStale_(name) {
  try {
    PropertiesService.getScriptProperties().setProperty(SNAPSHOT_STALE_PREFIX_ + name, String(Date.now()));
  } catch (e) {
    console.warn('完成品 ' + name + ' に古い印を付けられませんでした: ' + (e && e.message ? e.message : e));
  }
}

// 時間トリガーの判断。無い・古い印・DB が新しい・最終更新日時を確かめられない・上限超え → 作り直す

// 表示の読み。新しい完成品があればそれを、無ければ作って置いて返す。古い印付きは使わない
function getOrBuildSnapshot_(name, maxAgeMs, buildFn) {
  var all = {};
  try { all = PropertiesService.getScriptProperties().getProperties(); } catch (e) { all = {}; }
  var snap = readSnapshot_(name, all);
  var now = Date.now();
  if (snap && !snap.stale && now >= snap.builtAtMs && now - snap.builtAtMs < maxAgeMs) return snap.data;
  var startedAt = Date.now();
  var dbModified = getDbLastModifiedMs_(getOrCreateDatabase_());
  var data = buildFn();
  writeSnapshot_(name, data, { dbModifiedAtMs: dbModified === null ? -1 : dbModified, buildStartedAtMs: startedAt });
  return data;
}


// doGet の埋め込み（管理・公開）が共有する。グローバル名は呼ぶ側が渡す（公開の生成物に管理の名前を出さない）。


// gas-src/04_core_settings.gs — システム設定・マスタの選択肢・設定のキャッシュ。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ─────────────────────────────────────────────────────────────────────────────

// 公開ポータルの退会確認欄は、手続きに必要な5項目を固定し、表示と文言のみを設定化する。
// 任意行の追加・削除は審査上の説明責任に影響するため、別途仕様化するまで受け付けない。
var WITHDRAWAL_CONFIRMATION_ITEM_IDS_ = ['method', 'effectiveDate', 'memberPortal', 'cancellation', 'approval'];




// MASTER のみ変更可能な設定キー（v194）
var MASTER_ONLY_SETTING_KEYS = ['EMAIL_LOG_VIEWER_ROLE'];

// T_システム設定のスネークアッパーケースキーを camelCase に変換する
// 例: 'EMAIL_LOG_VIEWER_ROLE' → 'emailLogViewerRole'

// メールの既定文面は初期データを投入するときだけ使う。設定の保存・読取り・送信では
// 空欄を既定文面で補わず、事務局が保存した内容を唯一の文面として扱う。
function requireConfiguredMailText_(value, label, trimValue) {
  var text = value == null ? '' : String(value);
  var stored = trimValue ? text.trim() : text;
  if (!stored.trim()) throw new Error('「' + label + '」は空欄にできません。');
  return stored;
}


// `clasp run` の引数長に依存せず、現在の本番設定を機能群ごとに検証するための正本。
// 戻り値は件数だけで、設定値・メール本文・送信元などは返さない。
var SYSTEM_SETTINGS_VERIFICATION_SUITES_ = {
  core: ['defaultBusinessStaffLimit', 'trainingHistoryLookbackMonths', 'annualFeePaymentGuidance', 'annualFeeTransferAccount', 'memberTypeAnnualFees', 'membershipFeePublicVisible', 'membershipFeeNote', 'trainingDefaultFieldConfig', 'bulkMailAutoAttachFolderId', 'emailLogViewerRole', 'trainingFileFolderId', 'claimAttachmentFolderId'],
  publicPortal: ['publicPortalTrainingMenuEnabled', 'publicPortalMembershipMenuEnabled', 'publicPortalHeroBadgeEnabled', 'publicPortalHeroBadgeLabel', 'publicPortalPrivacyPolicyUrl', 'publicPortalHeroTitle', 'publicPortalHeroDescriptionEnabled', 'publicPortalHeroDescription', 'publicPortalMembershipBadgeEnabled', 'publicPortalMembershipBadgeLabel', 'publicPortalMembershipTitleEnabled', 'publicPortalMembershipTitle', 'publicPortalMembershipDescriptionEnabled', 'publicPortalMembershipDescription', 'publicPortalMembershipCtaLabel', 'publicPortalCompletionGuidanceVisible', 'publicPortalCompletionGuidanceTemplateIdWhenCredentialSent', 'publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSent', 'publicPortalCompletionLoginInfoBlockVisible', 'publicPortalCompletionLoginInfoVisible', 'publicPortalCompletionLoginInfoTemplateIdWhenCredentialSent', 'publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSent', 'publicPortalTrainingBadgeEnabled', 'publicPortalTrainingBadgeLabel', 'publicPortalTrainingTitleEnabled', 'publicPortalTrainingTitle', 'publicPortalTrainingDescriptionEnabled', 'publicPortalTrainingDescription', 'publicPortalTrainingCtaLabel', 'publicPortalMemberUpdateMenuEnabled', 'publicPortalMemberUpdateBadgeEnabled', 'publicPortalMemberUpdateBadgeLabel', 'publicPortalMemberUpdateTitleEnabled', 'publicPortalMemberUpdateTitle', 'publicPortalMemberUpdateDescriptionEnabled', 'publicPortalMemberUpdateDescription', 'publicPortalMemberUpdateCtaLabel', 'publicPortalWithdrawalMenuEnabled', 'publicPortalWithdrawalBadgeEnabled', 'publicPortalWithdrawalBadgeLabel', 'publicPortalWithdrawalTitleEnabled', 'publicPortalWithdrawalTitle', 'publicPortalWithdrawalDescriptionEnabled', 'publicPortalWithdrawalDescription', 'publicPortalWithdrawalCtaLabel', 'withdrawalConfirmationItems'],
  mail: ['credentialEmailEnabled', 'credentialEmailFrom', 'credentialEmailSubject', 'credentialEmailBody', 'indSuppEmailEnabled', 'bizRepEmailEnabled', 'bizRepEmailSubject', 'bizRepEmailBody', 'bizStaffEmailEnabled', 'bizStaffEmailSubject', 'bizStaffEmailBody', 'staffAddStaffEmailEnabled', 'staffAddStaffEmailSubject', 'staffAddStaffEmailBody', 'staffAddRepEmailEnabled', 'staffAddRepEmailSubject', 'staffAddRepEmailBody', 'applicationReceiptEnabled', 'applicationReceiptSubject', 'applicationReceiptBody', 'approvalNotificationEnabled', 'approvalNotificationSubject', 'approvalNotificationBody', 'rejectionNotificationEnabled', 'rejectionNotificationSubject', 'rejectionNotificationBody', 'trainingApplyReceiptSubject', 'trainingApplyReceiptBody', 'trainingReminderSubject', 'trainingReminderBody', 'authOtpSubject', 'authOtpBody', 'loginIdChangedSubject', 'loginIdChangedBody', 'contactEmailChangedSubject', 'contactEmailChangedBody', 'memberUpdateConfirmSubject', 'memberUpdateConfirmBody', 'withdrawalConfirmSubject', 'withdrawalConfirmBody', 'passwordResetSubject', 'passwordResetBody', 'mailDeliveryState', 'mailRedirectAllowlist', 'trainingApplyReceiptEnabled', 'trainingReminderEnabled', 'bulkMailEnabled', 'authOtpEnabled', 'memberUpdateConfirmEnabled', 'withdrawalConfirmEnabled', 'passwordResetEnabled', 'loginIdChangedEnabled', 'contactEmailChangedEnabled'],
  chat: ['chatMembershipNotificationEnabled', 'chatMembershipRequestEnabled', 'chatMembershipFinalEnabled', 'chatMembershipAnomalyEnabled', 'chatMembershipRequestBody', 'chatMembershipFinalBody', 'chatMembershipAnomalyBody'],
};



// 2026-12-19 docs/340 段 2（所要時間）: 1 回の要求の中で T_システム設定 を何度も読まないための写し。
// 使う側が beginSystemSettingsMemo_ で始め、endSystemSettingsMemo_ で終える（始めていなければ毎回読む・今まで通り）。
// 設定を書く要求の中では始めない（書いた後に古い値を返さないため）
var _systemSettingsMemo = null;
// 写しを作る（作っていなければ 1 回だけ読む）。first は同じキーの最初の行（getSystemSettingValue_ と同じ）、
// last は最後の行（getSystemSettingMap_ と同じ）
function systemSettingsMemoFor_(ss) {
  var memo = _systemSettingsMemo;
  if (!memo) return null;
  var id = '';
  try { id = String(ss.getId()); } catch (e) { return null; }
  if (memo.first && memo.ssId === id) return memo;
  var rows = getRowsAsObjects_(ss, 'T_システム設定');
  var first = {};
  var last = {};
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i]['設定キー'] || '');
    if (!k) continue;
    var v = rows[i]['設定値'];
    var text = (v === null || v === undefined) ? '' : String(v);
    if (!Object.prototype.hasOwnProperty.call(first, k)) first[k] = text;
    last[k] = text;
  }
  memo.ssId = id;
  memo.first = first;
  memo.last = last;
  return memo;
}

function getSystemSettingValue_(ss, key) {
  var memo = systemSettingsMemoFor_(ss);
  if (memo) return Object.prototype.hasOwnProperty.call(memo.first, key) ? memo.first[key] : '';
  var sheet = ss.getSheetByName('T_システム設定');
  if (!sheet) return '';
  var found = findRowByColumnValue_(sheet, '設定キー', key);
  if (!found) return '';
  var idx = found.columns['設定値'];
  // Boolean false は設定値として有効であり、未設定ではない。
  // `value || ''` にすると false が空文字へ化け、OFF の通知が送信される。
  var value = idx == null ? null : found.row[idx];
  return value === null || value === undefined ? '' : String(value);
}

// T_システム設定を1回の読み込みで全設定を {key: value} マップとして返す（N+1回避）
function getSystemSettingMap_(ss) {
  var memo = systemSettingsMemoFor_(ss);
  if (memo) {
    var copy = {};
    for (var mk in memo.last) if (Object.prototype.hasOwnProperty.call(memo.last, mk)) copy[mk] = memo.last[mk];
    return copy;
  }
  var rows = getRowsAsObjects_(ss, 'T_システム設定');
  var map = {};
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i]['設定キー'] || '');
    if (!k) continue;
    var v = rows[i]['設定値'];
    map[k] = (v === null || v === undefined) ? '' : String(v);
  }
  return map;
}

// 複数の設定を一括書き込み：読み2回＋書き1回で完結（N+1問題を解消）
// docs/307 S41（2026-10-24）: シートや列が無ければ止める。以前は黙って戻り、呼び出し元は「保存しました」と返した。
function batchUpsertSystemSettings_(ss, updates) {
  if (!updates || updates.length === 0) return;
  var sheet = ss.getSheetByName('T_システム設定');
  if (!sheet) throw new Error('T_システム設定 シートが無いため、設定を保存できませんでした。');
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) throw new Error('T_システム設定 に見出しが無いため、設定を保存できませんでした。');
  var headerValues = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var columns = {};
  for (var i = 0; i < headerValues.length; i++) {
    columns[String(headerValues[i] || '')] = i;
  }
  var keyCol = columns['設定キー'];
  var valueCol = columns['設定値'];
  var descCol = columns['説明'];
  var updatedAtCol = columns['更新日時'];
  if (keyCol === undefined || valueCol === undefined) {
    throw new Error('T_システム設定 に「設定キー」「設定値」の列が無いため、設定を保存できませんでした。');
  }
  var data = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
  // key → row index マップ
  var keyToIndex = {};
  for (var r = 0; r < data.length; r++) {
    var k = String(data[r][keyCol] || '');
    if (k) keyToIndex[k] = r;
  }
  var now = new Date().toISOString();
  var modified = false;
  var toAppend = [];
  for (var u = 0; u < updates.length; u++) {
    var upd = updates[u];
    if (keyToIndex[upd.key] !== undefined) {
      var ri = keyToIndex[upd.key];
      if (valueCol !== undefined) data[ri][valueCol] = upd.value;
      if (descCol !== undefined) data[ri][descCol] = upd.description || '';
      if (updatedAtCol !== undefined) data[ri][updatedAtCol] = now;
      modified = true;
    } else {
      toAppend.push(upd);
    }
  }
  // 変更行を一括書き戻し（1回の setValues）
  if (modified && data.length > 0) {
    sheet.getRange(2, 1, data.length, lastCol).setValues(data);
  }
  // 新規行はアペンド
  for (var ap = 0; ap < toAppend.length; ap++) {
    appendRowsByHeaders_(ss, 'T_システム設定', [{
      '設定キー': toAppend[ap].key,
      '設定値': toAppend[ap].value,
      '説明': toAppend[ap].description || '',
      '更新日時': now,
    }]);
  }
  invalidateSettingsCache_(); // docs/330 §4.2: 書いた後に設定のキャッシュを捨てる
}


// シート由来の設定値は文字列だけでなく Boolean になる場合がある。
// Boolean false を `|| true` で既定値へすり替えないよう、未設定だけを既定値にする。
function isSystemSettingValueEnabled_(raw, defaultValue) {
  if (raw === '' || raw === null || raw === undefined) return !!defaultValue;
  return String(raw).trim().toLowerCase() !== 'false';
}

function isSystemSettingEnabled_(ss, key, defaultValue) {
  return isSystemSettingValueEnabled_(getSystemSettingValue_(ss, key), defaultValue);
}

// ── マスタの選択肢（2026-10-19・operator 指示: DRY／ハードコード禁止／マスタは今後も増える） ──
// マスタ定義 にある M_ 表すべてを、同じ形で読む。1 列目がコード、2 列目が名称（どのマスタも同じ並び）。
// 有効フラグが false・削除フラグが true の行を除き、表示順に並べる。
// 画面の選択肢・名称、GAS の名称表はすべてここから引く。マスタ定義 に表を足せば、コードを変えずに乗る。
// 書き込みの検査は isKnownMasterCode_（シートを直接読む）を使う。こちらはキャッシュを通すため。
var MASTER_OPTIONS_CACHE_KEY_ = 'master_options_v1';
var MASTER_OPTIONS_CACHE_TTL_ = 600;
var MASTER_BOOKKEEPING_COLUMNS_ = ['表示順', '有効フラグ', '削除フラグ', '作成日時', '更新日時'];

function masterOptionsFromRows_(masterName, rows) {
  var columns = マスタ定義[masterName] || [];
  var codeCol = columns[0];
  var labelCol = columns[1];
  var extraCols = columns.slice(2).filter(function(c) { return MASTER_BOOKKEEPING_COLUMNS_.indexOf(c) < 0; });
  return rows
    .filter(function(r) {
      if (!String(r[codeCol] || '').trim()) return false;
      if (r['削除フラグ'] !== undefined && toBoolean_(r['削除フラグ'])) return false;
      if (r['有効フラグ'] !== undefined && !toBoolean_(r['有効フラグ'])) return false;
      return true;
    })
    .sort(function(a, b) { return Number(a['表示順'] || 0) - Number(b['表示順'] || 0); })
    .map(function(r) {
      var code = String(r[codeCol]).trim();
      var attrs = {};
      extraCols.forEach(function(c) { attrs[c] = r[c] === undefined ? '' : r[c]; });
      return { code: code, label: String(r[labelCol] || '').trim() || code, order: Number(r['表示順'] || 0), attrs: attrs };
    });
}

/** マスタ名 → 選択肢の配列（マスタ定義 の全表）。スクリプトキャッシュを通す */
// 1 回の実行の中では読んだ結果を覚えておく（行ごとの正規化で何度呼ばれてもキャッシュを引き直さない）
var MASTER_OPTIONS_MEMO_ = null;
function readAllMasterOptions_(ss) {
  if (MASTER_OPTIONS_MEMO_) return MASTER_OPTIONS_MEMO_;
  // 2026-11-12 docs/332 S1: 期限で消えるキャッシュは冷えた状態に効かない（権限名 1 つのために 34 表を 1 枚ずつ読み 7.2 秒）。
  // 完成品（プロパティ）に置き、作るときは REST 1 回で 34 表を読む
  var result = getOrBuildSnapshot_('masters', mastersSnapshotMaxAgeMs_(), function() {
    return buildAllMasterOptions_(ss || getOrCreateDatabase_());
  });
  MASTER_OPTIONS_MEMO_ = result;
  return result;
}

function buildAllMasterOptions_(db) {
  var names = Object.keys(マスタ定義);
  var result = {};
  var valuesList = fetchSheetsValuesBatch_(db, names.map(function(n) { return "'" + n + "'"; }), 'ROWS');
  if (valuesList) {
    for (var i = 0; i < names.length; i += 1) result[names[i]] = masterOptionsFromRows_(names[i], rowsFromValues_(valuesList[i]));
    return result;
  }
  names.forEach(function(name) {
    result[name] = masterOptionsFromRows_(name, getRowsAsObjects_(db, name));
  });
  return result;
}

/** 有効なコードか（キャッシュを通す。行ごとの正規化向け。1 件の書き込みの検査は isKnownMasterCode_） */
function hasMasterOption_(ss, masterName, code) {
  var value = String(code == null ? '' : code);
  return readMasterOptions_(ss, masterName).some(function(o) { return o.code === value; });
}

// 会員の発送方法・郵送先区分を、マスタに無い値のまま保存しない。
// 2026-10-19: 公開ポータルの変更申請が 'MAIL'（M_発送方法 に無い）を送り、承認でそのまま書かれていた。
function assertMemberMailingCodes_(ss, mailingCode, destinationCode) {
  if (mailingCode && !isKnownMasterCode_(ss, 'M_発送方法', mailingCode)) {
    throw new Error('発送方法の値が不正です: ' + mailingCode);
  }
  if (destinationCode && !isKnownMasterCode_(ss, 'M_郵送先区分', destinationCode)) {
    throw new Error('郵送先区分の値が不正です: ' + destinationCode);
  }
}

function readMasterOptions_(ss, masterName) {
  return readAllMasterOptions_(ss)[masterName] || [];
}

/** コードの表示名（マスタの名称）。マスタに無い・無効なコードはコードのまま返す */

/** マスタのシートを書き換えた関数は必ず呼ぶ（test:master-options が書き換える関数を見つけて確かめる） */
function invalidateMasterOptionsCache_() {
  MASTER_OPTIONS_MEMO_ = null;
  removeChunkedCache_(CacheService.getScriptCache(), MASTER_OPTIONS_CACHE_KEY_);
  markSnapshotStale_('masters'); // docs/332 S1
  // マスタ（会員種別の年会費を含む）は設定の中身でもある（docs/330 §4.2）
  invalidateSettingsCache_();
}

// ─── 2026-11-12 docs/330 §4: 設定のキャッシュ（表示のための読みだけ・TRD §3.2.2） ─────────────────
// 判断のための読み（getSystemSettings_：保存の競合確認・保存後の応答）は常に正本を読む。キャッシュするのは画面に出す読みだけ。
var SETTINGS_CACHE_MAX_CHARS_ = 30720; // 上限 90 KB ÷ 3（UTF-8 の日本語 1 文字は最大 3 バイト）
var ADMIN_SETTINGS_CACHE_TTL_SECONDS_ = 300;

function adminSettingsCacheKey_() { return 'settings_admin_v1:' + DB_SCHEMA_VERSION; }

// キャッシュにあればそれを、無ければ作って入れて返す。上限を超えうる値は入れずに警告する（黙って毎回作り直さない）。

// 設定の源（T_システム設定・M_*・T_画面文テンプレート）を書き換えたら呼ぶ。管理の設定のキャッシュを捨て、完成品に古い印を付ける。
// 公開ポータルの設定は公開プロジェクトの完成品 publicSettings（別プロジェクトのプロパティ）で、DB の最終更新日時と経過時間で追いつく（docs/332 §14）。
function invalidateSettingsCache_() {
  try {
    CacheService.getScriptCache().removeAll([adminSettingsCacheKey_()]);
  } catch (e) {}
  markSnapshotStale_('settings'); // docs/332 S1
}



/**
 * 画面へ渡すマスタ。管理は全表（属性つき）、公開・会員は名前を許可した表だけ・属性なし。
 * 公開側に属性（M_業務分類.単価 など）を出さないための許可リスト。新しいマスタは管理には自動で乗る。
 */
var PUBLIC_MASTER_NAMES_ = ['M_会員種別', 'M_発送方法', 'M_郵送先区分', 'M_職員権限', 'M_職員状態', 'M_会員状態'];
function masterOptionsForClient_(ss, scope) {
  var all = readAllMasterOptions_(ss);
  if (scope === 'ADMIN') return all;
  var result = {};
  PUBLIC_MASTER_NAMES_.forEach(function(name) {
    result[name] = (all[name] || []).map(function(o) { return { code: o.code, label: o.label, order: o.order }; });
  });
  return result;
}

// 会員種別の正本は M_会員種別。種別の検査・「全種別」の既定値・画面の会費欄と入会カードはここから引く。
// 金額が不正なときだけコード側の既定額（src/shared/memberTypes.mjs）。


// ── 設定・権限・マスタ・名簿の書式の書き込み（2026-12-20・docs/340 §14・TRD §3.3 W1〜W8・データ・IF §15.11）──────────
// 鍵の中で「読む → 確かめる → 書く計画 → 1 回の一括書き込み」。書く計画の関数（planFn(tx, ss)）は DB に直接書かない。
// recorded が真のもの（行を足す・削除・複製）は操作ID 必須で、本体と操作記録を同じ 1 回で書く（runRecordedOperation_）。
// 偽のもの（1 行の上書き保存・2 回書いても同じ）は記録を付けずに 1 回で書く（commitUnrecordedWrite_）。
// キャッシュの消去・監査ログ・Script Properties は、ここが返った後（鍵の外）で呼ぶ側が行う（W5）。

// 応答: 記録つきは結果の要約 + 書けた後の作用の結果 + operationId・alreadyApplied。記録なしは今の応答の形のまま

// 表を 1 回だけ読む（W8）。見出しを書く計画に渡し、行は { index（見出しの下の 0 始まり）, row（見出し → 値） } で返す。
// 表が無い・見出しが無いときは確かめられないので止める（W1）

// 書く列が表に無ければ 1 セルも書かずに止め、要確認通知に出す（W1・W6）

// 読んだ行の列を変える計画を積む（差分セルだけ）。表に無い列は書かない（必須の列は assertSettingsColumns_ で確かめる）。
// 読んだ行（found.row）も書いた後の内容に合わせる（応答を書いた後に読み直さずに作るため・W2）

// 行を足す計画を積み、読んだ表にも足す（応答を読み直さずに作るため）

// 設定（T_システム設定）の書く計画。キーの行があれば値・説明・更新日時を書き（同じキーが何行もあれば最後の行・batchUpsertSystemSettings_ と同じ）、
// 無ければ行を足す。同じ要求の中で同じキーが 2 回来たら後のものにする（行を 2 つ足さない）

// 書いた後の設定を、表を読み直さずに同じ実行の読み（getSystemSettingValue_・getSystemSettingMap_）へ渡す。
// 一括書き込みの後の SpreadsheetApp は古い内容を返す（TRD §3.3 W2）ので、書く計画に使った表から写しを作る。終えたら endSystemSettingsMemo_

// 監査ログ（別のスプレッドシート・一括書き込みに入らない）は書けた後・鍵の外で書く。書けなければ要確認通知で知らせ、
// 業務の書き込みは取り消さない（TRD §3.3 W2 の例外・docs/340 §9.3 E2）。書けたら true
// gas-src/05_core_drive.gs — Drive の共通部品（REST・公開用の共有ドライブ・機密側の確かめ）。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。
//
// 2026-11-29 docs/337: 公開ポータルに出すファイル（研修案内 PDF とサムネイル・公式 LINE 投稿の添付）は、
// 公開リンクを許す共有ドライブ「【システム】公開データ」の決まった場所に置く（docs/334 §9.1・案 A）。
// 個人のマイドライブには置かない（持ち主が抜けると消える・権限の意味があいまいになる）。

// 公開用の共有ドライブの ID（秘密ではない固定値）。正本はここ 1 か所で、保守ツール（90_ops_maintenance）も使う
var PUBLIC_ASSET_DRIVE_ID_ = '0AAdJXEXqX8ImUk9PVA';
var PUBLIC_ASSET_DRIVE_LABEL_ = '【システム】公開データ';
var PUBLIC_ASSET_SYSTEM_FOLDER_ = '協議会基幹システム';
var DRIVE_FOLDER_MIME_ = 'application/vnd.google-apps.folder';

// 公開用の共有ドライブに置いてよい用途（許可リスト）。キーはフォルダ名
var PUBLIC_ASSET_USES_ = {
  '研修案内状': { settingKey: 'TRAINING_FILE_FOLDER_ID', description: '研修ファイル保存先 Drive フォルダ ID（公開用の共有ドライブ）' },
  'LINE投稿資材': { settingKey: 'LINE_POST_ASSETS_FOLDER_ID', description: '公式LINE投稿の添付ファイル保存先 Drive フォルダ ID（公開用の共有ドライブ）' },
};

function driveRestGet_(pathAndQuery) {
  try {
    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/' + pathAndQuery, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
    });
    var code = res.getResponseCode();
    if (code !== 200) return { error: 'HTTP ' + code + ' ' + String(res.getContentText()).slice(0, 200) };
    return JSON.parse(res.getContentText());
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}


// 公開用の共有ドライブの中の場所（上から順の名前）。本番かステージングかはスクリプト ID で決める（TRD §1.8）

/**
 * 公開用の共有ドライブの標準の場所（協議会基幹システム/<本番|ステージング>/<use>）を探し、無い段は作って、
 * 設定（TRAINING_FILE_FOLDER_ID か LINE_POST_ASSETS_FOLDER_ID）へ保存する。設定画面のボタンから呼ぶ。
 * 確かめられないとき（探せない・同じ名前が 2 つ・公開ドライブの中に無い・監査ログに残せない）は止める（fail-closed）。
 * 共有ドライブのフォルダには setSharing を呼ばない（メンバーの権限を引き継ぐ）。
 */

/**
 * 公開ポータルに出すファイルを「リンクを知っている全員・閲覧」にする。読み直して公開になっていなければ、
 * 作ったファイルをゴミ箱へ移して止める（公開されないファイルが残り、公開ポータルで壊れて見えるのを防ぐ）。
 */

/**
 * 機密側の保存先（請求添付・一括メールの自動添付）が公開用の共有ドライブの中を指していないことを確かめる。
 * 指していれば止める。確かめられないときも止める（fail-closed・逆向きの取り違えを防ぐ）。
 */
function assertFolderNotInPublicDrive_(folderId, label) {
  var id = String(folderId || '').trim();
  if (!id) throw new Error(label + 'の保存先フォルダが空です。');
  var meta = driveRestGet_('files/' + encodeURIComponent(id) + '?fields=id,driveId&supportsAllDrives=true');
  if (meta.error) throw new Error(label + 'の保存先フォルダがどこにあるか確かめられません（' + id + '）: ' + meta.error);
  if (meta.driveId === PUBLIC_ASSET_DRIVE_ID_) {
    throw new Error(label + 'の保存先が公開用の共有ドライブを指しています（' + id + '）。個人情報を含むため、機密側のフォルダに設定し直してください。');
  }
}
// ── 操作ID と操作記録（2026-12-19・データ・IF §15・TRD §3.3 W1〜W3・W6・docs/340 段 1）────────────
//
// 全機能の書き込みが共有する部品。会員種別の移行（docs/316 §6）の形を、機能に依らない形にした。
//   1. 同じ操作ID の完了の記録があれば、本体を実行せずに記録した結果を返す（冪等・W3）
//   2. 本体は書き込み計画（tx）に予約するだけ。確かめるのはすべて予約の前（W1）
//   3. 本体の行と完了の記録を、Sheets API の 1 回の一括書き込みで書く（全部か無しか・W2）
//   4. 拒否は「データは変わっていません」、結果が不明なら完了の記録を API で読み、それでも見えなければ止める
//
// 鍵（LockService）はここでは取らない。上限を数える操作は呼ぶ側が「確かめる＋書く」の間だけ鍵を持つ（W7）。
// メール・Chat・キャッシュの消去は、ここが返った後で、呼ぶ側が鍵の外で行う（W5）。
// ※ build pruner の罠を避けるため、正規表現リテラルと引数名 action を使わない（gas-admin-tool §4）。

var OPERATION_RECORD_TABLE_ = 'T_操作記録';
var OPERATION_RECORD_RETENTION_DAYS_ = 90; // データ・IF §15.4

// 操作ID の形: 8〜64 文字の英数字とハイフン（画面が作る UUID）。空・形違いは受け付けない（fail-closed）
function normalizeOperationId_(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (!s) throw new Error('操作IDがありません。画面を開き直してから、もう一度お試しください。');
  if (s.length < 8 || s.length > 64) throw new Error('操作IDの形式が正しくありません。');
  for (var i = 0; i < s.length; i += 1) {
    var ch = s.charCodeAt(i);
    var ok = (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 45;
    if (!ok) throw new Error('操作IDの形式が正しくありません。');
  }
  return s;
}

// 完了の記録を探す（SpreadsheetApp で読む。一括書き込みより前・別の実行でだけ使う）。
// 表が無いときは「記録が無い」ではなく確かめられないので止める（W6）
function findOperationRecord_(ss, operationId) {
  if (!ss.getSheetByName(OPERATION_RECORD_TABLE_)) {
    throw new Error('操作記録の表（' + OPERATION_RECORD_TABLE_ + '）がありません。管理者に連絡してください。');
  }
  var rows = getRowsAsObjects_(ss, OPERATION_RECORD_TABLE_);
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i]['操作ID'] || '') === operationId) return rows[i];
  }
  return null;
}

function operationRecordResult_(record) {
  try {
    return JSON.parse(String(record['結果JSON'] || '{}')) || {};
  } catch (e) {
    return {};
  }
}

// 完了の記録を書き込み計画に予約する（本体と同じ 1 回の一括書き込みに入る）
function txRecordOperation_(tx, ctx, result) {
  txAppend_(tx, OPERATION_RECORD_TABLE_, {
    '操作ID': ctx.operationId,
    'action': ctx.actionName,
    '境界': ctx.boundary,
    '実行者': ctx.actorId || '',
    '結果JSON': JSON.stringify(result || {}),
    '実行日時': new Date().toISOString(),
  });
}

// 一括書き込みの結果が不明（5xx・応答なし）のとき、記録の表の A 列を Sheets API で読んで確かめる。
// 同じ実行の SpreadsheetApp は一括書き込みの後の内容を返さない（docs/317 P0）ので API で読む。
// 見えないだけでは未実行と断定しない（UNKNOWN を返す・docs/316 §6）
function confirmRecordAppliedViaApi_(ss, tableName, id) {
  try {
    var range = encodeURIComponent("'" + tableName + "'!A:A");
    var res = UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(ss.getId()) + '/values/' + range, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) return 'UNKNOWN';
    var values = (JSON.parse(res.getContentText() || '{}').values) || [];
    for (var i = 0; i < values.length; i += 1) if (String(values[i][0] || '') === id) return 'APPLIED';
    return 'UNKNOWN';
  } catch (e) {
    return 'UNKNOWN';
  }
}

/**
 * 記録つきで 1 つの操作を実行する。
 * ctx: { ss, operationId（normalizeOperationId_ 済み）, actionName, boundary, actorId }
 * planFn(tx): 確かめてから書き込み計画に予約し、画面を進める結果（個人情報を入れない）を返す。DB に直接書かない。
 * 戻り値: { result, alreadyApplied, operationId }
 */
function runRecordedOperation_(ctx, planFn) {
  // ctx.timing（任意）: 計測用に各段の終わりの時刻を入れる。結果には影響しない
  var marks = ctx.timing || {};
  // ctx.operationRows（任意）: 同じ鍵の中で読んだばかりの操作記録の行。あればそれから探す（表を読み直さない）
  var previous = null;
  if (ctx.operationRows) {
    for (var r = 0; r < ctx.operationRows.length; r += 1) {
      if (String(ctx.operationRows[r]['操作ID'] || '') === ctx.operationId) { previous = ctx.operationRows[r]; break; }
    }
  } else {
    previous = findOperationRecord_(ctx.ss, ctx.operationId);
  }
  marks.opRecordLookedUp = Date.now();
  if (previous) {
    // 同じ操作ID が別の操作・別の人・別の境界で届いた（画面の不具合か、使い回し）。記録を他人に見せない
    if (String(previous['action'] || '') !== ctx.actionName
        || String(previous['境界'] || '') !== ctx.boundary
        || String(previous['実行者'] || '') !== String(ctx.actorId || '')) {
      throw new Error('この操作IDは別の操作で使われています。画面を開き直してから、もう一度お試しください。');
    }
    return { result: operationRecordResult_(previous), alreadyApplied: true, operationId: ctx.operationId };
  }
  var tx = createSheetWriteTx_(ctx.ss);
  // ctx.headers（任意）: 同じ鍵の中で読んだばかりの見出し（表名 → 見出しの配列）。あれば表ごとに読み直さない
  if (ctx.headers) {
    for (var hName in ctx.headers) {
      if (Object.prototype.hasOwnProperty.call(ctx.headers, hName) && ctx.headers[hName] && ctx.headers[hName].length) {
        tx.headers[hName] = ctx.headers[hName].slice();
      }
    }
  }
  var result = planFn(tx) || {};
  txRecordOperation_(tx, ctx, result);
  marks.planned = Date.now();
  var commit = txCommit_(tx);
  marks.commitCalled = Date.now();
  if (commit.status === 'UNKNOWN' && confirmRecordAppliedViaApi_(ctx.ss, OPERATION_RECORD_TABLE_, ctx.operationId) === 'APPLIED') {
    commit.status = 'APPLIED';
  }
  if (commit.status === 'NOT_APPLIED') {
    throw new Error('反映できませんでした。データは変わっていません。時間をおいて、もう一度お試しください。');
  }
  if (commit.status !== 'APPLIED') {
    throw new Error('結果を確認できませんでした（操作ID: ' + ctx.operationId + '）。画面を開き直して状態を確かめてから、必要な場合だけもう一度お試しください。');
  }
  return { result: result, alreadyApplied: false, operationId: ctx.operationId };
}

// 計画の中で断る（データは変わっていない）ときに投げる。呼ぶ側は e.operationRefusal を答えとしてそのまま返す。
// 断りの形（{ success:false, error } など）は機能ごとに今の形を保つ（2026-12-19・docs/340 §9.5）

/**
 * 操作記録を付けない書き込みを 1 回の一括書き込みで書く（TRD §3.3 W2・データ・IF §15.1 の対象外の操作）。
 * 1 行の上書き保存のように、2 回書いても結果が同じものに使う。結果が不明なら、送り直してよいことを伝えて止める。
 */

// 実行者: サーバーが確かめた本人だけを使う（payload の申告は信じない）。
// 管理はログインID、会員は職員ID（事業所の職員）か会員ID、公開は空
function operationActorOf_(parsedPayload) {
  var p = parsedPayload || {};
  if (APP_SECURITY_BOUNDARY === 'admin') {
    var loginId = p.__adminSession && p.__adminSession.loginId ? String(p.__adminSession.loginId) : '';
    if (!loginId) throw new Error('操作した本人を確かめられません。ログインし直してください。');
    return 'A:' + loginId;
  }
  if (APP_SECURITY_BOUNDARY === 'member') {
    var ms = p.__memberSession || null;
    if (ms && ms.staffId) return 'S:' + String(ms.staffId);
    if (ms && ms.memberId) return 'M:' + String(ms.memberId);
    throw new Error('操作した本人を確かめられません。ログインし直してください。');
  }
  return '';
}

// 結果の照会（読むだけ・画面が通信の失敗のときだけ呼ぶ）。同じ境界・同じ人の記録にだけ答える
function getOperationResult_(parsedPayload) {
  var operationId = normalizeOperationId_(parsedPayload && parsedPayload.operationId);
  var actorId = operationActorOf_(parsedPayload);
  var record = findOperationRecord_(getOrCreateDatabase_(), operationId);
  if (!record || String(record['境界'] || '') !== APP_SECURITY_BOUNDARY || String(record['実行者'] || '') !== actorId) {
    return { found: false, operationId: operationId };
  }
  return { found: true, operationId: operationId, result: operationRecordResult_(record) };
}

// 保持期間（90 日）を過ぎた操作記録を物理削除する（日次ジョブ dailyWithdrawalPolicyTrigger から・データ・IF §15.4）。
// 実行日時が読めない行は消さない（確かめられないものは消さない）。表がまだ無い（スキーマ整備の前）なら何もしない
// gas-src/10_api_entry.gs — 入口（doGet・processApiRequest）・境界・メニュー権限。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

function doGet(e) {
  try {
    initializeSchemaIfNeeded_();
  } catch (ex) {
    // UI表示を優先し、初期化失敗時もWebアプリは返す
  }

  // v251: scriptId でプロジェクトを識別し配信ページを固定。各 split は自身の HTML のみを返す。
  // v376.32: 公開ポータルは URL パラメータでディープリンクする（下部で __DEEPLINK__ を注入）。
  // AGENTS §3: Script ID は Script Properties の SCRIPT_ID_MEMBER / SCRIPT_ID_ADMIN /
  // SCRIPT_ID_PUBLIC で上書き可能（未設定時は現行3プロジェクトの既定値。移行時にコード改変不要）。
  var routeIdMember = '1ZKFJKNr4IzbguZvO4KbtSOE1BzkrzOG8OV2tF0RFdk28EnZTCL4Sx3dJ';
  var routeIdAdmin  = '1tlBJ-OJjqNQQxzb5tY3iRUlS4DmQD9sYqw5j842tXD1SPVHutBUeKTRi';
  var routeIdPublic = '11YRlyWVgWRFw5_zByfLnA_vUlZzLeBSgiaanQCvZZoHMAfay8yK7RdkL';
  try {
    var routeProps = PropertiesService.getScriptProperties();
    routeIdMember = routeProps.getProperty('SCRIPT_ID_MEMBER') || routeIdMember;
    routeIdAdmin  = routeProps.getProperty('SCRIPT_ID_ADMIN')  || routeIdAdmin;
    routeIdPublic = routeProps.getProperty('SCRIPT_ID_PUBLIC') || routeIdPublic;
  } catch (routeErr) {}
  var SCRIPT_ID_ROUTES = {};
  SCRIPT_ID_ROUTES[routeIdMember] = { file: 'index',        title: '会員マイページ｜枚方市ケアマネ協議会',          favicon: 'member' };
  SCRIPT_ID_ROUTES[routeIdAdmin]  = { file: 'index',        title: '管理者ポータル｜枚方市ケアマネ協議会',          favicon: 'member' };
  SCRIPT_ID_ROUTES[routeIdPublic] = { file: 'index_public', title: '研修・入会申込ポータル｜枚方市ケアマネ協議会', favicon: 'public' };
  var route = SCRIPT_ID_ROUTES[ScriptApp.getScriptId()]
    || { file: 'index_public', title: '研修・入会申込ポータル｜枚方市ケアマネ協議会', favicon: 'public' };

  // GAS は外側 iframe で配信するため、HTML 内の <meta viewport> は無視される。
  // モバイル表示（白ページ防止／レスポンシブ動作）には server-side addMetaTag が必須。
  var rawHtml = HtmlService.createHtmlOutputFromFile(route.file).getContent();

  // exec URL を client へ注入する。GAS の二重 iframe では window.location が
  // 内側 iframe を指すため、共有リンク生成は ScriptApp.getService().getUrl() を正本にする。
  try {
    var appUrl = ScriptApp.getService().getUrl();
    if (appUrl) {
      rawHtml = '<script>window.__APP_URL__=' + JSON.stringify(appUrl) + ';</script>' + rawHtml;
    }
  } catch (ex) {
    // getUrl() 失敗時は注入をスキップ
  }

  // v376.32: ディープリンク用 URL パラメータを許可制で client へ注入する。
  //   ?t=<研修ID> → 該当研修の申込画面へ直行 / ?p=<page> → 指定画面へ直行。
  //   GAS 予約語 c / sid は使わない（使用すると 405）。deny-by-default で既知キーのみ反映。
  try {
    var dlParams = (e && e.parameter) || {};
    var deepLink = {};
    var dlT = sanitizeDeepLinkValue_(dlParams.t);
    if (dlT) deepLink.t = dlT;
    var dlP = sanitizeDeepLinkValue_(dlParams.p);
    if (dlP) deepLink.p = dlP;
    rawHtml = '<script>window.__DEEPLINK__=' + JSON.stringify(deepLink) + ';</script>' + rawHtml;
  } catch (ex) {
    // パラメータ解釈失敗時はディープリンクなしで通常起動
  }

  // 2026-11-15 docs/332 §13・TRD §1.3.1: 管理画面は閲覧者を確かめ、完成品を読むだけで初期データを埋め込む（API 0 本で描く）。
  // 公開・会員の build はこの塊ごと削る（removeIfBlock 'adminBootRoute'）。失敗しても今までの API の経路で起動する。
  var adminBootRoute = APP_SECURITY_BOUNDARY === 'admin';
  
  // 2026-11-29 docs/332 §14・TRD §1.3.1: 公開ポータルは完成品（設定・研修の候補）を読むだけで埋め込む（API 0 本で描く）。
  // 管理・会員の build はこの塊ごと削る（removeIfBlock 'publicBootRoute'）。失敗しても今までの API の経路で起動する。
  var publicBootRoute = APP_SECURITY_BOUNDARY === 'public';
  
  // docs/248 M1 是正（2026-07-05）: ALLOWALL は第三者サイト埋込を想定する公開ポータルのみ。
  // member/admin は clickjacking/UI redressing 面を閉じるため DEFAULT（外部 frame 埋込拒否）。
  var xframeMode = route.file === 'index_public'
    ? HtmlService.XFrameOptionsMode.ALLOWALL
    : HtmlService.XFrameOptionsMode.DEFAULT;
  var output = HtmlService.createHtmlOutput(rawHtml)
    .setTitle(route.title)
    .setXFrameOptionsMode(xframeMode)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');

  try {
    var MEMBER_PNG_B64 =
      'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAATUlEQVR42mOQ9btBU8Qwa' +
      'sGoBUjoPxKgsgX/cQDqWPAfLxi14D8RYDQOaG4BzfMBPXLyaGk6agGpFvynABC24D/FY' +
      'KB9MGrBaEYjHQEAAxOEvw9kj6UAAAAASUVORK5CYII=';
    var PUBLIC_PNG_B64 =
      'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAUUlEQVR42mNgnZZJU8Qwa' +
      'sHIs+A/xYCwD6hoOs4gopbpA2cBGXaQnIpobgFJdpCZD2huAZF2UJSTaWjB0E9Fw84C' +
      'MhSMWjBqwdC3YLThRTcLALH0a/3mcrRMAAAAAElFTkSuQmCC';
    output.setFaviconUrl('data:image/png;base64,' + (route.favicon === 'public' ? PUBLIC_PNG_B64 : MEMBER_PNG_B64));
  } catch (ex) {}

  return output;
}

/**
 * v376.32: ディープリンク用 URL パラメータ値の sanitize。
 * deny-by-default。英数・ハイフン・アンダースコアのみ許可し最大 80 文字。
 * 研修ID(UUID) / ページキー(training-list 等) を想定し、注入・XSS の余地を断つ。
 * ※ build pruner 対策で正規表現リテラルは使わない（MEMORY: build_pruner_regex_action_traps）。
 */
function sanitizeDeepLinkValue_(raw) {
  if (raw == null) return '';
  var s = String(raw).trim();
  if (!s) return '';
  if (s.length > 80) s = s.slice(0, 80);
  var allowed = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  for (var i = 0; i < s.length; i++) {
    if (allowed.indexOf(s.charAt(i)) === -1) return '';
  }
  return s;
}

/**
 * v217: ファビコン PNG を Drive にアップロードして公開し、Script Properties に記録する。
 *
 * ★ 実行方法: Apps Script エディタ（script.google.com）でこの関数を選択して「実行」ボタンを押す。
 *   - clasp run からは DriveApp が動作しないため必ずエディタから実行すること。
 *   - 初回のみ実行。再実行しても既存 ID をそのまま返す（上書きしない）。
 *   - 実行後に doGet() が Drive URL を使ってファビコンを設定する。
 */

var APP_SECURITY_BOUNDARY = 'member';

var PUBLIC_ALLOWED_ACTIONS = {};

var MEMBER_ALLOWED_ACTIONS = {
  memberLogin: true,
  requestPasswordReset: true,
  completePasswordReset: true,
  getMemberPortalData: true,
  updateMemberSelf: true,
  changePassword: true,
  applyTraining: true,
  cancelTraining: true,
  withdrawSelf: true,
  cancelWithdrawalSelf: true,
  // v295: 役員自己サービス（役員のみ — サーバー側で isActiveOfficer_ を追加検証）
  getMyOfficerStatus: true,
  saveMyBankAccount: true,
  // v296: 請求（役員のみ — サーバー側で isActiveOfficer_ を追加検証）
  getMyClaims: true,
  submitClaim: true,
  deleteMyClaim: true,
  uploadClaimAttachment: true,
  removeClaimAttachment: true,
  // v331: 請求フォームの選択肢（組織・役職・業務分類）。2026-11-29（docs/307 B20）: 会員の経路は現役役員だけ・画面が使う列だけ（getOfficerMasterDataForRequest_）
  getOfficerMasterData: true,
  // v344: 案内PDFサムネイルを Drive proxy 経由で取得（drive.google.com/uc?... の hotlink 制限回避）。
  // ファイルは ANYONE_WITH_LINK 共有で既に公開済みのため、追加リーク無し。
  getFileThumbnail: true,
  // 2026-12-19 データ・IF §15: 操作ID で結果を照会する（読み取りのみ・同じ会員の記録にだけ答える）
  getOperationResult: true,
};

// 管理者ログイン専用アクション: Session.getActiveUser() による自己完結型認証のため、
// 事前の admin session 検証を必要としない。関数内で認証を完結させる。
var ADMIN_LOGIN_ACTIONS = {};

// docs/246 Phase 1-A: メニュー単位 RBAC の認可レジストリ。
// 以下 4 vars は build 時に scripts/menu-registry.mjs の serializeMenuRegistryForGas() で
// 上書き注入される。ここではソースの parse 健全性のために空の placeholder を置いている。
// 単一情報源は scripts/menu-registry.mjs（frontend からも import）。
// __MENU_REGISTRY_BUILD_INJECT_START__
var MENU_REGISTRY = [
  {
    "id": "members-list",
    "label": "会員一覧",
    "group": "会員管理"
  },
  {
    "id": "change-requests",
    "label": "変更申請管理",
    "group": "会員管理"
  },
  {
    "id": "annual-fee",
    "label": "年会費管理",
    "group": "財務・帳票"
  },
  {
    "id": "payment-history",
    "label": "支払い履歴管理",
    "group": "財務・帳票"
  },
  {
    "id": "claim-management",
    "label": "請求管理",
    "group": "財務・帳票"
  },
  {
    "id": "roster-export",
    "label": "名簿出力",
    "group": "財務・帳票"
  },
  {
    "id": "mailing-list-export",
    "label": "宛名リスト出力",
    "group": "財務・帳票"
  },
  {
    "id": "training-manage",
    "label": "研修管理",
    "group": "研修・通知"
  },
  {
    "id": "bulk-mail",
    "label": "一括メール送信",
    "group": "研修・通知"
  },
  {
    "id": "line-post",
    "label": "公式LINE投稿依頼",
    "group": "研修・通知"
  },
  {
    "id": "line-post-manage",
    "label": "公式LINE投稿 管理（全件閲覧・投稿済みマーク）",
    "group": "研修・通知"
  },
  {
    "id": "officer-management",
    "label": "役員管理",
    "group": "組織管理"
  },
  {
    "id": "admin-settings",
    "label": "システム設定",
    "group": "システム"
  },
  {
    "id": "data-export",
    "label": "データ出力（CSV）",
    "group": "システム"
  },
  {
    "id": "system-permissions",
    "label": "権限管理",
    "group": "システム",
    "masterOnly": true
  },
  {
    "id": "data-management",
    "label": "データ管理",
    "group": "システム",
    "masterOnly": true
  },
  {
    "id": "common-shared",
    "label": "共通機能（共有メモ参照・PDFサムネ・データ取得）",
    "group": "共通"
  }
];
var ACTION_TO_MENU = {
  "updateMember": "members-list",
  "getMemberAuthAccounts": "members-list",
  "adminResetMemberPassword": "members-list",
  "adminUnlockMemberAccount": "members-list",
  "adminIssueMemberCredential": "members-list",
  "withdrawMember": "members-list",
  "scheduleWithdrawMember": "members-list",
  "cancelScheduledWithdraw": "members-list",
  "removeStaffFromOffice": "members-list",
  "updateStaff": "members-list",
  "getAdminPersonList": "members-list",
  "updatePersonsBatch": "members-list",
  "convertMemberType": "members-list",
  "getMemberConversionResult": "members-list",
  "getAdminChangeRequests": "change-requests",
  "approveAdminChangeRequest": "change-requests",
  "rejectAdminChangeRequest": "change-requests",
  "getAnnualFeeAdminData": "annual-fee",
  "saveAnnualFeeRecord": "annual-fee",
  "saveAnnualFeeRecordsBatch": "annual-fee",
  "getPaymentHistory": "payment-history",
  "savePayment": "payment-history",
  "deletePayment": "payment-history",
  "getAdminBankAccount": "payment-history",
  "saveAdminBankAccount": "payment-history",
  "deleteAdminBankAccount": "payment-history",
  "getClaims": "claim-management",
  "approveClaim": "claim-management",
  "rejectClaim": "claim-management",
  "adminDeleteClaim": "claim-management",
  "getRosterFieldDictionary": "roster-export",
  "getRosterDesignerData": "roster-export",
  "loadRosterTemplatesV2": "roster-export",
  "saveRosterTemplateV2": "roster-export",
  "deleteRosterTemplateV2": "roster-export",
  "duplicateRosterTemplateV2": "roster-export",
  "getMailingListTargets": "mailing-list-export",
  "generateMailingListExcel": "mailing-list-export",
  "saveTraining": "training-manage",
  "softDeleteTraining": "training-manage",
  "restoreTraining": "training-manage",
  "uploadTrainingFile": "training-manage",
  "regenerateThumbnailForTraining": "training-manage",
  "setupTrainingFileFolder": "training-manage",
  "setupLinePostAssetsFolder": "admin-settings",
  "getTrainingManagementData": "training-manage",
  "getTrainingApplicants": "training-manage",
  "sendTrainingReminder": "training-manage",
  "getAdminEmailAliases": "training-manage",
  "sendTrainingMail": "training-manage",
  "generateTrainingEmail": "training-manage",
  "getTrainingRosterDetail": "training-manage",
  "saveAttendance": "training-manage",
  "saveAttendanceBatch": "training-manage",
  "addRosterEntry": "training-manage",
  "addGuestRosterEntry": "training-manage",
  "cancelRosterEntry": "training-manage",
  "updateRosterEntry": "training-manage",
  "getTrainingStats": "training-manage",
  "getMembersForBulkMail": "bulk-mail",
  "sendBulkMemberMail": "bulk-mail",
  "getEmailSendLog": "bulk-mail",
  "getCredentialEmailTemplates": "bulk-mail",
  "saveCredentialEmailTemplate": "bulk-mail",
  "deleteCredentialEmailTemplate": "bulk-mail",
  "listExportableTables": "data-export",
  "exportTableCsv": "data-export",
  "listRegulations": "admin-settings",
  "saveRegulation": "admin-settings",
  "saveRegulationsBatch": "admin-settings",
  "deleteRegulation": "admin-settings",
  "listMailTemplates": "admin-settings",
  "saveMailTemplate": "admin-settings",
  "deleteMailTemplate": "admin-settings",
  "getBulkMailTemplates": "bulk-mail",
  "saveBulkMailTemplate": "bulk-mail",
  "deleteBulkMailTemplate": "bulk-mail",
  "listLinePostRequests": "line-post",
  "getLinePostRequest": "line-post",
  "saveLinePostRequest": "line-post",
  "uploadLinePostAttachment": "line-post",
  "transitionLinePostRequest": "line-post",
  "deleteLinePostRequest": "line-post",
  "getOfficerMasterData": "officer-management",
  "saveOrganization": "officer-management",
  "deleteOrganization": "officer-management",
  "saveOfficerRole": "officer-management",
  "deleteOfficerRole": "officer-management",
  "savePaymentType": "officer-management",
  "deletePaymentType": "officer-management",
  "saveWorkCategory": "officer-management",
  "deleteWorkCategory": "officer-management",
  "getOfficerManagementData": "officer-management",
  "assignOfficer": "officer-management",
  "resignOfficer": "officer-management",
  "updateOfficerLinkage": "officer-management",
  "updateOfficerRecord": "officer-management",
  "getDbInfo": "admin-settings",
  "getSystemSettings": "admin-settings",
  "checkSystemSettingsPatch": "admin-settings",
  "updateSystemSettings": "admin-settings",
  "saveScreenTextTemplate": "admin-settings",
  "deleteScreenTextTemplate": "admin-settings",
  "getAdminDashboardData": "admin-settings",
  "getAdminInitData": "admin-settings",
  "getAdminPermissionData": "system-permissions",
  "saveAdminPermission": "system-permissions",
  "deleteAdminPermission": "system-permissions",
  "listRoles": "system-permissions",
  "saveRole": "system-permissions",
  "deleteRole": "system-permissions",
  "duplicateRole": "system-permissions",
  "seedDemoData": "data-management",
  "searchMembersForDelete": "data-management",
  "previewDeleteMember": "data-management",
  "executeDeleteMember": "data-management",
  "getDeleteLogs": "data-management",
  "repairDuplicateStaffRecords": "data-management",
  "repairTrainingApplicationApplicantIds": "data-management",
  "repairMemberCareManagerDuplicates": "data-management",
  "backupMigrationTargets": "data-management",
  "fetchAllData": "common-shared",
  "getSharedMemo": "common-shared",
  "getFileThumbnail": "common-shared",
  "getOperationResult": "common-shared",
  "saveSharedMemo": "admin-settings"
};
var LEGACY_ROLE_TO_MENUS = {
  "ADMIN": [
    "members-list",
    "change-requests",
    "annual-fee",
    "payment-history",
    "claim-management",
    "roster-export",
    "mailing-list-export",
    "training-manage",
    "bulk-mail",
    "line-post",
    "line-post-manage",
    "officer-management",
    "admin-settings",
    "system-permissions",
    "common-shared"
  ],
  "TRAINING_MANAGER": [
    "training-manage",
    "common-shared"
  ],
  "TRAINING_REGISTRAR": [
    "training-manage",
    "common-shared"
  ],
  "GENERAL": [
    "common-shared"
  ]
};
var LEGACY_ROLE_TRAINING_SCOPE = {
  "MASTER": "ALL",
  "ADMIN": "ALL",
  "TRAINING_MANAGER": "ALL",
  "TRAINING_REGISTRAR": "OWN",
  "GENERAL": "ALL"
};
var INITIAL_ROLE_DEFINITIONS = [
  {
    "roleId": "role-master-builtin",
    "roleName": "MASTER",
    "description": "マスター（全権・組込・編集削除不可）",
    "legacyCode": "MASTER",
    "allowedMenus": [],
    "trainingEditScope": "ALL",
    "isBuiltIn": true,
    "isMaster": true,
    "sortOrder": 1
  },
  {
    "roleId": "role-admin-initial",
    "roleName": "管理者",
    "description": "管理者（Phase 1-A 互換マッピング — 権限管理含む全機能）",
    "legacyCode": "ADMIN",
    "allowedMenus": [
      "members-list",
      "change-requests",
      "annual-fee",
      "payment-history",
      "claim-management",
      "roster-export",
      "mailing-list-export",
      "training-manage",
      "bulk-mail",
      "line-post",
      "line-post-manage",
      "officer-management",
      "admin-settings",
      "system-permissions",
      "common-shared"
    ],
    "trainingEditScope": "ALL",
    "isBuiltIn": false,
    "isMaster": false,
    "sortOrder": 10
  },
  {
    "roleId": "role-training-manager-initial",
    "roleName": "研修管理者",
    "description": "研修管理者（研修管理 + 共通機能）",
    "legacyCode": "TRAINING_MANAGER",
    "allowedMenus": [
      "training-manage",
      "common-shared"
    ],
    "trainingEditScope": "ALL",
    "isBuiltIn": false,
    "isMaster": false,
    "sortOrder": 20
  },
  {
    "roleId": "role-training-registrar-initial",
    "roleName": "研修登録者",
    "description": "研修登録者（自登録研修のみ編集可・OWN scope）",
    "legacyCode": "TRAINING_REGISTRAR",
    "allowedMenus": [
      "training-manage",
      "common-shared"
    ],
    "trainingEditScope": "OWN",
    "isBuiltIn": false,
    "isMaster": false,
    "sortOrder": 30
  },
  {
    "roleId": "role-general-initial",
    "roleName": "一般",
    "description": "一般（admin login 不可・予約）",
    "legacyCode": "GENERAL",
    "allowedMenus": [
      "common-shared"
    ],
    "trainingEditScope": "ALL",
    "isBuiltIn": false,
    "isMaster": false,
    "sortOrder": 90
  }
];
var LEGACY_CODE_TO_INITIAL_ROLE_ID = {
  "MASTER": "role-master-builtin",
  "ADMIN": "role-admin-initial",
  "TRAINING_MANAGER": "role-training-manager-initial",
  "TRAINING_REGISTRAR": "role-training-registrar-initial",
  "GENERAL": "role-general-initial"
};
// __MENU_REGISTRY_BUILD_INJECT_END__

// docs/246 Phase 1-A: action 認可判定（legacy 権限コード ベース）。
// Phase 2 hotfix v376.28.2: 主要パスは isActionAllowedForSession_ へ移行。
// この関数は snapshot test / fallback パス用に残置（直接呼び出し非推奨）。

// docs/246 Phase 2 hotfix v376.28.2: 認可は checkAdminBySession_ で解決済の
// session (isMaster + allowedMenus) を直接参照する。これにより:
//   - whitelist.ロールID が埋まっていれば T_権限ロール の値が authoritative
//   - 無ければ legacy 権限コードからの fallback（Phase 1-B fallback chain と整合）
//   - カスタムロールの allowedMenus が実トラフィックの認可判定に反映される
// MASTER は session.isMaster=true により従来通り全許可（user 確認済の設計意図）。

var ADMIN_ACTION_PERMISSIONS = {};

function getActionRegistryForCurrentApp_() {
  if (APP_SECURITY_BOUNDARY === 'public') {
    return {
      publicActions: PUBLIC_ALLOWED_ACTIONS,
      memberActions: {},
      adminLoginActions: {},
      adminPermissions: {},
    };
  }
  if (APP_SECURITY_BOUNDARY === 'member') {
    return {
      publicActions: {},
      memberActions: MEMBER_ALLOWED_ACTIONS,
      adminLoginActions: {},
      adminPermissions: {},
    };
  }
  if (APP_SECURITY_BOUNDARY === 'admin') {
    return {
      publicActions: {},
      memberActions: {},
      adminLoginActions: ADMIN_LOGIN_ACTIONS,
      adminPermissions: ADMIN_ACTION_PERMISSIONS,
    };
  }
  return { publicActions: {}, memberActions: {}, adminLoginActions: {}, adminPermissions: {} };
}

// 2026-11-12 docs/325 手順 0b（一度きり・段 1 のリリースで撤去）: web app 経由で部品ごとの時間を計る。
// 依頼に __profile: true があるときだけ、時間の内訳（部品名と ms だけ・値は含めない）をログへ 1 行出す。
// 応答は変えない。ログを読めるのはスクリプトの編集者だけ。
var _apiProfile = null;
function apiProfileMark_(label) {
  if (_apiProfile) _apiProfile.marks.push([label, Date.now() - _apiProfile.t0]);
}
function flushApiProfile_(action) {
  var p = _apiProfile;
  _apiProfile = null;
  if (!p) return;
  console.log('[apiProfile] ' + JSON.stringify({
    action: action,
    boundary: APP_SECURITY_BOUNDARY,
    evalMs: p.t0 - API_PROFILE_EVAL_STARTED_AT_MS_,
    totalMs: Date.now() - p.t0,
    marks: p.marks,
  }));
}

function processApiRequest(action, payload) {
  var apiEnteredAtMs = Date.now();
  _apiProfile = null;
  try {
    var parsedPayload = parsePayload_(payload) || {};
    var profileRequested = parsedPayload.__profile === true;
    delete parsedPayload.__profile;
    var actionRegistry = getActionRegistryForCurrentApp_();
    // ロール視点プレビューのロールID。業務処理へは渡さない。
    var previewRoleId = String(parsedPayload.__previewRoleId || '').trim();
    delete parsedPayload.__previewRoleId;
    var isPublicAction = !!actionRegistry.publicActions[action];
    var isMemberAction = !!actionRegistry.memberActions[action];
    var isAdminLoginAction = !!actionRegistry.adminLoginActions[action];
    var requiredPerms = actionRegistry.adminPermissions[action];
    if (!isPublicAction && !isMemberAction && !isAdminLoginAction && !requiredPerms) {
      return JSON.stringify({ success: false, error: 'unsupported_action' });
    }
    // 許可リストにある action だけ計る（ログに任意の文字列を残さない）
    if (profileRequested) {
      _apiProfile = { t0: apiEnteredAtMs, marks: [] };
      apiProfileMark_('parsed');
    }
        // 会員セッショントークン検証: ログイン以外の MEMBER_ALLOWED_ACTIONS は
    // サーバー側セッションキャッシュからのみ principal を解決し、クライアント申告を信頼しない
    var LOGIN_ONLY_MEMBER_ACTIONS = { memberLogin: true, requestPasswordReset: true, completePasswordReset: true };
    if (isMemberAction && !LOGIN_ONLY_MEMBER_ACTIONS[action]) {
      var memberToken = String(parsedPayload.sessionToken || '').trim();
      if (!memberToken) {
        return JSON.stringify({ success: false, error: 'member_unauthorized' });
      }
      var cachedMemberSession = CacheService.getScriptCache().get('ms_' + memberToken);
      if (!cachedMemberSession) {
        return JSON.stringify({ success: false, error: 'member_session_expired' });
      }
      var memberSession = JSON.parse(cachedMemberSession);
      // クライアント申告の識別子をサーバー検証済み値で上書きして IDOR を防止する
      parsedPayload.loginId = memberSession.loginId;
      parsedPayload.memberId = memberSession.memberId;
      parsedPayload.staffId = memberSession.staffId || '';
      parsedPayload.__memberSession = memberSession;
      apiProfileMark_('memberSession');
    }
    // ─────────────────────────────────────────────────────────

    // 2026-12-19 データ・IF §15: 操作ID で結果を照会する（3 境界共通・読むだけ）。
    // 本人はここまでで確かめた __adminSession / __memberSession から決める（payload の申告は信じない）
    if (action === 'getOperationResult') {
      return JSON.stringify({ success: true, data: getOperationResult_(parsedPayload) });
    }



    // v150: 管理者初期データ統合API（dashboard + settings を1回のround-tripで返す）


    if (action === 'getMemberPortalData') {
      return JSON.stringify({
        success: true,
        data: getMemberPortalData_(parsedPayload),
      });
    }

    // v295: 役員自己サービス（sessionToken 検証済み → payload.memberId 確定済み）
    if (action === 'getMyOfficerStatus') {
      return JSON.stringify({ success: true, data: getMemberOfficerStatus_(parsedPayload) });
    }
    if (action === 'saveMyBankAccount') {
      return JSON.stringify({ success: true, data: saveMemberBankAccount_(parsedPayload) });
    }
    // v296: 請求（役員のみ）
    if (action === 'getMyClaims') {
      return JSON.stringify({ success: true, data: getMyClaims_(parsedPayload) });
    }
    if (action === 'submitClaim') {
      return JSON.stringify({ success: true, data: saveClaim_(parsedPayload) });
    }
    if (action === 'deleteMyClaim') {
      return JSON.stringify({ success: true, data: deleteMyClaim_(parsedPayload) });
    }
    if (action === 'uploadClaimAttachment') {
      return JSON.stringify({ success: true, data: uploadClaimAttachment_(parsedPayload) });
    }
    if (action === 'removeClaimAttachment') {
      return JSON.stringify({ success: true, data: removeClaimAttachment_(parsedPayload) });
    }

    // 2026-12-20（docs/340 §11・データ・IF §15.8）: 会員・職員の管理の書き込みは操作ID 必須・1 回の一括書き込み。
    // Chat の確定通知は関数の中で、書けた後・新しく書いたときだけ出す（同じ操作ID の 2 回目に出さない）






    // 2026-10-31: 移行の応答が失われたときの照会（読むだけ・docs/316 §6）






    if (action === 'updateMemberSelf') {
      return JSON.stringify({ success: true, data: updateMemberSelfByPrincipal_(parsedPayload) });
    }

    if (action === 'changePassword') {
      return JSON.stringify({ success: true, data: changePassword_(parsedPayload) });
    }




    if (action === 'requestPasswordReset') {
      return JSON.stringify({ success: true, data: requestPasswordReset_(parsedPayload) });
    }

    if (action === 'completePasswordReset') {
      return JSON.stringify({ success: true, data: completePasswordReset_(parsedPayload) });
    }

    if (action === 'memberLogin') {
      return JSON.stringify({ success: true, data: memberLogin_(parsedPayload) });
    }


    // 2026-11-15 docs/332 §13・データ・IF §5.6: doGet の埋め込みで描いた後に 1 回だけ。ログイン成功を記録し、
    // 版（knownInitVersion）が変わっていたときだけ初期データを返す。入力はほかに受け取らない



    // 2026-10-25 docs/313: 公開ポータルの案内文の定型文




    // docs/246 Phase 2-A: ロール CRUD






    // v373.7 (S5 Phase 2): 旧 v316 RosterTemplate dispatcher 撤去
    // v372: 名簿出力 全面刷新（Visual Template Designer）

    // v374.1: 公式LINE投稿依頼




    // v376.7: 研修 soft delete / restore





    if (action === 'applyTraining') {
      return JSON.stringify({ success: true, data: applyTraining_(parsedPayload) });
    }

    if (action === 'cancelTraining') {
      return JSON.stringify({ success: true, data: cancelTraining_(parsedPayload) });
    }


    if (action === 'getFileThumbnail') {
      return JSON.stringify({ success: true, data: getFileThumbnail_(parsedPayload) });
    }


    // 2026-11-29 docs/332 §14・データ・IF §5.7: doGet の埋め込みで描いた後に 1 回だけ。読み取りのみ。
    // 受け取るのは画面が持つ版と計時だけ（「作り直せ」の指定は受けない）

    // 2026-11-29 docs/338 J4: 研修一覧のサムネイルを 1 回でまとめて返す。対象はサーバーが決め、画面からの指定は受けない



    // v260: 公開ポータル OTP


    // v264: OTPなし本人確認フロー




    // ── v360: 研修名簿・出欠・受講履歴・一括メール明細 ───────────────

    // v188: Gemini AI案内メール生成（APIキーはScriptPropertiesで管理、フロントに露出しない）

    // v373.7 (S5 Phase 2): 旧 PDF 名簿出力 dispatcher 群撤去（v194 getMembersForRoster /
    // v205 initRosterExport / processRosterChunk / finalizeRosterExport / cleanupRosterExport /
    // validateTemplateSpreadsheet）。新 Visual Template Designer に統合済み。

    // v194: 会員一括メール送信



    // v219: 入会メール テンプレート管理

    // v376.42: 全メール種別 テンプレート管理（汎用・カテゴリ別）
    // v376.68: 汎用データエクスポート（CSV）

    // v376.65（案C Phase 1）: 規程・重要事項マスタ CRUD

    // v224: 一括メール テンプレート管理

    // v207: 宛名リスト Excel 出力

    // v295: 役員管理マスタ
    if (action === 'getOfficerMasterData') {
      return JSON.stringify({ success: true, data: getOfficerMasterDataForRequest_(parsedPayload) });
    }
    // v295: 役員割当て管理
    // v295: 振込口座管理（管理者用）
    // v295: 支払い履歴管理
    // v296: 請求管理（管理者）

    // v232: 物理削除（MASTER専用）

    // ── 会員セルフサービス（管理者認証不要・パスワード再認証必須）──
    if (action === 'withdrawSelf') {
      return JSON.stringify({ success: true, data: withdrawSelfByPrincipal_(parsedPayload) });
    }

    if (action === 'cancelWithdrawalSelf') {
      return JSON.stringify({ success: true, data: cancelWithdrawalSelfByPrincipal_(parsedPayload) });
    }

    // 2026-10-13: 許可リストにあるのに処理の分岐が無い action を「成功」と返していた。失敗として返す。
    return JSON.stringify({ success: false, error: '未実装アクションです: ' + action });
  } catch (error) {
    Logger.log('[processApiRequest catch] action=' + action + ' error=' + (error && error.message ? error.message : String(error)));
    return JSON.stringify({
      success: false,
      error: error && error.message ? error.message : String(error),
    });
  } finally {
    flushApiProfile_(action);
  }
}
// gas-src/20_auth.gs — ログイン・パスワード・ロック・管理者の認証・pepper。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。


/**
 * 会員ログインE2Eのため、代表的な会員認証アカウントのみを安全に再作成する。
 * - 既存データ全削除は行わない（seedDemoData は呼ばない）
 * - 対象: 個人会員2件 + 事業所管理者1件
 * - パスワードは一括で demo1234 に再設定する
 */























function resolvePasswordAuthContextByLoginId_(ss, loginId) {
  var normalizedLoginId = String(loginId || '').trim();
  if (!normalizedLoginId) {
    throw new Error('認証情報が不足しています。');
  }
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) {
    throw new Error('認証アカウントテーブルが見つかりません。');
  }
  var authRowInfo = findRowByColumnValue_(authSheet, 'ログインID', normalizedLoginId);
  if (!authRowInfo) {
    throw new Error('認証情報が見つかりません。');
  }
  var row = authRowInfo.row;
  var cols = authRowInfo.columns;
  requireColumns_(cols, ['認証方式', '会員ID', '職員ID', 'アカウント有効フラグ', 'ロック状態']);
  if (String(row[cols['認証方式']] || '') !== 'PASSWORD') {
    throw new Error('会員認証アカウントではありません。');
  }
  if (!toBoolean_(row[cols['アカウント有効フラグ']])) {
    throw new Error('アカウントが無効化されています。');
  }
  if (toBoolean_(row[cols['ロック状態']])) {
    // 待機時間を過ぎたロックはここでも通す（ログインだけ解除されて他が通らない状態を作らない）。
    var selfLockState = evaluateLoginLockState_(
      true,
      cols['ログイン失敗回数'] != null ? row[cols['ログイン失敗回数']] : 0,
      cols['ロック解除予定日時'] != null ? row[cols['ロック解除予定日時']] : '',
      Date.now());
    if (!selfLockState.expired) {
      throw new Error('アカウントがロックされています。');
    }
    // v376.79: ここでも失敗回数は保持する（memberLogin_ と挙動を揃える）。
    // 以前は 0 に戻していたため、パスワード再設定の導線を叩くだけでカウントを消せた。
    releaseLoginLockKeepingFailures_(authSheet, authRowInfo.rowNumber, cols);
  }
  return {
    authSheet: authSheet,
    authRowInfo: authRowInfo,
    authRow: row,
    authColumns: cols,
    loginId: normalizedLoginId,
    memberId: String(row[cols['会員ID']] || '').trim(),
    staffId: String(row[cols['職員ID']] || '').trim(),
  };
}

function resolveMemberPrincipalPayload_(payload) {
  var normalizedPayload = payload || {};
  var ss = getOrCreateDatabase_();
  var authContext = resolvePasswordAuthContextByLoginId_(ss, normalizedPayload.loginId);
  var resolved = {};
  for (var key in normalizedPayload) {
    if (Object.prototype.hasOwnProperty.call(normalizedPayload, key)) {
      resolved[key] = normalizedPayload[key];
    }
  }
  resolved.loginId = authContext.loginId;
  resolved.id = authContext.memberId;
  resolved.memberId = authContext.memberId;
  if (authContext.staffId) {
    resolved.staffId = authContext.staffId;
  }
  return resolved;
}

// 2026-12-20（docs/340 §9.5・段 4 の 6 回目）: Chat の確定通知は書けた後・鍵の外で、新しく書いたときだけ（同じ操作ID の 2 回目は出さない）
function updateMemberSelfByPrincipal_(payload) {
  var resolved = resolveMemberPrincipalPayload_(payload);
  var result = updateMemberSelf_(resolved);
  if (result && result.alreadyApplied) return result;
  notifyMembershipChatForMember_(getOrCreateDatabase_(), 'FINAL', resolved.id, {
    '手続種別': '会員情報変更（本人操作）',
    '申請ID': '',
    '変更内容': '会員マイページから会員情報が更新されました。',
    '異常内容': '',
  });
  return result;
}

function withdrawSelfByPrincipal_(payload) {
  var resolved = resolveMemberPrincipalPayload_(payload);
  var result = withdrawSelf_(resolved);
  if (result && result.alreadyApplied) return result;
  notifyMembershipChatForMember_(getOrCreateDatabase_(), 'FINAL', resolved.memberId, {
    '手続種別': '退会申請（年度末）',
    '申請ID': '',
    '変更内容': '会員マイページから年度末退会が申請されました。',
    '異常内容': '',
  });
  return result;
}

function cancelWithdrawalSelfByPrincipal_(payload) {
  return cancelWithdrawalSelf_(resolveMemberPrincipalPayload_(payload));
}

function changePassword_(request) {
  if (!request || !request.loginId || !request.currentPassword || !request.newPassword) {
    throw new Error('パスワード変更パラメータが不足しています。');
  }

  var loginId = String(request.loginId).trim();
  var currentPassword = String(request.currentPassword);
  var newPassword = String(request.newPassword);

  if (newPassword.length < PASSWORD_MIN_LENGTH) {
    throw new Error('新しいパスワードは' + PASSWORD_MIN_LENGTH + '文字以上で入力してください。');
  }
  if (newPassword.length > PASSWORD_MAX_LENGTH) {
    throw new Error('新しいパスワードは' + PASSWORD_MAX_LENGTH + '文字以内で入力してください。');
  }
  if (!validatePasswordCharset_(newPassword)) {
    throw new Error('使用できない文字が含まれています。半角英数字と一部記号 (! @ # $ % ^ * ( ) _ + - = [ ] { } ; : , . ? / | ~) のみ使用できます。');
  }

  var ss = getOrCreateDatabase_();
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) {
    throw new Error('認証アカウントテーブルが見つかりません。');
  }

  var authRowInfo = findRowByColumnValue_(authSheet, 'ログインID', loginId);
  if (!authRowInfo) {
    appendLoginHistory_(ss, '', loginId, 'PASSWORD', 'FAILURE', 'ログインID未登録');
    throw new Error('ログインIDが存在しません。');
  }

  var row = authRowInfo.row;
  var columns = authRowInfo.columns;
  requireColumns_(columns, [
    '認証ID',
    'パスワードハッシュ',
    'パスワードソルト',
    'パスワード更新日時',
    'アカウント有効フラグ',
    'ログイン失敗回数',
    'ロック状態',
    'ロック解除予定日時',
    '更新日時',
  ]);
  var authId = row[columns['認証ID']];
  var isActive = toBoolean_(row[columns['アカウント有効フラグ']]);
  var isLocked = toBoolean_(row[columns['ロック状態']]);
  var failedCount = Number(row[columns['ログイン失敗回数']] || 0);

  if (!isActive) {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE', 'アカウント無効');
    throw new Error('アカウントが無効です。');
  }
  if (isLocked) {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE', 'アカウントロック');
    throw new Error('アカウントがロックされています。');
  }

  var storedSalt = String(row[columns['パスワードソルト']] || '');
  var storedHash = String(row[columns['パスワードハッシュ']] || '');
  if (!storedSalt || !storedHash) {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE', 'パスワード未初期化');
    throw new Error('パスワードが初期化されていません。管理者へ連絡してください。');
  }

  var verifyChangeResult = verifyPassword_(currentPassword, storedSalt, storedHash);
  if (!verifyChangeResult.match) {
    var changeFailure = applyLoginFailure_(authSheet, authRowInfo.rowNumber, columns, failedCount, Date.now());
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE',
      '現在パスワード不一致（' + changeFailure.failedCount + '回連続'
        + (changeFailure.locked ? ('・' + (changeFailure.permanent ? '恒久ロック' : 'ロック ' + changeFailure.waitMinutes + '分')) : '') + '）');
    // ここは認証済みの本人操作なので、ロック状態を隠す必要はない（画面文言は変えない）。
    throw new Error('現在のパスワードが正しくありません。');
  }
  if (verifyChangeResult.needsRehash) {
    var rehashSalt = generateSalt_();
    var rehashValue = hashPasswordCurrent_(currentPassword, rehashSalt);
    authSheet.getRange(authRowInfo.rowNumber, columns['パスワードソルト'] + 1).setValue(rehashSalt);
    authSheet.getRange(authRowInfo.rowNumber, columns['パスワードハッシュ'] + 1).setValue(rehashValue);
  }

  var newSalt = generateSalt_();
  var newHash = hashPasswordCurrent_(newPassword, newSalt);
  var nowIso = new Date().toISOString();

  authSheet.getRange(authRowInfo.rowNumber, columns['パスワードソルト'] + 1).setValue(newSalt);
  authSheet.getRange(authRowInfo.rowNumber, columns['パスワードハッシュ'] + 1).setValue(newHash);
  authSheet.getRange(authRowInfo.rowNumber, columns['パスワード更新日時'] + 1).setValue(nowIso);
  clearLoginLockout_(authSheet, authRowInfo.rowNumber, columns);
  if (columns['更新日時'] != null) {
    authSheet.getRange(authRowInfo.rowNumber, columns['更新日時'] + 1).setValue(nowIso);
  }

  appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'SUCCESS', 'パスワード変更成功');

  return {
    loginId: loginId,
    updatedAt: nowIso,
  };
}

/**
 * v376.55: 管理者による会員パスワードリセット。
 * 会員がパスワードを失念し OTP 経路も使えない場合の救済、およびテスト会員の資格情報整備に使う。
 *
 * 特徴:
 * - 現行パスワードの入力は不要（admin 権限で強制リセット）。RBAC は processApiRequest 側 + 本関数内 checkAdminBySession_ で二重防御。
 * - 新パスワードは generateCredentialTempPassword_（安全乱数 15 文字）で自動生成し、hashPasswordCurrent_ で現行方式ハッシュ化。
 *   → ARGON2_ENABLED の状態に自動追従（false=PBKDF2 / true=Argon2id）。
 * - リセットと同時に ロック状態=false / ログイン失敗回数=0 に戻す。
 * - 平文パスワードは戻り値で 1 度だけ返す（呼び出し元が画面に表示）。ログ・監査には平文・ハッシュとも一切記録しない（AGENTS §0）。
 *
 * 対象特定: **認証ID（内部一意キー）必須**。会員種別・会員IDからの推測は一切しない（誤リセット防止・operator 指摘 2026-07-08）。
 * operator は getMemberAuthAccounts_ が返す認証アカウント一覧から対象を選び、その行の認証IDで本関数を呼ぶ。
 * ログインID は顧客に見える表示用、認証ID はシステム内部の一意キー。書込対象の特定は必ず認証IDで行う。
 * 認証方式は PASSWORD のみリセット可（Google 認証等は対象外）。
 */
// v376.78: ログインロックの解除（パスワードは変えない）。
//
// v376.71 で時限ロックを入れたが、連続 20 回失敗で到達する恒久ロックには
// 「資格情報の再発行」しか解除手段が無く、**パスワードまで変わってしまう**（SOW §8 U-26）。
// 正当な利用者は成功でカウントが 0 に戻るため恒久ロックには到達しないが、
// ログイン ID が介護支援専門員番号で推測できる以上、第三者に狙われて到達させられる可能性は残る。
// その復旧を事務局が自力でできるようにする。
//
// GCP 移行後は別実装として再検討する（ランニングコストの観点。operator 判断・2026-09-05）。
// 詳細は docs/272 の GCP 移植メモ。

// 2026-12-20（docs/340 §11.4・TRD §3.3 W2・W5）: 鍵の中で読んで確かめ、ソルト・ハッシュ・更新日時・失敗回数・ロック状態を
// 1 回の一括書き込みで書く（以前は鍵なしで 6 セルを 1 つずつ書き、途中で止まるとソルトとハッシュが食い違ってログインできなくなり得た）。
// 操作ID は当てない: 記録すると照会で新しいパスワードを引き出せる形になるため、結果（パスワード）は残さない。
// 2 回目は別の新しいパスワードで上書きするだけで、最後に表示したものが有効になる。監査ログは鍵を手放してから（値は記録しない）

/**
 * v376.55/56: 会員に紐づく認証アカウント一覧（read 専用）。
 * 会員種別からの推測をせず、実データ（T_認証アカウント の 会員ID 一致）で紐付きを列挙する。
 * v376.56: 認証アカウントが「未発行」のユニット（個人/賛助=会員本人、事業所=各職員）も列挙する。
 *   issued=true は adminResetMemberPassword_（認証ID）でリセット、issued=false は adminIssueMemberCredential_ で発行。
 * パスワードハッシュ・ソルト等の機密は返さない（AGENTS §0）。
 * 返り値: [{ issued, authId, loginId, method, active, locked, unit:'MEMBER'|'STAFF', memberId, staffId, personName }]
 */

/**
 * v376.56: 認証アカウントが無い会員本人/事業所職員へ、ログインID+初期パスワードを新規発行する。
 * 既に PASSWORD 認証がある対象は発行不可（adminResetMemberPassword_ を使う）。
 * 会員種別からの推測はせず、個人/賛助=会員本人（staffId なし）、事業所=職員（staffId 必須）を明示指定。
 * 平文は戻り値で 1 度だけ返す。ログ・監査に平文/ハッシュは記録しない（AGENTS §0）。
 */

var PASSWORD_RESET_CODE_TTL_SECONDS = 30 * 60;
var PASSWORD_RESET_CODE_TTL_MINUTES = 30;
var PASSWORD_RESET_GENERIC_MESSAGE = '入力内容が登録情報と一致する場合、手続き用メールを送信しました。メールに記載された確認コードを入力してください。';

function normalizeEmailForCompare_(email) {
  return String(email || '').trim().toLowerCase();
}

function passwordResetCacheKey_(loginId) {
  return 'pr_' + hmacSha256Hex_(String(loginId || '').trim(), 'password-reset-cache-key').slice(0, 48);
}

function passwordResetRateLimitKey_(loginId, email) {
  return 'pr_rl_' + hmacSha256Hex_(String(loginId || '').trim() + '|' + normalizeEmailForCompare_(email), 'password-reset-rate-limit').slice(0, 48);
}

function generatePasswordResetCode_(loginId) {
  var seed = Utilities.getUuid() + '|' + String(loginId || '') + '|' + new Date().toISOString();
  var hex = hmacSha256Hex_(seed, 'password-reset-code');
  var value = parseInt(hex.slice(0, 12), 16) % 1000000;
  return ('000000' + value).slice(-6);
}

function resolvePasswordResetTarget_(ss, loginId) {
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) return null;
  var authRowInfo = findRowByColumnValue_(authSheet, 'ログインID', loginId);
  if (!authRowInfo) return null;
  var authRow = authRowInfo.row;
  var authCols = authRowInfo.columns;
  requireColumns_(authCols, ['認証ID', '認証方式', '会員ID', '職員ID', 'アカウント有効フラグ', '削除フラグ']);
  if (String(authRow[authCols['認証方式']] || '') !== 'PASSWORD') return null;
  if (!toBoolean_(authRow[authCols['アカウント有効フラグ']])) return null;
  if (toBoolean_(authRow[authCols['削除フラグ']])) return null;

  var authId = String(authRow[authCols['認証ID']] || '').trim();
  var memberId = String(authRow[authCols['会員ID']] || '').trim();
  var staffId = String(authRow[authCols['職員ID']] || '').trim();
  var email = '';
  var displayName = '';

  if (staffId) {
    var staffSheet = ss.getSheetByName('T_事業所職員');
    if (!staffSheet) return null;
    var staffRowInfo = findRowByColumnValue_(staffSheet, '職員ID', staffId);
    if (!staffRowInfo) return null;
    var staffRow = staffRowInfo.row;
    var staffCols = staffRowInfo.columns;
    requireColumns_(staffCols, ['メールアドレス', '姓', '名', '氏名', '削除フラグ']);
    if (toBoolean_(staffRow[staffCols['削除フラグ']])) return null;
    email = String(staffRow[staffCols['メールアドレス']] || '').trim();
    displayName = String(staffRow[staffCols['氏名']] || '').trim()
      || (String(staffRow[staffCols['姓']] || '').trim() + ' ' + String(staffRow[staffCols['名']] || '').trim()).trim();
  } else {
    var memberSheet = ss.getSheetByName('T_会員');
    if (!memberSheet) return null;
    var memberRowInfo = findRowByColumnValue_(memberSheet, '会員ID', memberId);
    if (!memberRowInfo) return null;
    var memberRow = memberRowInfo.row;
    var memberCols = memberRowInfo.columns;
    requireColumns_(memberCols, ['代表メールアドレス', '姓', '名', '勤務先名', '削除フラグ']);
    if (toBoolean_(memberRow[memberCols['削除フラグ']])) return null;
    email = String(memberRow[memberCols['代表メールアドレス']] || '').trim();
    displayName = (String(memberRow[memberCols['姓']] || '').trim() + ' ' + String(memberRow[memberCols['名']] || '').trim()).trim()
      || String(memberRow[memberCols['勤務先名']] || '').trim();
  }

  if (!email) return null;
  return {
    authSheet: authSheet,
    authRowInfo: authRowInfo,
    authColumns: authCols,
    authId: authId,
    loginId: String(loginId || '').trim(),
    memberId: memberId,
    staffId: staffId,
    email: email,
    displayName: displayName || '会員',
  };
}

function sendPasswordResetCodeEmail_(target, code) {
  var ss = getOrCreateDatabase_();
  var from = String(getSystemSettingValue_(ss, 'CREDENTIAL_EMAIL_FROM') || '').trim();
  // v376.43: 件名/本文を設定値（無ければ既定）から差し込み描画。確認コード欠落を安全ガード。
  var mail = renderConfiguredMail_(ss, 'PASSWORD_RESET_SUBJECT', 'PASSWORD_RESET_BODY',
    PASSWORD_RESET_DEFAULT_SUBJECT, PASSWORD_RESET_DEFAULT_BODY, {
      'ユーザー名': target.displayName,
      '確認コード': code,
      '有効期限': PASSWORD_RESET_CODE_TTL_MINUTES + '分',
      '会員マイページURL': MEMBER_PORTAL_URL,
    }, code);
  deliverMail_('PASSWORD_RESET', target.email, mail.subject, mail.body, {
    from: from,
    replyTo: from || '',
    name: '枚方市介護支援専門員連絡協議会',
  });
}

function requestPasswordReset_(request) {
  if (!request || !String(request.loginId || '').trim() || !String(request.email || '').trim()) {
    throw new Error('ログインIDと登録メールアドレスを入力してください。');
  }

  var loginId = String(request.loginId || '').trim();
  var inputEmail = normalizeEmailForCompare_(request.email);
  var cache = CacheService.getScriptCache();
  var rateKey = passwordResetRateLimitKey_(loginId, inputEmail);
  var rateCount = Number(cache.get(rateKey) || 0);
  if (rateCount >= 5) {
    return { message: PASSWORD_RESET_GENERIC_MESSAGE, expiresInMinutes: PASSWORD_RESET_CODE_TTL_MINUTES };
  }
  cache.put(rateKey, String(rateCount + 1), PASSWORD_RESET_CODE_TTL_SECONDS);

  var ss = getOrCreateDatabase_();
  var target = resolvePasswordResetTarget_(ss, loginId);
  if (!target || normalizeEmailForCompare_(target.email) !== inputEmail) {
    appendLoginHistory_(ss, '', loginId, 'PASSWORD', 'FAILURE', 'パスワード再設定照合不一致');
    return { message: PASSWORD_RESET_GENERIC_MESSAGE, expiresInMinutes: PASSWORD_RESET_CODE_TTL_MINUTES };
  }

  var code = generatePasswordResetCode_(loginId);
  var createdAt = new Date().toISOString();
  var secret = target.authId + '|' + target.email + '|' + createdAt;
  cache.put(passwordResetCacheKey_(loginId), JSON.stringify({
    loginId: loginId,
    authId: target.authId,
    email: target.email,
    codeHash: hmacSha256Hex_(code, secret),
    createdAt: createdAt,
    attempts: 0,
  }), PASSWORD_RESET_CODE_TTL_SECONDS);

  sendPasswordResetCodeEmail_(target, code);
  appendLoginHistory_(ss, target.authId, loginId, 'PASSWORD', 'SUCCESS', 'パスワード再設定コード送信');
  return { message: PASSWORD_RESET_GENERIC_MESSAGE, expiresInMinutes: PASSWORD_RESET_CODE_TTL_MINUTES };
}

function completePasswordReset_(request) {
  if (!request || !String(request.loginId || '').trim() || !String(request.code || '').trim() || !String(request.newPassword || '')) {
    throw new Error('確認コードと新しいパスワードを入力してください。');
  }
  var loginId = String(request.loginId || '').trim();
  var code = String(request.code || '').trim();
  var newPassword = String(request.newPassword || '');
  if (!/^\d{6}$/.test(code)) {
    throw new Error('確認コードは6桁で入力してください。');
  }
  if (newPassword.length < PASSWORD_MIN_LENGTH) {
    throw new Error('新しいパスワードは' + PASSWORD_MIN_LENGTH + '文字以上で入力してください。');
  }
  if (newPassword.length > PASSWORD_MAX_LENGTH) {
    throw new Error('新しいパスワードは' + PASSWORD_MAX_LENGTH + '文字以内で入力してください。');
  }
  if (!validatePasswordCharset_(newPassword)) {
    throw new Error('使用できない文字が含まれています。半角英数字と一部記号 (! @ # $ % ^ * ( ) _ + - = [ ] { } ; : , . ? / | ~) のみ使用できます。');
  }

  var cache = CacheService.getScriptCache();
  var key = passwordResetCacheKey_(loginId);
  var raw = cache.get(key);
  if (!raw) {
    throw new Error('確認コードが無効または期限切れです。もう一度手続きしてください。');
  }
  var record = JSON.parse(raw);
  var attempts = Number(record.attempts || 0);
  if (attempts >= 5) {
    cache.remove(key);
    throw new Error('確認コードの入力回数が上限に達しました。もう一度手続きしてください。');
  }
  var secret = String(record.authId || '') + '|' + String(record.email || '') + '|' + String(record.createdAt || '');
  var expected = String(record.codeHash || '');
  var actual = hmacSha256Hex_(code, secret);
  if (!secureCompareString_(actual, expected)) {
    record.attempts = attempts + 1;
    cache.put(key, JSON.stringify(record), PASSWORD_RESET_CODE_TTL_SECONDS);
    throw new Error('確認コードが正しくありません。');
  }

  var ss = getOrCreateDatabase_();
  var target = resolvePasswordResetTarget_(ss, loginId);
  if (!target || String(target.authId || '') !== String(record.authId || '')) {
    cache.remove(key);
    throw new Error('認証情報を確認できませんでした。もう一度手続きしてください。');
  }

  var cols = target.authColumns;
  requireColumns_(cols, ['パスワードハッシュ', 'パスワードソルト', 'パスワード更新日時', 'ログイン失敗回数', 'ロック状態', '更新日時']);
  var nowIso = new Date().toISOString();
  var newSalt = generateSalt_();
  var newHash = hashPasswordCurrent_(newPassword, newSalt);
  target.authSheet.getRange(target.authRowInfo.rowNumber, cols['パスワードソルト'] + 1).setValue(newSalt);
  target.authSheet.getRange(target.authRowInfo.rowNumber, cols['パスワードハッシュ'] + 1).setValue(newHash);
  target.authSheet.getRange(target.authRowInfo.rowNumber, cols['パスワード更新日時'] + 1).setValue(nowIso);
  target.authSheet.getRange(target.authRowInfo.rowNumber, cols['ログイン失敗回数'] + 1).setValue(0);
  target.authSheet.getRange(target.authRowInfo.rowNumber, cols['ロック状態'] + 1).setValue(false);
  target.authSheet.getRange(target.authRowInfo.rowNumber, cols['更新日時'] + 1).setValue(nowIso);
  cache.remove(key);
  appendLoginHistory_(ss, target.authId, loginId, 'PASSWORD', 'SUCCESS', 'パスワード再設定成功');
  return {
    message: 'パスワードを再設定しました。新しいパスワードでログインしてください。',
    updatedAt: nowIso,
  };
}

// ── ログイン失敗の時限解除（docs/261 T-04・v376.71）──────────────────
//
// 連続した認証失敗だけを数え、成功した時点で 0 に戻す。待機時間は段階的に伸ばし、
// 上限を超えたら管理者の対応が要る恒久ロックにする。閾値をここ以外に書かない（AGENTS.md §3）。
//
// 背景: ログイン ID が介護支援専門員番号で推測できるため、以前の「5 回で無期限ロック」は
// 第三者が故意に他人のアカウントを止められる状態だった。
var LOGIN_LOCKOUT_POLICY = {
  steps: [
    { failures: 3, waitMinutes: 1 },
    { failures: 4, waitMinutes: 5 },
    { failures: 5, waitMinutes: 15 },
    { failures: 6, waitMinutes: 60 },
  ],
  permanentAtFailures: 20,
};

function loginLockoutWaitMinutes_(failedCount) {
  var count = Number(failedCount || 0);
  var minutes = 0;
  var steps = LOGIN_LOCKOUT_POLICY.steps;
  for (var i = 0; i < steps.length; i += 1) {
    if (count >= steps[i].failures) minutes = steps[i].waitMinutes;
  }
  return minutes;
}

function isLoginLockoutPermanent_(failedCount) {
  return Number(failedCount || 0) >= LOGIN_LOCKOUT_POLICY.permanentAtFailures;
}

// 現在のロック状態を判定する。待機を過ぎていれば expired=true を返し、呼び出し側が解除する。
// 恒久ロックは時間では解けない。解除予定が空の旧データ（無期限ロック）は解除対象として扱う。
function evaluateLoginLockState_(lockedFlag, failedCount, lockUntilIso, nowMs) {
  var permanent = isLoginLockoutPermanent_(failedCount);
  if (!lockedFlag) {
    return { locked: false, permanent: permanent, expired: false };
  }
  if (permanent) {
    return { locked: true, permanent: true, expired: false };
  }
  var until = String(lockUntilIso || '').trim();
  if (!until) {
    return { locked: true, permanent: false, expired: true };
  }
  var untilMs = Date.parse(until);
  if (isNaN(untilMs)) {
    return { locked: true, permanent: false, expired: true };
  }
  return { locked: true, permanent: false, expired: nowMs >= untilMs };
}

// 認証失敗を 1 回加算して必要ならロックする。シートへの書き込みまで行い、新しい状態を返す。
function applyLoginFailure_(sheet, rowNumber, columns, previousFailedCount, nowMs) {
  var failedCount = Number(previousFailedCount || 0) + 1;
  var waitMinutes = loginLockoutWaitMinutes_(failedCount);
  var permanent = isLoginLockoutPermanent_(failedCount);
  var locked = permanent || waitMinutes > 0;
  var lockUntilIso = '';
  if (locked && !permanent) {
    lockUntilIso = new Date(nowMs + waitMinutes * 60 * 1000).toISOString();
  }
  if (columns['ログイン失敗回数'] != null) {
    sheet.getRange(rowNumber, columns['ログイン失敗回数'] + 1).setValue(failedCount);
  }
  if (columns['ロック状態'] != null) {
    sheet.getRange(rowNumber, columns['ロック状態'] + 1).setValue(locked);
  }
  if (columns['ロック解除予定日時'] != null) {
    sheet.getRange(rowNumber, columns['ロック解除予定日時'] + 1).setValue(lockUntilIso);
  }
  if (columns['更新日時'] != null) {
    sheet.getRange(rowNumber, columns['更新日時'] + 1).setValue(new Date(nowMs).toISOString());
  }
  return { failedCount: failedCount, locked: locked, permanent: permanent, waitMinutes: waitMinutes, lockUntil: lockUntilIso };
}

// v376.79: 待機満了時に使う。**ロックだけ**を解除し、失敗回数は残す。
// 失敗回数まで戻すと段階的な待機と恒久ロックに到達しなくなるため、
// カウントのリセットは clearLoginLockout_（ログイン成功・管理者解除）に限る。
function releaseLoginLockKeepingFailures_(sheet, rowNumber, columns) {
  if (columns['ロック状態'] != null) {
    sheet.getRange(rowNumber, columns['ロック状態'] + 1).setValue(false);
  }
  if (columns['ロック解除予定日時'] != null) {
    sheet.getRange(rowNumber, columns['ロック解除予定日時'] + 1).setValue('');
  }
}

// 認証成功・管理者解除で使う。失敗回数とロックを完全に戻す。
function clearLoginLockout_(sheet, rowNumber, columns) {
  if (columns['ログイン失敗回数'] != null) {
    sheet.getRange(rowNumber, columns['ログイン失敗回数'] + 1).setValue(0);
  }
  if (columns['ロック状態'] != null) {
    sheet.getRange(rowNumber, columns['ロック状態'] + 1).setValue(false);
  }
  if (columns['ロック解除予定日時'] != null) {
    sheet.getRange(rowNumber, columns['ロック解除予定日時'] + 1).setValue('');
  }
}

function memberLogin_(request) {
  if (!request || !request.loginId || !request.password) {
    throw new Error('ログインIDとパスワードを入力してください。');
  }

  var loginId = String(request.loginId).trim();
  var password = String(request.password);
  var ss = getOrCreateDatabase_();
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) throw new Error('認証アカウントテーブルが見つかりません。');

  var authRowInfo = findRowByColumnValue_(authSheet, 'ログインID', loginId);
  if (!authRowInfo) {
    appendLoginHistory_(ss, '', loginId, 'PASSWORD', 'FAILURE', 'ログインID未登録');
    throw new Error('ログインIDまたはパスワードが正しくありません。');
  }

  var row = authRowInfo.row;
  var columns = authRowInfo.columns;
  requireColumns_(columns, [
    '認証ID',
    '認証方式',
    'パスワードハッシュ',
    'パスワードソルト',
    'システムロールコード',
    '会員ID',
    '職員ID',
    'アカウント有効フラグ',
    'ログイン失敗回数',
    'ロック状態',
    '最終ログイン日時',
    '更新日時',
  ]);

  var authId = String(row[columns['認証ID']] || '');
  var authMethod = String(row[columns['認証方式']] || '');
  var roleCode = String(row[columns['システムロールコード']] || '');
  var memberId = String(row[columns['会員ID']] || '');
  var staffId = String(row[columns['職員ID']] || '');
  var isActive = toBoolean_(row[columns['アカウント有効フラグ']]);
  var isLocked = toBoolean_(row[columns['ロック状態']]);
  var failedCount = Number(row[columns['ログイン失敗回数']] || 0);
  var storedSalt = String(row[columns['パスワードソルト']] || '');
  var storedHash = String(row[columns['パスワードハッシュ']] || '');

  if (authMethod !== 'PASSWORD') {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE', '認証方式不一致');
    throw new Error('このログインIDはパスワード認証に対応していません。');
  }
  if (!isActive) {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE', 'アカウント無効');
    throw new Error('アカウントが無効です。');
  }
  var loginNowMs = Date.now();
  var lockState = evaluateLoginLockState_(
    isLocked, failedCount, columns['ロック解除予定日時'] != null ? row[columns['ロック解除予定日時']] : '', loginNowMs);
  if (lockState.locked && lockState.expired) {
    // v376.79: 待機時間を過ぎたら**ロックだけ**を解除し、失敗回数は保持する。
    //
    // v376.71〜.78 はここで失敗回数も 0 に戻していたため、カウントが 3 を超えられず
    // 段階的な待機（4回=5分 / 5回=15分 / 6回以降=60分）と恒久ロック（20回）に
    // 到達しなかった（実質「3 回失敗で 1 分待ち」の固定で、1 分あたり 3 回の総当たりを
    // 無期限に続けられる状態だった）。
    //
    // 失敗回数を 0 に戻すのは **ログイン成功時**（正当な利用者であることが確認できたとき）と
    // **管理者による解除時**のみとする。これが「連続失敗のカウント」の本来の意味。
    releaseLoginLockKeepingFailures_(authSheet, authRowInfo.rowNumber, columns);
    lockState = { locked: false, permanent: false, expired: false };
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE',
      'ロック自動解除（失敗 ' + failedCount + ' 回は保持）');
  }
  if (lockState.locked) {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE',
      lockState.permanent ? 'アカウントロック（恒久・管理者対応が必要）' : 'アカウントロック（待機中）');
    // ロック状態を攻撃者に教えないため、パスワード不一致と同じ文言にする（docs/261 T-04 #6）。
    throw new Error('ログインIDまたはパスワードが正しくありません。');
  }
  if (!storedSalt || !storedHash) {
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE', 'パスワード未初期化');
    throw new Error('パスワードが初期化されていません。');
  }

  var verifyResult = verifyPassword_(password, storedSalt, storedHash);
  if (!verifyResult.match) {
    var failureState = applyLoginFailure_(authSheet, authRowInfo.rowNumber, columns, failedCount, loginNowMs);
    appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'FAILURE',
      failureState.locked
        ? ('パスワード不一致（' + failureState.failedCount + '回連続・'
            + (failureState.permanent ? '恒久ロック' : ('ロック ' + failureState.waitMinutes + '分')) + '）')
        : ('パスワード不一致（' + failureState.failedCount + '回連続）'));
    throw new Error('ログインIDまたはパスワードが正しくありません。');
  }

  var nowIso = new Date().toISOString();
  clearLoginLockout_(authSheet, authRowInfo.rowNumber, columns);
  authSheet.getRange(authRowInfo.rowNumber, columns['最終ログイン日時'] + 1).setValue(nowIso);
  authSheet.getRange(authRowInfo.rowNumber, columns['更新日時'] + 1).setValue(nowIso);

  // 旧 SHA-256 で一致した場合は PBKDF2 へ再ハッシュ（ログイン成功時のみ）
  if (verifyResult.needsRehash) {
    var newSalt = generateSalt_();
    var newHash = hashPasswordCurrent_(password, newSalt);
    authSheet.getRange(authRowInfo.rowNumber, columns['パスワードソルト'] + 1).setValue(newSalt);
    authSheet.getRange(authRowInfo.rowNumber, columns['パスワードハッシュ'] + 1).setValue(newHash);
  }

  appendLoginHistory_(ss, authId, loginId, 'PASSWORD', 'SUCCESS', '会員ログイン成功');

  var sessionToken = Utilities.getUuid();
  CacheService.getScriptCache().put('ms_' + sessionToken, JSON.stringify({
    loginId: loginId,
    memberId: memberId,
    staffId: staffId,
    createdAt: nowIso,
  }), 1800);

  return {
    authMethod: 'PASSWORD',
    loginId: loginId,
    memberId: memberId,
    staffId: staffId,
    roleCode: roleCode,
    canAccessAdminPage: false,
    sessionToken: sessionToken,
    authenticatedAt: nowIso,
  };
}


/**
 * 管理者権限コードを日本語ラベルに変換する。
 */
/**
 * google.script.run 経由で呼び出し元の Google セッションを検証し、管理者認証を行う。
 * Session.getActiveUser() は google.script.run 呼び出し元のメールを返す（Execute as: Me でも）。
 * 権限コードに応じた adminPermissionLevel を返す。
 */
// ロール視点プレビュー中は、この 1 回の処理（processApiRequest）の間だけ、
// なりすましたロールのセッションを返す。処理の中で checkAdminBySession_ を呼び直しても
// MASTER の権限に戻らないようにするため（呼び直している処理が 20 箇所ほどある）。
// processApiRequest が毎回先頭で null に戻す。
var _previewAdminSession = null;


// ─── 保守ツールの実行者確認（2026-10-10・docs/302 §2） ─────────────────────
// 管理 split のトップレベル関数は google.script.run から直接呼べる（Apps Script の仕様:
// 名前が `_` で終わらない関数はすべてクライアントへ公開される）。管理 web app は DOMAIN 公開なので、
// 管理者リストに無い組織アカウントでも、ページを開いて開発者ツールから保守ツールを実行できていた。
// 認可は processApiRequest の入口にしか無く、保守ツールはそこを通らない。
// 関数はデプロイした人の権限で動くため、Google 側では誰が呼んでも止まらない。
//
// そこで保守ツールは先頭で「呼び出した人が管理者リスト上の MASTER か」を確かめる。
// エディタの ▶ 実行・clasp run でも呼び出した人は MASTER 本人なので、運用は変わらない。
// 一覧の正本は scripts/gas-boundary-utils.mjs の ADMIN_TOP_LEVEL_FUNCTIONS。
// 入れ忘れは test:operator-tool-guard が落とす。

// 時間主導トリガーのハンドラ用。トリガーから起動されたときは呼び出した人が居ないので、
// イベントの triggerUid がこのプロジェクトに実在するトリガーかで確かめる。
// クライアントは引数を偽れるため、triggerUid が付いているだけでは信用しない。
// トリガー以外（エディタ・google.script.run）からの起動は MASTER に限る。

// ─── ロール視点プレビュー（docs/246 改訂 2026-10-10・docs/302 §2） ─────────────────
// MASTER が他のロールの画面を、そのロールの権限で実際に操作して確かめるための仕組み。
// 以前はクライアントで書き込みを止める「閲覧のみ」だったが、それではそのロールで本当に
// 操作できるかを確かめられず、しかも callApi を直接使う画面（変更申請の承認・却下）は止まっていなかった。
//
// - 受け付けるのは実際の操作者が MASTER のときだけ（権限を下げる方向にしか働かない）
// - サーバーの判定もそのロールの許可メニュー・研修編集範囲・旧来の権限コードで行う
// - loginId は実際の操作者のまま。記録上の操作者を偽らない
// - 書き込み系の操作は T_監査ログ に「誰が・どのロールとして・何を」を残す
// 旧来の権限コードは、初期ロールとの対応表（scripts/menu-registry.mjs の
// LEGACY_CODE_TO_INITIAL_ROLE_ID・build 注入）を逆に引く。カスタムロールは管理者リストで
// 権限コードが空のときと同じ既定値（ADMIN）として扱う。
var PREVIEW_READ_ACTION_PREFIXES = ['get', 'list', 'search', 'fetch', 'check', 'load', 'preview'];




// 正本（シート）から完成品を作る。判定の規則・順は以前の checkAdminBySession_ と同じ（docs/328 §3）。


// 要求のたびに呼ぶ。ふだんはプロパティ 1 回とキャッシュ 1 回で返す（docs/328 §5）。

// 管理画面で権限・ロール・ホワイトリストを保存したら呼ぶ。管理者認証の完成品もその場で消す（RD §12「即時無効化」・docs/328 §5）。

// ─── docs/246 Phase 1-B: T_権限ロール 関連ヘルパー ─────────────────────────

/**
 * T_権限ロール の全行をキャッシュ付きで取得し、roleId → role object に解決する。
 * 行が見つからない / 削除済 / 未マッチの場合は null。
 */

/**
 * T_権限ロール が空ならば INITIAL_ROLE_DEFINITIONS を seed する（冪等）。
 * 既存行があれば一切上書きしない（操作者編集が消えないように）。
 */
function seedInitialPermissionRoles_(ss) {
  var sheet = ss.getSheetByName('T_権限ロール');
  if (!sheet) {
    // 防御的にシート作成 + ヘッダ書込（v376.28.1 hotfix: normalizeTableColumns_ がシート作成しない問題への対応）
    sheet = ss.insertSheet('T_権限ロール');
    writeSheetHeaders_(sheet, テーブル定義['T_権限ロール']);
  }
  if (sheet.getLastRow() >= 2) return { seeded: false, reason: '既存ロールあり（seed スキップ）', existing: sheet.getLastRow() - 1 };
  var defs = INITIAL_ROLE_DEFINITIONS || [];
  if (defs.length === 0) return { seeded: false, reason: 'INITIAL_ROLE_DEFINITIONS が空' };
  var nowIso = new Date().toISOString();
  var rows = defs.map(function(d) {
    return {
      'ロールID': d.roleId,
      'ロール名': d.roleName,
      '説明': d.description || '',
      '許可メニューJSON': JSON.stringify(d.allowedMenus || []),
      '研修編集スコープ': String(d.trainingEditScope || 'ALL').toUpperCase(),
      '組込フラグ': !!d.isBuiltIn,
      'マスターフラグ': !!d.isMaster,
      '表示順': Number(d.sortOrder || 0),
      '作成日時': nowIso,
      '更新日時': nowIso,
      '削除フラグ': false,
    };
  });
  appendRowsByHeaders_(ss, 'T_権限ロール', rows);
  try { CacheService.getScriptCache().remove('admin_roles_v1'); } catch (e) {}
  return { seeded: true, count: rows.length };
}

function hashPassword_(password, salt) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + '::' + password,
    Utilities.Charset.UTF_8
  );
  var out = [];
  for (var i = 0; i < bytes.length; i += 1) {
    var b = bytes[i];
    if (b < 0) b += 256;
    out.push((b < 16 ? '0' : '') + b.toString(16));
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Password hashing (PBKDF2 + verifier-side pepper)
// ---------------------------------------------------------------------------

// v332: パスワード長制約（8〜20 文字 — user-supplied）
// generateCredentialTempPassword_ で生成する初期パスワードは PASSWORD_GENERATED_LENGTH（15）固定。
var PASSWORD_MIN_LENGTH = 8;
var PASSWORD_MAX_LENGTH = 20;
var PASSWORD_GENERATED_LENGTH = 15;
// v331: 許可文字 — ASCII 英数 + 安全記号のみ。エスケープ可能な記号
// (\ ` ' " < > &)、空白、制御文字は禁止（インジェクション・XSS・コマンド注入対策）。
var PASSWORD_ALLOWED_REGEX = /^[A-Za-z0-9!@#$%^*()_+=\-\[\]{};:,.?\/|~]+$/;
function validatePasswordCharset_(password) {
  if (typeof password !== 'string' || password.length === 0) return false;
  return PASSWORD_ALLOWED_REGEX.test(password);
}
var PASSWORD_HASH_PEPPER_PROPERTY = 'PASSWORD_HASH_PEPPER_V1';
var PASSWORD_HASH_PEPPER_ID = 'v1';
// v373.5: Google Cloud Secret Manager 連携用 — Script Properties から GCP project ID と secret 名を取得
// `PASSWORD_HASH_PEPPER_GCP_PROJECT` が未設定なら hcmn-member-system-prod を既定値とする
var PASSWORD_HASH_PEPPER_GCP_PROJECT_PROPERTY = 'PASSWORD_HASH_PEPPER_GCP_PROJECT';
var PASSWORD_HASH_PEPPER_GCP_PROJECT_DEFAULT = 'hcmn-member-system-prod';
// v376.54 (GCP Phase B): secret 名は GCP 実体 `PASSWORD_HASH_PEPPER_V1` に一致させる（docs/250 §5 Phase B 手順7）。
// Script Property `PASSWORD_HASH_PEPPER_SECRET_NAME` で上書き可能（getPasswordPepperSecretName_ 参照）。
var PASSWORD_HASH_PEPPER_SECRET_NAME_PROPERTY = 'PASSWORD_HASH_PEPPER_SECRET_NAME';
var PASSWORD_HASH_PEPPER_SECRET_NAME_DEFAULT = 'PASSWORD_HASH_PEPPER_V1';
// v376.54 (GCP Phase B): Cloud Run password-hash service の URL（値は Script Properties のみ・コード埋め込み禁止）
var CLOUD_RUN_HASH_SERVICE_URL_PROPERTY = 'CLOUD_RUN_HASH_SERVICE_URL';
// v376.54 (GCP Phase B): Argon2id 段階移行 feature flag（'true' で新規 hash が Argon2id・rehash-on-login 開始）
var ARGON2_ENABLED_PROPERTY = 'ARGON2_ENABLED';
// Argon2id hash の保存形式 prefix（保存 hash の方式自動判別に使用。
// 注意: この直前コメントに関数名を書くと build pruner が「削除関数への参照」と誤認して定数ごと消すため書かない）
var ARGON2_HASH_PREFIX = 'argon2id:v1:';
var PASSWORD_HASH_PEPPER_CACHE_KEY = 'pepper:v1';
var PASSWORD_HASH_PEPPER_CACHE_TTL_SECONDS = 300; // 5 min

/**
 * PBKDF2-HMAC-SHA256 を GAS の Utilities.computeHmacSha256Signature で実装する。
 * RFC 2898 準拠。iterations 回 PRF を繰り返し、dkLen=32 バイト（hex 64文字）を返す。
 */
function pbkdf2HmacSha256_(password, salt, iterations, dkLen) {
  var passwordBytes = Utilities.newBlob(password).getBytes();
  var saltBytes = Utilities.newBlob(salt).getBytes();

  // PRF = HMAC-SHA256(password, data) — GAS では key と message が逆順
  function prf(data) {
    return Utilities.computeHmacSha256Signature(data, passwordBytes);
  }

  var result = [];
  var blocks = Math.ceil(dkLen / 32);
  for (var block = 1; block <= blocks; block++) {
    // U1 = PRF(salt + INT(block))
    var blockNum = [
      (block >>> 24) & 0xff,
      (block >>> 16) & 0xff,
      (block >>> 8) & 0xff,
      block & 0xff
    ];
    var u = prf(saltBytes.concat(blockNum));
    var t = u.slice();
    for (var i = 1; i < iterations; i++) {
      u = prf(u);
      for (var j = 0; j < t.length; j++) {
        t[j] ^= u[j];
      }
    }
    result = result.concat(t);
  }

  var out = [];
  for (var k = 0; k < dkLen; k++) {
    var b = result[k];
    if (b < 0) b += 256;
    out.push((b < 16 ? '0' : '') + b.toString(16));
  }
  return out.join('');
}

/**
 * PBKDF2 反復数ベンチマーク。
 * 本番実装前に GAS 上での実行時間を計測するために使用する。
 * Logger.log で結果を出力する。
 */

/**
 * PBKDF2 反復数。GAS の 30 秒制限内に収まる最大値をベンチマーク結果から設定。
 * ベンチマーク結果: 10000itr ≒ 2-4s (GAS), 本番は 10000 を採用。
 * NIST SP 800-132 推奨 (100,000+) に対し GAS 制約内の最大値。
 */
var PBKDF2_ITERATIONS = 10000;

function bytesToHex_(bytes) {
  var out = [];
  for (var i = 0; i < bytes.length; i += 1) {
    var b = bytes[i];
    if (b < 0) b += 256;
    out.push((b < 16 ? '0' : '') + b.toString(16));
  }
  return out.join('');
}

function secureCompareString_(a, b) {
  a = String(a || '');
  b = String(b || '');
  var maxLen = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < maxLen; i += 1) {
    var ca = i < a.length ? a.charCodeAt(i) : 0;
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

/**
 * v373.5: パスワード pepper を Secret Manager 優先で取得する。
 *
 * 階層:
 *   1. CacheService に直近 5 分以内の値があればそれを返す（API 呼び出し最小化）
 *   2. Secret Manager から取得を試行（cloud-platform scope + IAM 必須）
 *   3. Script Properties (PASSWORD_HASH_PEPPER_V1) にフォールバック（移行期間用）
 *
 * Secret Manager は fail-soft: 障害時は Logger に警告（値は出さない）+ Properties に倒れる。
 * これにより GCP 障害でログイン全停止を避ける。本番完全移行後は Properties fallback を撤去する。
 *
 * 値の出力ルール: 関数内・呼び出し元・ログ・例外メッセージのいずれでも pepper 値を表示しない。
 * 不一致検証など値そのものを比較する場面でも、長さや先頭数文字のみログ出力にとどめる（実装上は出力しない）。
 */
function getPasswordPepper_() {
  // 1. CacheService から
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (cacheErr) { cache = null; }
  if (cache) {
    try {
      var cached = cache.get(PASSWORD_HASH_PEPPER_CACHE_KEY);
      if (cached && typeof cached === 'string' && cached.length > 0) {
        return cached;
      }
    } catch (cacheReadErr) { /* fall through */ }
  }

  // 2. Secret Manager (fail-soft)
  // E2（TRD §1.8）: 本番でないプロジェクトは Secret Manager を読まない（既定の GCP は本番で、同じアカウントなら
  // 本番の pepper が読めてしまう）。スクリプトプロパティのステージング専用の値だけを使う。
  var fromSecretManager = '';
  if (isProductionScript_()) try {
    fromSecretManager = fetchPepperFromSecretManager_();
  } catch (smErr) {
    var smMsg = smErr && smErr.message ? smErr.message : String(smErr);
    // 値は絶対に出さない。失敗事象だけログ
    try { Logger.log('[getPasswordPepper_] Secret Manager fetch failed (fail-soft to Properties): %s', smMsg); } catch (e) {}
  }

  // 3. Properties fallback
  var resolved = fromSecretManager;
  if (!resolved) {
    resolved = String(PropertiesService.getScriptProperties().getProperty(PASSWORD_HASH_PEPPER_PROPERTY) || '').trim();
  }

  if (resolved && cache) {
    try { cache.put(PASSWORD_HASH_PEPPER_CACHE_KEY, resolved, PASSWORD_HASH_PEPPER_CACHE_TTL_SECONDS); } catch (e) {}
  }
  return resolved;
}

/**
 * v373.5: GCP Secret Manager v1 API から pepper を取得する。
 *
 * 失敗時は throw する（呼び出し側で fail-soft 判定）。
 * 値は base64 で返るため Utilities.base64Decode → string 化する。
 */
/**
 * v376.54 (GCP Phase B): Secret Manager の secret 名を解決する。
 * Script Property `PASSWORD_HASH_PEPPER_SECRET_NAME` があればそれを優先し、
 * 未設定なら GCP 実体と同名の既定値 `PASSWORD_HASH_PEPPER_V1` を返す。
 */
function getPasswordPepperSecretName_() {
  var fromProps = '';
  try {
    fromProps = String(PropertiesService.getScriptProperties().getProperty(PASSWORD_HASH_PEPPER_SECRET_NAME_PROPERTY) || '').trim();
  } catch (e) { /* fall through to default */ }
  return fromProps || PASSWORD_HASH_PEPPER_SECRET_NAME_DEFAULT;
}

function fetchPepperFromSecretManager_() {
  var projectId = String(
    PropertiesService.getScriptProperties().getProperty(PASSWORD_HASH_PEPPER_GCP_PROJECT_PROPERTY)
    || PASSWORD_HASH_PEPPER_GCP_PROJECT_DEFAULT
  ).trim();
  if (!projectId) {
    throw new Error('GCP project id not set');
  }
  var url = 'https://secretmanager.googleapis.com/v1/projects/'
    + encodeURIComponent(projectId)
    + '/secrets/' + encodeURIComponent(getPasswordPepperSecretName_())
    + '/versions/latest:access';
  var response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { 'Authorization': 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
    followRedirects: true,
  });
  var code = response.getResponseCode();
  if (code !== 200) {
    // body は error 情報を含むが、Secret 値そのものは含まないので長さだけ確認
    throw new Error('Secret Manager HTTP ' + code);
  }
  var body = response.getContentText();
  if (!body) throw new Error('Empty response');
  var parsed;
  try { parsed = JSON.parse(body); } catch (parseErr) { throw new Error('Invalid JSON response'); }
  if (!parsed || !parsed.payload || !parsed.payload.data) {
    throw new Error('payload.data missing');
  }
  // payload.data は base64 エンコード済み
  var decoded = Utilities.newBlob(Utilities.base64Decode(parsed.payload.data)).getDataAsString();
  if (!decoded) throw new Error('Decoded value empty');
  return decoded.trim();
}

/**
 * v373.5: pepper 取得ヘルスチェック（admin Apps Script editor からの手動実行用）。
 * 値は出力せず、source / length / SHA-256 fingerprint のみ Logger に返す。
 * operator が Secret Manager セットアップ後に Apps Script editor から実行して検証する。
 * admin split のみ top-level callable として残す（member/public からは pruning）。
 */

/**
 * v376.54 (GCP Phase B / docs/250 §10-6): GAS→Cloud Run 接続の事前診断。
 * operator が admin の Apps Script editor から手動 Run する（admin build のみ残存）。
 *
 * 確認内容（AGENTS.md §0 準拠 — token 値・pepper 値は絶対に出力しない）:
 *   1. identity token: 取得可否と payload の aud / iss / email 有無のみ
 *      （aud = 本 script の OAuth クライアント ID。Cloud Run custom audiences 登録に使う）
 *   2. Secret Manager: pepper 取得可否・使用 secret 名・長さのみ
 *   3. Cloud Run /health: Script Property CLOUD_RUN_HASH_SERVICE_URL 設定時のみ、
 *      identity token 認証での HTTP status を確認（未設定なら skip・失敗扱いにしない）
 */

function hmacSha256Hex_(message, secret) {
  return bytesToHex_(Utilities.computeHmacSha256Signature(String(message || ''), String(secret || '')));
}

// ============================================================
// v376.54 (GCP Phase B / docs/240 §4, docs/250 §5): Cloud Run Argon2id 連携
// ============================================================

function isArgon2Enabled_() {
  try {
    return String(PropertiesService.getScriptProperties().getProperty(ARGON2_ENABLED_PROPERTY) || '').toLowerCase() === 'true';
  } catch (e) {
    return false; // Properties 読取不能時は従来 PBKDF2 に倒す（生成側 fail-soft・検証側は方式自動判別で影響なし）
  }
}

function getCloudRunHashServiceUrl_() {
  return String(PropertiesService.getScriptProperties().getProperty(CLOUD_RUN_HASH_SERVICE_URL_PROPERTY) || '').trim();
}

/**
 * Cloud Run password-hash service の共通呼び出し。
 * - 認証: ScriptApp.getIdentityToken()（openid scope 必須・aud は Cloud Run custom audiences 登録済）
 * - 失敗時は throw（fail-closed）。token / password / pepper / response body は例外メッセージ・ログに出さない（AGENTS §0）。
 */
function callCloudRunHashService_(path, payloadObj) {
  var url = getCloudRunHashServiceUrl_();
  if (!url) {
    throw new Error('Cloud Run hash service URL 未設定（Script Property ' + CLOUD_RUN_HASH_SERVICE_URL_PROPERTY + '）');
  }
  var idToken = ScriptApp.getIdentityToken();
  if (!idToken) {
    throw new Error('identity token を取得できません（openid scope 未反映の可能性）');
  }
  var response = UrlFetchApp.fetch(url.replace(/\/+$/, '') + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'Authorization': 'Bearer ' + idToken },
    payload: JSON.stringify(payloadObj),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code !== 200) {
    throw new Error('Argon2 hash service HTTP ' + code);
  }
  var parsed;
  try {
    parsed = JSON.parse(response.getContentText());
  } catch (parseErr) {
    throw new Error('Argon2 hash service invalid JSON response');
  }
  return parsed;
}

/**
 * Cloud Run Argon2id でパスワードをハッシュする。
 * salt 引数は PHC 文字列（$argon2id$...）内に salt が含まれるため未使用（PBKDF2 系との drop-in 互換用）。
 * 返り値: "argon2id:v1:$argon2id$v=19$m=19456,t=2,p=1$..."
 */
function hashPasswordArgon2_(password, salt) {
  var pepper = getPasswordPepper_();
  var body = callCloudRunHashService_('/v1/hash', { password: String(password || ''), pepper: pepper });
  if (!body || typeof body.phc !== 'string' || body.phc.indexOf('$argon2id$') !== 0) {
    throw new Error('Argon2 hash service unexpected response');
  }
  return ARGON2_HASH_PREFIX + body.phc;
}

/**
 * Cloud Run Argon2id でパスワードを検証する。
 * 返り値: { match: boolean, needsRehash: boolean }（verifyPassword_ と同一契約）
 */
function verifyPasswordArgon2_(password, storedHash) {
  if (String(storedHash || '').indexOf(ARGON2_HASH_PREFIX) !== 0) {
    throw new Error('not an argon2id hash');
  }
  var phc = String(storedHash).substring(ARGON2_HASH_PREFIX.length);
  var pepper = getPasswordPepper_();
  var body = callCloudRunHashService_('/v1/verify', { password: String(password || ''), phc: phc, pepper: pepper });
  return { match: body.match === true, needsRehash: body.needsRehash === true };
}

/**
 * v376.54 (GCP Phase B / docs/240 §4): パスワードハッシュ生成の単一スイッチ。
 * `ARGON2_ENABLED=true` なら Cloud Run Argon2id、それ以外は PBKDF2（既定・従来挙動不変）。
 * Argon2 有効時に Cloud Run へ到達できない場合は fail-closed（throw）— docs/240 §6。
 * 生成箇所は必ず本関数を経由し、hashPasswordPbkdf2_ / hashPasswordArgon2_ を直接呼ばない。
 */
function hashPasswordCurrent_(password, salt) {
  if (isArgon2Enabled_()) {
    return hashPasswordArgon2_(password, salt);
  }
  return hashPasswordPbkdf2_(password, salt);
}

/**
 * PBKDF2-HMAC-SHA256 でパスワードをハッシュする。
 * 旧 hashPassword_ と同じシグネチャで呼び出せるが、方式識別子を prefix として返す。
 * 返り値: "pbkdf2:sha256:<hex64>" (71 文字)
 */
function hashPasswordPbkdf2_(password, salt) {
  var dk = pbkdf2HmacSha256_(password, salt, PBKDF2_ITERATIONS, 32);
  var pepper = getPasswordPepper_();
  if (pepper) {
    var mac = hmacSha256Hex_(dk, pepper);
    return 'pbkdf2:sha256:' + PBKDF2_ITERATIONS + ':pepper:' + PASSWORD_HASH_PEPPER_ID + ':' + mac;
  }
  return 'pbkdf2:sha256:' + PBKDF2_ITERATIONS + ':' + dk;
}

/**
 * パスワード検証。ハッシュ方式を自動判別する。
 * - "argon2id:v1:" prefix → Cloud Run Argon2id で検証（v376.54・ARGON2_ENABLED に関わらず常時有効 = rollback 後も既存 Argon2 hash でログイン可）
 * - "pbkdf2:sha256:" prefix → PBKDF2 で検証
 * - それ以外 → 旧 SHA-256 で検証
 * 旧方式で一致した場合は rehash 用フラグを返す。ARGON2_ENABLED=true 中は PBKDF2 一致にも
 * needsRehash=true を返し、呼び出し側の rehash-on-login（hashPasswordCurrent_）で Argon2id へ移行する。
 */
function verifyPassword_(password, salt, storedHash) {
  if (storedHash && String(storedHash).indexOf(ARGON2_HASH_PREFIX) === 0) {
    return verifyPasswordArgon2_(password, storedHash);
  }
  if (storedHash && storedHash.indexOf('pbkdf2:sha256:') === 0) {
    var parts = String(storedHash).split(':');
    if (parts.length === 6 && parts[3] === 'pepper') {
      var pepper = getPasswordPepper_();
      if (!pepper) {
        throw new Error('パスワード検証用pepperが未設定です。管理者へ連絡してください。');
      }
      var pepperIterations = Number(parts[2] || 0);
      var dkPepper = pbkdf2HmacSha256_(password, salt, pepperIterations || PBKDF2_ITERATIONS, 32);
      var mac = hmacSha256Hex_(dkPepper, pepper);
      return {
        match: secureCompareString_(mac, parts[5]),
        needsRehash: pepperIterations !== PBKDF2_ITERATIONS || parts[4] !== PASSWORD_HASH_PEPPER_ID || isArgon2Enabled_(),
      };
    }
    if (parts.length === 4) {
      var iterations = Number(parts[2] || 0);
      var dkVersioned = pbkdf2HmacSha256_(password, salt, iterations || PBKDF2_ITERATIONS, 32);
      return {
        match: secureCompareString_('pbkdf2:sha256:' + (iterations || PBKDF2_ITERATIONS) + ':' + dkVersioned, storedHash),
        needsRehash: true,
      };
    }
    var dk = pbkdf2HmacSha256_(password, salt, PBKDF2_ITERATIONS, 32);
    return {
      match: secureCompareString_('pbkdf2:sha256:' + dk, storedHash),
      needsRehash: true,
    };
  }
  // 旧 SHA-256
  var legacyHash = hashPassword_(password, salt);
  if (legacyHash === storedHash) {
    return { match: true, needsRehash: true };
  }
  return { match: false, needsRehash: false };
}
// gas-src/21_admin_permissions.gs — 管理者権限・ロール。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。


// 2026-12-20 docs/340 §14: 鍵の中で読む → 確かめる → 1 回の一括書き込み（W1・W2・W7）。ホワイトリストは 1 回だけ読む（W8）。
// 新規（ID なし・サーバーが採番して行を足す）は操作ID 必須。ID を指定した保存は、2 回届いても同じ行を同じ内容にするので対象外（データ・IF §15.11）。
// 権限の解決キャッシュの消去は書けた後・鍵の外（W5）

// 管理者権限の監査ログ（T_監査ログ・op: ADMIN_PERMISSION_CREATE / UPDATE / DELETE）。
// 作成は全項目、編集は変わった項目だけ、削除は誰の権限を外したか（Googleメール・権限コード・ロールID）を残す

// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須（データ・IF §15.11）。最後のマスターの確かめと書き込みを同じ鍵の中で行う
// （以前は鍵が無く、2 人が別のマスターを同時に消すと 0 人になりえた）。ホワイトリストは 1 回だけ読む（W8）

// ─── docs/246 Phase 2-A: ロール CRUD ─────────────────────────────────

// 監査ログ（T_監査ログ）への書き込みの唯一の出口。まとめて 1 回で書く。
// entries: [{ operatorEmail, operation, tableName, recordId, fieldName, oldValue, newValue }]
// 監査ログのシートが無い（スキーマ未整備）ときは何もしない。
function appendAuditLogEntries_(entries) {
  if (!entries || entries.length === 0) return 0;
  var sheet = getLogSs_().getSheetByName('T_監査ログ');
  if (!sheet) return 0;
  var now = new Date().toISOString();
  var text = function(v) { return v === null || v === undefined ? '' : String(v); };
  var rows = entries.map(function(e) {
    return [Utilities.getUuid(), now, text(e.operatorEmail), text(e.operation), text(e.tableName),
      text(e.recordId), text(e.fieldName), text(e.oldValue), text(e.newValue)];
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  return rows.length;
}

/**
 * T_権限ロール 全件 + メニュー定義 + 各ロールの assignedCount を返す。
 * Caller: 任意の admin（system-permissions menu アクセス権者）。
 */



// ロールの監査ログの 1 件（T_監査ログ・op: ROLE_CREATE / ROLE_UPDATE / ROLE_DELETE / ROLE_DUPLICATE）

// ロールの作成・更新の書く計画（saveRole_ と duplicateRole_ が共有する・DB に直接書かない）。
// 返すもの: { result: 応答と記録の要約, audit: 書けた後に書く監査ログ }

// 2026-12-20 docs/340 §14: 鍵の中で読む → 確かめる → 1 回の一括書き込み。T_権限ロール は 1 回だけ読む（W8）。
// 新規（行を足す）は操作ID 必須、更新は 1 行の上書きなので対象外（データ・IF §15.11）。
// 監査ログ・キャッシュの消去は書けた後・鍵の外（W5・TRD §3.3 W2 の例外）。監査ログを書けなければ auditLogFailed: true

// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須。割当の確かめと書き込みを同じ鍵の中で行う

// 2026-12-20 docs/340 §14: 複製は行を足すので操作ID 必須。以前は saveRole_ を呼んでから複製の監査ログを書いており、
// 応答が届かず押し直すと同じ名前で止まるか、名前を変えると 2 つ目ができた。作成と同じ計画（planRoleSave_）を 1 回の書き込みにした



// gas-src/22_admin_views.gs — 管理画面のダッシュボード・初期データ。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// 2026-11-12 docs/332 S1: ダッシュボードは完成品（プロパティ）。書き込みの最下層（clearAdminDashboardCache_）で古い印、
// 時間トリガー refreshSnapshotsJob が作り直す。未処理件数も一緒に作る（応答のときに権限で絞る）




// ─── 2026-11-15 docs/332 §13: 管理画面の初期データ（TRD §1.3.1・データ・IF §5.6） ─────────────
// 説明は関数の中に置く（公開・会員の build では関数ごと削られ、外のコメントだけが残るため）。
var ADMIN_BOOT_FORMAT_ = 1;





// gas-src/30_members.gs — 会員・職員・入会・退会・会員種別の変更。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// v235: loginId をセッションアンカーとして受け取り、T_認証アカウントから現在の memberId/staffId を解決する。
// ロール変換後にフロントエンドのセッションが古い memberId を持っていても自動補正される。
// 後方互換: loginId のみ指定時は T_認証アカウントから解決。memberId のみ指定（旧形式）も引き続き動作。
function getMemberPortalData_(payload) {
  var ss = getOrCreateDatabase_();
  // 必要なシートを 1 回ずつだけ読む。以前は T_認証アカウント を 2 回、研修申込の妥当性検査で
  // T_会員・T_研修・T_事業所職員をもう 1 回ずつ読んでいた（このデータはキャッシュされず毎回読む）。
  var portalRowsBySheet = getRowsAsObjectsBatch_(ss, [
    'T_認証アカウント',
    'T_会員',
    'T_事業所職員',
    'T_研修',
    'T_研修申込',
    'T_年会費納入履歴',
    'T_外部申込者',
  ]);
  var memberId = '';
  var staffId = '';
  var resolvedByLoginId = false;

  var loginId = String(payload && payload.loginId || '').trim();
  if (loginId) {
    // loginId から現在の有効な認証アカウントを解決する（セッションアンカー方式）
    var authRows = portalRowsBySheet['T_認証アカウント'].filter(function(r) {
      return !toBoolean_(r['削除フラグ'])
        && toBoolean_(r['アカウント有効フラグ'])
        && String(r['ログインID'] || '').trim() === loginId
        && String(r['認証方式'] || '') === 'PASSWORD';
    });
    if (!authRows.length) {
      throw new Error('認証アカウントが見つかりません（loginId: ' + loginId + '）。再ログインしてください。');
    }
    memberId = String(authRows[0]['会員ID'] || '').trim();
    staffId = String(authRows[0]['職員ID'] || '').trim();
    resolvedByLoginId = true;
  } else {
    // 後方互換: memberId 直接指定（管理者が代理参照する場合など）
    memberId = String(payload && payload.memberId || '').trim();
  }

  if (!memberId) {
    throw new Error('loginId または memberId が未指定です。');
  }

  var memberRows = portalRowsBySheet['T_会員'].filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === memberId;
  });
  if (!memberRows.length) {
    throw new Error('対象会員が見つかりません（memberId: ' + memberId + '）。');
  }
  var staffRows = portalRowsBySheet['T_事業所職員'].filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === memberId;
  });
  var memberAuthRows = portalRowsBySheet['T_認証アカウント'].filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === memberId;
  });
  var visibleStaff = limitPortalStaffToCaller_(staffRows, memberAuthRows, staffId);
  staffRows = visibleStaff.staffRows;
  memberAuthRows = visibleStaff.authRows;
  var applicationRows = getTrainingApplicationRows_(ss, {
    appliedOnly: true,
    memberId: memberId,
    rows: portalRowsBySheet['T_研修申込'],
    context: buildTrainingApplicationRelationContextFromRows_(portalRowsBySheet),
  });
  // B-01: 申し込み済み研修IDセットを事前構築し、全件スキャンを回避する
  var appliedIdSet = {};
  for (var ai = 0; ai < applicationRows.length; ai++) {
    appliedIdSet[String(applicationRows[ai]['研修ID'] || '')] = true;
  }
  var nowTs = Date.now();
  var trainingRows = portalRowsBySheet['T_研修'].filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    // 申し込み済みは必ず含める（履歴表示のため）
    if (appliedIdSet[String(r['研修ID'] || '')]) return true;
    var availability = computeTrainingAvailability_(r, { now: new Date(nowTs) });
    if (availability.lifecycleStatus !== 'PUBLISHED') return false;
    if (availability.isApplicationOpen || availability.applicationStatus === 'NOT_STARTED') return true;
    return false;
  });
  var feeRows = portalRowsBySheet['T_年会費納入履歴'].filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === memberId;
  });
  var memberTypeFeeMap = getAnnualFeeAmountMap_(ss);

  var result = {
    members: mapMembersForApi_(ss, memberRows, staffRows, memberAuthRows, applicationRows, feeRows, memberTypeFeeMap),
    trainings: mapTrainingRowsForApi_(trainingRows),
    // 会員マイページの選択肢・名称（公開と同じ許可リストの表だけ・属性なし）
    masters: masterOptionsForClient_(ss, 'PUBLIC'),
  };

  // loginId 解決時は現在の memberId/staffId をレスポンスに含め、フロントエンドがセッションを自動補正できるようにする
  if (resolvedByLoginId) {
    result.resolvedMemberId = memberId;
    result.resolvedStaffId = staffId;
  }

  return result;
}

// B-15（2026-10-23）: 事業所の一般職員には同僚の行（氏名・メール・CM 番号＝ログイン ID）を返さない。
// docs/03 §3.5「STAFF は自分の情報のみ閲覧」。以前は全員分を返し、画面にも出ていた。
// 代表者・管理者は職員を管理するので全員分。それ以外の権限・自分の行が無いときは自分だけ（閉じる側に倒す）。
// 保存は updateMemberSelf_ が送られなかった職員を DB の値のまま残すので、自分の行だけで足りる。
function limitPortalStaffToCaller_(staffRows, authRows, callerStaffId) {
  var ownId = String(callerStaffId || '').trim();
  if (!ownId) return { staffRows: staffRows, authRows: authRows }; // 個人・賛助会員
  var own = staffRows.filter(function(r) { return String(r['職員ID'] || '').trim() === ownId; });
  var role = own.length ? String(own[0]['職員権限コード'] || '').trim() : '';
  if (role === 'REPRESENTATIVE' || role === 'ADMIN') return { staffRows: staffRows, authRows: authRows };
  return {
    staffRows: own,
    authRows: authRows.filter(function(r) { return String(r['職員ID'] || '').trim() === ownId; }),
  };
}

function mapMembersForApi_(ss, memberRows, staffRows, authRows, applicationRows, feeRows, memberTypeFeeMap, options) {
  var includeAdminStatusNote = options && options.includeAdminStatusNote === true;
  var memberMap = {};
  for (var memberIdx = 0; memberIdx < memberRows.length; memberIdx += 1) {
    memberMap[String(memberRows[memberIdx]['会員ID'] || '')] = memberRows[memberIdx];
  }

  var loginByMemberId = {};
  var loginByStaffId = {};
  for (var i = 0; i < authRows.length; i += 1) {
    var a = authRows[i];
    if (String(a['認証方式'] || '') !== 'PASSWORD') continue;
    if (!toBoolean_(a['アカウント有効フラグ'])) continue;
    var authMemberId = String(a['会員ID'] || '');
    var staffId = String(a['職員ID'] || '');
    if (staffId) {
      loginByStaffId[staffId] = String(a['ログインID'] || '');
    } else if (authMemberId) {
      loginByMemberId[authMemberId] = String(a['ログインID'] || '');
    }
  }

  var applicationsByMember = {};
  var applicationsByStaff = {};
  for (var j = 0; j < applicationRows.length; j += 1) {
    var app = applicationRows[j];
    var trainingId = String(app['研修ID'] || '');
    var appMemberId = getMemberIdFromApplication_(app);
    var appStaffId = String(app['職員ID'] || '');
    if (appStaffId) {
      if (!applicationsByStaff[appStaffId]) applicationsByStaff[appStaffId] = [];
      applicationsByStaff[appStaffId].push(trainingId);
    } else if (appMemberId) {
      if (!applicationsByMember[appMemberId]) applicationsByMember[appMemberId] = [];
      applicationsByMember[appMemberId].push(trainingId);
    }
  }

  var feeByMember = {};
  var annualFeeTransferAccount = getAnnualFeeTransferAccountSetting_(ss);
  for (var k = 0; k < feeRows.length; k += 1) {
    var f = feeRows[k];
    var feeMemberId = String(f['会員ID'] || '');
    if (!feeByMember[feeMemberId]) feeByMember[feeMemberId] = [];
    var feeItem = {
      id: String(f['年会費履歴ID'] || ''),
      year: Number(f['対象年度'] || 0),
      status: String(f['会費納入状態コード'] || 'UNPAID'),
      confirmedDate: normalizeDateInput_(f['納入確認日']),
      amount: resolveAnnualFeeAmount_(memberMap[feeMemberId], memberTypeFeeMap, Number(f['金額'] || 0)),
      note: String(f['備考'] || ''),
      updatedAt: String(f['更新日時'] || ''),
    };
    if (feeItem.status === 'UNPAID') {
      feeItem.transferAccount = parseTransferAccount_(f['備考'], annualFeeTransferAccount);
    }
    feeByMember[feeMemberId].push(feeItem);
  }

  // v106: 退職者の年度フィルタ — 翌年度（4/1〜）から非表示
  var currentFiscalYearStart = getFiscalYearStart_(new Date());
  var staffByMember = {};
  for (var s = 0; s < staffRows.length; s += 1) {
    var st = staffRows[s];
    var staffNameFields = normalizeStaffNameFields_(st);
    var stStatus = String(st['職員状態コード'] || 'ENROLLED') === 'LEFT' ? 'LEFT' : 'ENROLLED';
    // v106: 退職済み職員で退職日が今年度開始より前なら非表示（データは保持）
    if (stStatus === 'LEFT') {
      var stWithdrawn = normalizeDateInput_(st['退会日']);
      if (stWithdrawn && new Date(stWithdrawn + 'T00:00:00+09:00') < currentFiscalYearStart) {
        continue;
      }
    }
    var stMemberId = String(st['会員ID'] || '');
    if (!staffByMember[stMemberId]) staffByMember[stMemberId] = [];
    var stId = String(st['職員ID'] || '');
    staffByMember[stMemberId].push({
      id: stId,
      loginId: loginByStaffId[stId] || '',
      lastName: staffNameFields.lastName,
      firstName: staffNameFields.firstName,
      lastKana: staffNameFields.lastKana,
      firstKana: staffNameFields.firstKana,
      name: staffNameFields.name,
      kana: staffNameFields.kana,
      email: String(st['メールアドレス'] || ''),
      careManagerNumber: String(st['介護支援専門員番号'] || ''),
      role: String(st['職員権限コード'] || 'STAFF'),
      status: stStatus,
      joinedDate: normalizeDateInput_(st['入会日']),
      withdrawnDate: normalizeDateInput_(st['退会日']),
      mailingPreference: String(st['メール配信希望コード'] || 'YES'),
      midYearWithdrawal: false,
      participatedTrainingIds: uniqueStrings_(applicationsByStaff[stId] || []),
    });
  }

  return memberRows.map(function(m) {
    var id = String(m['会員ID'] || '');
    var type = String(m['会員種別コード'] || 'INDIVIDUAL');
    var history = buildMemberAnnualFeeHistory_(m, feeByMember[id] || [], memberTypeFeeMap);
    var mappedMember = {
      id: id,
      loginId: loginByMemberId[id] || '',
      careManagerNumber: String(m['介護支援専門員番号'] || loginByMemberId[id] || ''),
      lastName: String(m['姓'] || ''),
      firstName: String(m['名'] || ''),
      lastKana: String(m['セイ'] || ''),
      firstKana: String(m['メイ'] || ''),
      type: type,
      staff: type === 'BUSINESS' ? (staffByMember[id] || []) : undefined,
      officeName: String(m['勤務先名'] || ''),
      officeNumber: String(m['事業所番号'] || ''),
      officePostCode: String(m['勤務先郵便番号'] || ''),
      officePrefecture: String(m['勤務先都道府県'] || ''),
      officeCity: String(m['勤務先市区町村'] || ''),
      officeAddressLine: String(m['勤務先住所'] || ''),
      officeAddressLine2: String(m['勤務先住所2'] || ''),
      phone: String(m['勤務先電話番号'] || ''),
      fax: String(m['勤務先FAX番号'] || ''),
      homePostCode: String(m['自宅郵便番号'] || ''),
      homePrefecture: String(m['自宅都道府県'] || ''),
      homeCity: String(m['自宅市区町村'] || ''),
      homeAddressLine: String(m['自宅住所'] || ''),
      homeAddressLine2: String(m['自宅住所2'] || ''),
      mobilePhone: String(m['携帯電話番号'] || ''),
      mailingPreference: String(m['発送方法コード'] || 'EMAIL'),
      preferredMailDestination: String(m['郵送先区分コード'] || 'OFFICE'),
      staffLimit: (function() {
        var n = Number(m['職員数上限']);
        return isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
      })(),
      email: String(m['代表メールアドレス'] || ''),
      status: (function() {
        var s = String(m['会員状態コード'] || 'ACTIVE');
        if (s === 'WITHDRAWN') return 'WITHDRAWN';
        if (s === 'WITHDRAWAL_SCHEDULED') return 'WITHDRAWAL_SCHEDULED';
        return 'ACTIVE';
      })(),
      joinedDate: normalizeDateInput_(m['入会日']),
      withdrawnDate: normalizeDateInput_(m['退会日']),
      withdrawalProcessDate: normalizeDateInput_(m['退会処理日']),
      midYearWithdrawal: false,
      annualFeeHistory: history,
      participatedTrainingIds: type === 'BUSINESS' ? [] : uniqueStrings_(applicationsByMember[id] || []),
    };
    if (includeAdminStatusNote) {
      mappedMember.statusNote = String(m['ステータスメモ'] || '');
    }
    return mappedMember;
  });
}

function getAnyPasswordLoginIdByMemberId_(ss, memberId) {
  var rows = getRowsAsObjects_(ss, 'T_認証アカウント');
  for (var i = 0; i < rows.length; i += 1) {
    var r = rows[i];
    if (toBoolean_(r['削除フラグ'])) continue;
    if (String(r['認証方式'] || '') !== 'PASSWORD') continue;
    if (!toBoolean_(r['アカウント有効フラグ'])) continue;
    if (String(r['会員ID'] || '') !== String(memberId || '')) continue;
    var loginId = String(r['ログインID'] || '');
    if (loginId) return loginId;
  }
  return '';
}


// ── 入会処理 ──────────────────────────────────────────

// v376.73: 入会申込のサーバ側検証。公開ポータル（認証不要）から届く値を信用しない。
// 検証パターンは各関数内ローカルに置く方針（build pruner の regex 罠。AGENTS.md §3 の
// 正本レジストリ「GAS 側は各関数内ローカル」に従う）。src/shared/validators.ts と
// 同じ規則なので、片方を変えたらもう片方も同時に直すこと。

// ── 入会申込処理（統合フォーム用）──────────────────────────


// v376.73: 入会承認の本体。呼び出し側（approveAdminChangeRequest_）は 1 度に 1 件しか
// 処理しないが、事務局が複数人で同時に承認すると会員ID・ログインIDの採番が競合するため
// ScriptLock で直列化する（管理画面の資格情報発行 adminIssueMemberCredential_ と同じ扱い）。
// 2026-12-20（docs/340 §9.5・段 4 の 4 回目・E1・データ・IF §15.6）: 書き込み計画（planTx）に会員・職員・認証アカウントの行を
// 積むだけにし、その場では書かない（以前は appendRow を 4 か所で行い、途中で止まると「会員はできたのに申請は審査待ち」が残り、
// 承認し直すと会員がもう 1 人できた）。呼ぶのは入会の承認の計画（changeRequestPlanApproveMemberApplication_）だけで、
// 計画なしでは呼べない。確かめる内容と書く値は以前と同じ。
// 戻り値: { result: 操作記録に残してよい要約（会員ID・職員の人数だけ）, credentialMails: 書けた後に送る認証情報メール }。
// credentialMails は初期パスワードの平文を含む。sendMemberApplicationCredentialMails_ にだけ渡し、記録・応答・ログに出さない。

// 入会の承認が書けた後に、認証情報メール（初期パスワードつき）を送る（鍵の外・新しく書いたときだけ）。
// 1 通の失敗で残りを止めない。docs/307 S11（2026-10-24）: 送ったものだけを数える（配信停止で抑止されたものを「送信済み」に数えない）。
// 戻り値: { emailsSent, emailsSuppressed, failed }


// 2026-10-13 operator 判断: 申込・追加された介護支援専門員番号が、既存の会員・職員と重なるときは
// **承認で止める**。以前は番号だけを根拠に既存者を自動で移し（個人→職員・他事業所→自事業所）、
// メールを申請者の値で上書きしていた。他人の番号で申し込めば、その人の会員資格とメールを奪えた。
// 同一人物の移籍なら、事務局が会員の移行機能で手動で行う。
// 戻り値: 重なりの説明（承認者向け）の配列。重なりが無ければ空配列。

var CARE_MANAGER_CONFLICT_GUIDANCE_ = '同一人物かを確認し、移籍であれば会員の移行機能で手動で処理してください。この申請は差し戻してください。';




// v368: 変更申請の人間可読サマリーを生成する
//   changeData: { fields?: {key:value}, staffAdd?: [...], staffRemove?: [...], applicationPayload?: {...} }
//   requestType: MEMBER_APPLICATION / MEMBER_UPDATE / WITHDRAWAL / STAFF_ADD / STAFF_REMOVE

// v368: 申請種別ラベル変換（テンプレ差込変数 {{申請種別}} 用）
var REQUEST_TYPE_LABEL_ = {
  MEMBER_APPLICATION: '入会申込',
  MEMBER_UPDATE: '登録情報変更申請',
  WITHDRAWAL: '退会申請',
  STAFF_ADD: '職員追加申請',
  STAFF_REMOVE: '職員除籍申請',
};

// 事業所入会申込の申請者連絡先は、職員入力順ではなく REPRESENTATIVE のメールアドレス。
// 代表者不在・メール未入力は空文字で返し、呼出元で fail-close する。


// v376.72: T_研修申込.申込ID の採番はこの 1 関数に集約する（AGENTS.md §3 の DRY 原則）。
// 以前は 4 箇所が別々に採番しており、同じ列に 3 通りの形式が混在していた
// （会員セルフ = AP- + 10 桁 / 外部申込 = 素の UUID / 名簿への手動追加 = AP- + 8 桁）。
// 一意性は保たれていたため既存データは振り直さない。取消は完全一致で引くため形式変更の影響を受けない。
function generateTrainingApplyId_() {
  return 'AP-' + Utilities.getUuid().replace(/-/g, '').substring(0, 10).toUpperCase();
}

// v376.73: 事業所会員の職員数上限（全体既定）の取得をここに集約する。
// 以前は getSystemSettings_ が `Number(m['DEFAULT_BUSINESS_STAFF_LIMIT'] || 10)` で読み、
// 入会承認は 10 をリテラルで書いていたため、設定を変えても新規申込に反映されなかった。

// v376.73: 認証アカウントの現在のログインID一覧。採番の重複回避に使う。
// 削除フラグや有効フラグで絞らない — 無効な行でもログインIDは占有され続けるため
// （findRowByColumnValue_ は先頭一致の 1 行しか返さない。重複すると後から作られた側が
//  永久にログインできなくなる。退会者の再入会で実際に起こる）。

// ── 会員・職員の管理の書き込み（2026-12-20・docs/340 §11・データ・IF §15.8・TRD §3.3 W1〜W3・W5）──────────
// 管理画面の会員・職員の書き込みと、会員本人の退会の取消が共有する部品。
// 操作ID を確かめ、鍵（スクリプトの鍵）の中で操作記録を確かめてから計画（planFn(tx, ss)）を作り、本体の行と操作記録を 1 回の一括書き込みで書く。
// 計画は DB に直接書かない（確かめて書き込み計画に積むだけ）。キャッシュの消去・監査ログ・Chat は呼ぶ側が鍵を手放してから、新しく書いたときだけ出す。

// 応答: 結果の要約 + 書けた後の作用の結果 + operationId・alreadyApplied（データ・IF §15.8）
function memberRecordedAnswer_(outcome, extra) {
  var answer = {};
  Object.keys(outcome.result || {}).forEach(function(k) { answer[k] = outcome.result[k]; });
  Object.keys(extra || {}).forEach(function(k) { answer[k] = extra[k]; });
  answer.operationId = outcome.operationId;
  answer.alreadyApplied = !!outcome.alreadyApplied;
  return answer;
}

// 会員・職員の保存が消していたキャッシュ（書けた後・鍵の外で 1 回）
function clearMemberWriteCaches_() {
  clearAllDataCache_();
  clearAdminDashboardCache_();
  clearTrainingManagementCache_();
}

// 書けた後の監査ログ（別のスプレッドシート・TRD §3.3 E2）。書けなければ Chat の要確認で知らせ、answer.auditLogFailed を立てる（保存は取り消さない）

// 書けた後の Chat（失敗しても保存は取り消さない・W5）

// 会員の行を読んで、書く列がそろっているかを確かめる（無ければ 1 セルも書かずに止める・W1）

// ── 退会処理（管理画面の即時退会）──────────────────────────────────────────
// 2026-12-20（docs/340 §11）: 操作ID 必須。会員の行の差分セル（会員状態・退会日・削除フラグ・更新日時。値は以前と同じ）と
// 認証アカウントの停止・操作記録を 1 回の一括書き込みで書く。以前は会員の行全体と認証を別々にその場で書いていた

// 書き込み計画の中で使う更新日時（2026-12-20・docs/340 §9.5・段 4 の 5 回目）。計画が無ければ今の時刻。
// 計画では 1 つの計画で同じ時刻を使う。同じ行を 2 つの関数が変える計画（例: 認証アカウントのログインID の変更と、同じ行の停止）で、
// 更新日時が 1 ミリ秒ずれると txUpdateRow_ が「同じセルに異なる値」として計画ごと止めるため
function planTxNowIso_(planTx) {
  if (!planTx) return new Date().toISOString();
  if (!planTx.nowIso) planTx.nowIso = new Date().toISOString();
  return planTx.nowIso;
}

// ── 事業所職員の除籍処理 ──────────────────────────────────────
// T_事業所職員の状態を LEFT に変更し、T_認証アカウントの有効フラグを false にする
// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、同じ確認と同じ値で差分セルを計画に積み、
// その場では書かずキャッシュも消さない（変更申請の承認が、申請・操作記録と 1 回の一括書き込みで書くため。消すのは呼ぶ側が書けた後）。
// 渡さなければ今までどおりその場で書く（管理画面の除籍）。

// 管理画面の職員の除籍（2026-12-20・docs/340 §11）: 操作ID 必須。除籍の計画（変更申請の承認と同じ確認・同じ値）を
// 操作記録と 1 回の一括書き込みで書く。キャッシュの消去と Chat は書けた後・鍵の外・新しく書いたときだけ

// ── 会員IDに紐づく全認証アカウントの有効フラグを false にする ──
// docs/307 S42（2026-10-24）: シートや列が無ければ止め、無効にした件数を返す。
// 以前は黙って戻り、退会・削除なのにログインが有効なまま「完了」になりえた。
// 2026-12-20（docs/340 §9.5・段 4 の 2 回目）: planTx（書き込み計画）を渡すと、その場で書かずに差分セルを計画に積む
// （退会の承認が、会員・申請・操作記録と 1 回の一括書き込みで書くため）。渡さなければ今までどおりその場で書く。

// ── 職員IDに紐づく認証アカウントの有効フラグを false にする ──
// v376.100: 職員の介護支援専門員番号を変えたときにログインIDを追従させる。
// 個人会員（CM番号）・事業所会員（事業所番号）は以前からログインIDを書き換えており、
// 職員だけが追従していなかった（v376.99 の調査で判明）。
//
// 既存の不一致は直さない。ここは「これから変えたとき」にだけ効く。
// 一括で書き換えると、現に使われているログインIDを奪うことになるため。
//
// 戻り値: { changed: bool, before: string, after: string, staffEmail: string }
// T_認証アカウント のログインIDを書き換える唯一の場所（2026-09-27 集約）。
//
// 呼び出し元は「どの行か」と「新しいIDを何にするか」だけを決める。
// 行の特定・重複の検出・更新日時・書き戻し・before/after の返却はここが持つ。
// 以前は会員のCM番号・事業所番号・職員のCM番号で 3 箇所が別々にシートを叩いており、
// 重複回避が入っているのは職員だけだった。
//
// resolveNewLoginId(before, otherLoginIds) が新しいIDを返す。
// 空を返すか before と同じなら何もしない。
// 返したIDが他の行と衝突する場合は **書き換えない**（同じログインIDが 2 つできると
// どちらもログインできなくなる。v376.73 で実際に起きた）。衝突は collision で返す。
//
// 2026-12-20（docs/340 §9.5・段 4 の 5 回目）: planTx（書き込み計画）を渡すと、その場で書かずに差分セルを計画に積む
// （情報変更の承認が 1 回の一括書き込みで書くため）。同じ計画で先に採番・変更したログインID（planTx.plannedLoginIds）とも重ねず、
// 変えたログインID をそこへ足す。同じ計画でログインIDをもう変えた行をもう一度変えようとしたら、何も積まずに止める
// （計画の中の 2 つの変更はどちらかしか書けない）。渡さなければ今までどおりその場で書く。

// planTx を渡すと書き込み計画に積む（updateAuthAccountLoginId_ を参照・情報変更の承認）

// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、その場で書かずに差分セルを計画に積む
// （職員の除籍の承認が 1 回の一括書き込みで書くため）。渡さなければ今までどおりその場で書く。

// ── v127: 職員IDに紐づく認証アカウントの有効フラグを true に復旧する ──
// 2026-12-20（docs/340 §11）: planTx（書き込み計画）を渡すと、その場で書かずに差分セルを計画に積む（管理画面の職員の保存）

// ── v126: 事業所会員の予約退会（Scheduled Cancellation）──
// 翌年度4/1に退会を予約する。退会日まではサービス完全利用可能（アカウントは無効化しない）。
// 2026-12-20（docs/340 §11）: 操作ID 必須。会員の行の差分セル（会員状態・退会日・更新日時）と操作記録を 1 回の一括書き込みで書く

// ── v126: 予約退会のキャンセル ──
// 2026-12-20（docs/340 §11）: 操作ID 必須。会員の行の差分セルと操作記録を 1 回の一括書き込みで書く

// ── v127: 職員個別更新（status/role 変更対応拡張）──
// 2026-12-20（docs/340 §9.5・段 4 の 5 回目）: planTx（書き込み計画）を渡すと、同じ検証・同じ値で職員の行の差分セルを計画に積み、
// その場では書かずキャッシュも消さない（情報変更の承認が 1 回の一括書き込みで書くため。消すのは呼ぶ側が書けた後）。
// 計画では氏名・フリガナ・メール・介護支援専門員番号・日付・メール配信だけを扱い、権限（role）・状態（status）の変更は受け付けない
// （権限の変更は旧代表者の行を、状態の変更は認証アカウントの停止・復旧と役員の自動退任 autoRetireOfficerByStaffId_ を書くため。承認は送らない）。
// 同じ計画で除籍を積んだ職員・もう変更を積んだ職員も受け付けない（同じ行を 2 回変える計画にしない）。
// 検証はすべて計画に積む前に済ませるので、止まったときは何も積まれていない。渡さなければ今までどおりその場で書く。
// 2026-12-20（docs/340 §11）: opts.allowRoleStatusChange（管理画面の職員の保存）なら、計画でも権限・状態の変更を受け付け、
// 旧代表者の降格・認証アカウントの停止と復旧・役員の自動退任も同じ計画に積む（以前はそれぞれその場で書き、旧代表者を降格した後で確認に落ちることがあった）

// 管理画面の職員の保存（2026-12-20・docs/340 §11・データ・IF §15.8）: 操作ID 必須。本人の行・旧代表者の降格・認証の停止と復旧・
// 役員の自動退任・操作記録を 1 回の一括書き込みで書く。キャッシュの消去と Chat は書けた後・鍵の外・新しく書いたときだけ

// ── v126: 翌年度の4月1日を返す ──

// ── v125: 会員種別変更（個人↔事業所メンバーのシームレス転換）──

// tx（省略可）: 渡せば予約だけ（会員移行の一括更新）。省略すればその場で書く



// tx（省略可）: 渡せば予約だけ（会員移行の一括更新。本体と同じ 1 回で書くので完了記録になる）

// tx（省略可）: 渡せば予約だけ（会員移行の一括更新）。省略すればその場で書く（役員の紐づけ変更など）



// ── 操作ID: 移行 1 回ごとの識別子。完了記録（T_人物統合ログ のログID）を本体と同じ一括更新で書く ──

// 完了記録を探す（SpreadsheetApp で読む。書込みより前・別の実行で使う）


// 応答が失われたときの照会（画面から。読むだけ）

// 一括更新の結果が不明（5xx・応答なし）のとき、完了記録を API で読んで確かめる（P0: SpreadsheetApp は古い）。
// 2026-12-19: 確かめ方は全機能の共通部品（confirmRecordAppliedViaApi_・docs/340 段 1）に寄せた

// 2026-10-31: 移行が書き込む全表と、無条件に読み書きする列（docs/316 §2・A）。
// 以前は 2 表だけで、役員まわり・ホワイトリストは表や列が無いと 0 件として素通りしていた。
// T_人物統合ログ は無ければ appendPersonMergeLog_ が作るので含めない。
// 列はテーブル定義に存在すること（test:officer-person が確かめる）。
var MEMBER_CONVERSION_REQUIRED_COLUMNS_ = [
  { table: 'T_会員', columns: ['会員ID', '会員種別コード', '会員状態コード', '入会日', '退会日', '介護支援専門員番号', '更新日時', '削除フラグ'] },
  { table: 'T_事業所職員', columns: ['職員ID', '会員ID', '職員権限コード', '職員状態コード', '入会日', '退会日', '介護支援専門員番号', '更新日時', '削除フラグ'] },
  { table: 'T_認証アカウント', columns: ['認証ID', '会員ID', '職員ID', 'システムロールコード', 'アカウント有効フラグ', '削除フラグ'] },
  { table: 'T_管理者Googleホワイトリスト', columns: ['紐付け認証ID', '紐付け会員ID', '削除フラグ'] },
  { table: 'T_研修申込', columns: ['会員ID', '職員ID', '申込者ID', '削除フラグ'] },
  { table: 'T_役員', columns: ['会員ID', '職員ID', '削除フラグ'] },
  { table: 'T_振込口座', columns: ['会員ID', '職員ID', '削除フラグ'] },
  { table: 'T_請求', columns: ['会員ID', '職員ID', '削除フラグ'] },
  { table: 'T_支払い', columns: ['会員ID', '職員ID', '削除フラグ'] },
  // 書かないが、処理待ちの申請を確かめるために読む（docs/316 C）
  { table: 'T_変更申請', columns: ['申請ID', '会員ID', '申請種別コード', '申請状態コード', '申請内容JSON', '削除フラグ'] },
];

// 2026-10-31 operator 決定（docs/316 C）: 本人に処理待ちの変更申請があれば、書き込む前に移行を止める。
// 申請は移行前の会員ID・職員IDを指すため、移行後に承認すると別の人・退会済みの行に効いてしまう。
// 管理者が申請を承認か却下してから移行をやり直し、必要なら本人が移行後に申請し直す。
// 本人の申請: (a) 個人・賛助会員としての申請（会員ID 一致）
//            (b) 事業所の申請のうち、この人を職員の追加・情報変更・除籍の対象に含むもの
//                （情報変更は職員ID、追加・除籍は介護支援専門員番号で人を指す）
// 申請内容が読めない申請は本人のものか確かめられないので、データ異常として止める。
// 処理待ちの申請があるのは通常の業務状態なので、Chat の異常通知は出さない。

// 処理待ちの申請があれば止める（書き込みの前に呼ぶ）

// 事業所あての処理待ちの変更申請（入会申込を除く）の申請IDを返す。
// 2026-11-01 operator 決定（docs/316 §2 の 7）: 最後の在籍職員を移行すると事業所が自動退会するため、
// 事業所に処理待ちの申請が 1 件でもあれば止める（処理待ちの職員追加を承認すれば 0 人にならない）。
// 申請の中身は問わないので、内容の読めない申請もここでは「処理待ち」として数える。



// 渡された ss だけで移行する（本番 DB を自分では開かない）。
// 2026-10-31: 隔離 E2E（docs/317 §2.1）が一時スプレッドシートを渡して本物の移行を通すために入口から分けた。

// tx: 書込みの予約先（createSheetWriteTx_）。ここでは DB に書かない（convertMemberTypeOn_ が一括で書く）
// logId: 完了記録（T_人物統合ログ のログID）に使う操作ID

// tx・logId は convertStaffToIndividual_ と同じ（ここでは DB に書かない）

// ── 会員セルフ退会申請（年度末退会予約）──────────────────────
// パスワード再認証 → 会員状態を WITHDRAWAL_SCHEDULED に変更 → 退会日を年度末(3/31)に設定
// アカウントは無効化しない（年度末までログイン可能）
// 2026-12-20（docs/340 §9.5・段 4 の 6 回目・TRD §3.3 W1〜W3・W5・データ・IF §15.6）: 操作ID 必須。
// パスワードの再確認は鍵の前。鍵の中で操作記録を確かめてから会員の状態・代表者を確かめ、会員の行の差分セルと操作記録を
// 1 回の一括書き込みで書く（以前は行全体をその場で上書きしていた）。同じ操作ID の 2 回目は「申請済み」で断らずに最初の結果を返す。
// キャッシュの消去は鍵を手放して書けた後、新しく書いたときだけ（Chat は入口が alreadyApplied を見て出す）
function withdrawSelf_(payload) {
  if (!payload || !payload.loginId || !payload.password || !payload.memberId) {
    throw new Error('退会申請に必要な情報が不足しています。');
  }

  var loginId = String(payload.loginId).trim();
  var password = String(payload.password);
  var memberId = String(payload.memberId).trim();
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);

  // ── パスワード再認証（changePassword_ と同パターン）──
  var ss = getOrCreateDatabase_();
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) throw new Error('認証アカウントテーブルが見つかりません。');

  var authRowInfo = findRowByColumnValue_(authSheet, 'ログインID', loginId);
  if (!authRowInfo) throw new Error('認証情報が見つかりません。');

  var authRow = authRowInfo.row;
  var authCols = authRowInfo.columns;
  var authMemberId = String(authRow[authCols['会員ID']] || '');
  if (authMemberId !== memberId) throw new Error('認証情報と会員IDが一致しません。');

  if (!toBoolean_(authRow[authCols['アカウント有効フラグ']])) throw new Error('アカウントが無効です。');
  if (toBoolean_(authRow[authCols['ロック状態']])) throw new Error('アカウントがロックされています。');

  var storedSalt = String(authRow[authCols['パスワードソルト']] || '');
  var storedHash = String(authRow[authCols['パスワードハッシュ']] || '');
  if (!storedSalt || !storedHash) throw new Error('パスワードが初期化されていません。');

  var withdrawVerify = verifyPassword_(password, storedSalt, storedHash);
  if (!withdrawVerify.match) throw new Error('パスワードが正しくありません。');
  var staffId = String(authRow[authCols['職員ID']] || '').trim();

  var outcome;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: 'withdrawSelf', boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) {
      return memberSelfPlanWithdrawal_(tx, ss, memberId, staffId);
    });
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  }
  var answer = {};
  Object.keys(outcome.result || {}).forEach(function(k) { answer[k] = outcome.result[k]; });
  answer.operationId = operationId;
  answer.alreadyApplied = !!outcome.alreadyApplied;
  return answer;
}

// 本人の退会申請の計画（鍵の中で読んで確かめ、会員の行の差分セルを積む。DB に直接書かない）
function memberSelfPlanWithdrawal_(tx, ss, memberId, staffId) {
  // ── 事業所会員の代表者チェック ──
  var memberSheet = ss.getSheetByName('T_会員');
  if (!memberSheet) throw new Error('T_会員 シートが見つかりません。');

  var memberFound = findRowByColumnValue_(memberSheet, '会員ID', memberId);
  if (!memberFound) throw new Error('対象会員が見つかりません。');

  var mCols = memberFound.columns;
  requireColumns_(mCols, ['会員状態コード', '退会日', '更新日時']);
  var mRow = memberFound.row.slice();
  var memberType = String(mRow[mCols['会員種別コード']] || '');
  var currentStatus = String(mRow[mCols['会員状態コード']] || 'ACTIVE');

  if (currentStatus === 'WITHDRAWN') throw new Error('この会員は既に退会済みです。');
  if (currentStatus === 'WITHDRAWAL_SCHEDULED') throw new Error('既に退会申請済みです。');

  // 事業所会員の場合、代表者のみ退会申請可能（BR-11）。
  // 2026-10-02: 以前は if を入れ子にしており、職員IDが空・職員シートが無い・職員行が
  // 見つからない のいずれでも**何も検証せず素通り**していた（docs/294 §2-4）。
  // 代表者であることを確かめられないなら、通さずに止める（fail-closed）。
  if (memberType === 'BUSINESS') {
    if (!staffId) throw new Error('事業所の退会申請は代表者のみ実行できます。');
    var staffSheet = ss.getSheetByName('T_事業所職員');
    if (!staffSheet) throw new Error('職員情報を確認できないため、退会申請を受け付けられません。');
    var staffFound = findRowByColumnValue_(staffSheet, '職員ID', staffId);
    if (!staffFound) throw new Error('職員情報を確認できないため、退会申請を受け付けられません。');
    var staffRole = String(staffFound.row[staffFound.columns['職員権限コード']] || '');
    if (staffRole !== 'REPRESENTATIVE') {
      throw new Error('事業所の退会申請は代表者のみ実行できます。');
    }
  }

  // ── 年度末日を計算（日本会計年度: 4月〜3月）──
  var now = new Date();
  var jstNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  var year = jstNow.getFullYear();
  var month = jstNow.getMonth() + 1; // 1-12
  var fiscalYearEndYear = month >= 4 ? year + 1 : year;
  var withdrawnDate = fiscalYearEndYear + '-03-31';

  // ── T_会員 の差分セル ──
  mRow[mCols['会員状態コード']] = 'WITHDRAWAL_SCHEDULED';
  mRow[mCols['退会日']] = withdrawnDate;
  mRow[mCols['更新日時']] = new Date().toISOString();
  txUpdateRow_(tx, 'T_会員', memberFound.rowNumber, memberFound.row, mRow);

  return {
    scheduled: true,
    memberId: memberId,
    withdrawnDate: withdrawnDate,
  };
}

// ── 退会申請取り消し（年度末前のセルフ取り消し）──────────────
// パスワード再認証 → WITHDRAWAL_SCHEDULED を ACTIVE に戻す → 退会日クリア
// 2026-12-20（docs/340 §11・データ・IF §15.8・TRD §3.3 W1〜W3・W5）: 操作ID 必須（退会申請 withdrawSelf_ と同じ形）。
// パスワードの再確認は鍵の前。鍵の中で操作記録を確かめてから会員の状態・代表者を確かめ、会員の行の差分セルと操作記録を
// 1 回の一括書き込みで書く（以前は行全体をその場で上書きしていた）。同じ操作ID の 2 回目は「退会申請中ではありません」で断らずに最初の結果を返す。
// キャッシュの消去は鍵を手放して書けた後、新しく書いたときだけ
function cancelWithdrawalSelf_(payload) {
  if (!payload || !payload.loginId || !payload.password || !payload.memberId) {
    throw new Error('取り消しに必要な情報が不足しています。');
  }

  var loginId = String(payload.loginId).trim();
  var password = String(payload.password);
  var memberId = String(payload.memberId).trim();
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);

  // ── パスワード再認証 ──
  var ss = getOrCreateDatabase_();
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) throw new Error('認証アカウントテーブルが見つかりません。');

  var authRowInfo = findRowByColumnValue_(authSheet, 'ログインID', loginId);
  if (!authRowInfo) throw new Error('認証情報が見つかりません。');

  var authRow = authRowInfo.row;
  var authCols = authRowInfo.columns;
  var authMemberId = String(authRow[authCols['会員ID']] || '');
  if (authMemberId !== memberId) throw new Error('認証情報と会員IDが一致しません。');

  if (!toBoolean_(authRow[authCols['アカウント有効フラグ']])) throw new Error('アカウントが無効です。');
  if (toBoolean_(authRow[authCols['ロック状態']])) throw new Error('アカウントがロックされています。');

  var storedSalt = String(authRow[authCols['パスワードソルト']] || '');
  var storedHash = String(authRow[authCols['パスワードハッシュ']] || '');
  if (!storedSalt || !storedHash) throw new Error('パスワードが初期化されていません。');

  var infoVerify = verifyPassword_(password, storedSalt, storedHash);
  if (!infoVerify.match) throw new Error('パスワードが正しくありません。');
  var cancelStaffId = String(authRow[authCols['職員ID']] || '').trim();

  var outcome;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: 'cancelWithdrawalSelf', boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) {
      return memberSelfPlanCancelWithdrawal_(tx, ss, memberId, cancelStaffId);
    });
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied) clearMemberWriteCaches_();
  return memberRecordedAnswer_(outcome);
}

// 本人の退会申請の取消の計画（鍵の中で読んで確かめ、会員の行の差分セルを書き込み計画に積む。DB に直接書かない）
function memberSelfPlanCancelWithdrawal_(tx, ss, memberId, cancelStaffId) {
  // ── 会員状態チェック ──
  var memberSheet = ss.getSheetByName('T_会員');
  if (!memberSheet) throw new Error('T_会員 シートが見つかりません。');

  var memberFound = findRowByColumnValue_(memberSheet, '会員ID', memberId);
  if (!memberFound) throw new Error('対象会員が見つかりません。');

  var mCols = memberFound.columns;
  var mRow = memberFound.row.slice();
  var currentStatus = String(mRow[mCols['会員状態コード']] || 'ACTIVE');

  if (currentStatus !== 'WITHDRAWAL_SCHEDULED') {
    throw new Error('退会申請中ではありません。');
  }

  // 2026-10-13: 事業所会員の退会の取り消しも代表者のみ（退会申請 withdrawSelf_ と同じ規則・BR-11）。
  // 以前は検査が無く、一般職員でも事業所の退会予約を取り消せた。確かめられなければ止める（fail-closed）。
  if (String(mRow[mCols['会員種別コード']] || '') === 'BUSINESS') {
    var cancelStaffSheet = ss.getSheetByName('T_事業所職員');
    var cancelStaffFound = (cancelStaffId && cancelStaffSheet) ? findRowByColumnValue_(cancelStaffSheet, '職員ID', cancelStaffId) : null;
    if (!cancelStaffFound || String(cancelStaffFound.row[cancelStaffFound.columns['職員権限コード']] || '') !== 'REPRESENTATIVE') {
      throw new Error('事業所の退会の取り消しは代表者のみ実行できます。');
    }
  }

  // ── T_会員 更新（ACTIVE に戻す・差分セルだけ）──
  requireColumns_(mCols, ['会員状態コード', '退会日', '更新日時']);
  mRow[mCols['会員状態コード']] = 'ACTIVE';
  mRow[mCols['退会日']] = '';
  mRow[mCols['更新日時']] = planTxNowIso_(tx);
  txUpdateRow_(tx, 'T_会員', memberFound.rowNumber, memberFound.row, mRow);

  return {
    canceled: true,
    memberId: memberId,
  };
}

// ── 会員セルフサービス更新（OWASP Mass Assignment 対策）──────────────
// 根拠: OWASP Top 10 A01 / ASVS V4.1.2 / CWE-915
// サーバーサイド allowlist でフィールドをフィルタし、管理者専用フィールドへの
// クライアント側からの書き換えを防止する。
// CM番号編集ポリシー（docs/113 案C確定）:
//   careManagerNumber はこのリストに含めない。会員セルフサービスでは読み取り専用。
//   変更は管理者コンソール（ADMIN_MEMBER_WRITABLE_FIELDS_）経由のみ。
var MEMBER_WRITABLE_FIELDS_ = [
  'lastName','firstName','lastKana','firstKana',
  'homePostCode','homePrefecture','homeCity','homeAddressLine','homeAddressLine2','mobilePhone',
  'officePostCode','officePrefecture','officeCity','officeAddressLine','officeAddressLine2','phone','fax',
  'email','mailingPreference','preferredMailDestination',
];
var ADMIN_BATCH_WRITABLE_FIELDS_ = [
  'id',
  'email', 'mailingPreference', 'preferredMailDestination',
  'status', 'joinedDate', 'withdrawnDate',
];
// v143: NIST RBAC — MASTER/ADMIN が会員詳細画面で編集可能なフィールド
// MEMBER_WRITABLE_FIELDS_ の上位互換 + 管理者専用フィールド
var ADMIN_MEMBER_WRITABLE_FIELDS_ = [
  // 会員セルフサービスでも編集可能なフィールド
  'lastName','firstName','lastKana','firstKana',
  'homePostCode','homePrefecture','homeCity','homeAddressLine','homeAddressLine2','mobilePhone',
  'officePostCode','officePrefecture','officeCity','officeAddressLine','officeAddressLine2','phone','fax',
  'email','mailingPreference','preferredMailDestination',
  // 管理者専用フィールド（ADMIN_ONLY_EDIT 層）
  'status','joinedDate','withdrawnDate','withdrawalProcessDate','statusNote','midYearWithdrawal',
  'careManagerNumber','officeName','officeNumber','staffLimit',
];
// v143: 管理者編集で監査ログ対象となるフィールド（ADMIN_ONLY_EDIT 層）
var ADMIN_AUDIT_FIELDS_ = [
  'status','joinedDate','withdrawnDate','withdrawalProcessDate','statusNote','midYearWithdrawal',
];
// v106: NIST RBAC — ロール別職員フィールド allowlist
var STAFF_WRITABLE_FIELDS_REPRESENTATIVE_ = ['id','name','kana','email','status','role'];
var STAFF_WRITABLE_FIELDS_ADMIN_ = ['id','name','kana','email','status','role']; // v167: ADMIN can change roles of others (not self, not REPRESENTATIVE)
var STAFF_WRITABLE_FIELDS_SELF_ = ['id','name','kana','email'];

function buildSelfServiceBusinessStaffSnapshot_(row) {
  row = row || {};
  var lastName = String(row['姓'] || '');
  var firstName = String(row['名'] || '');
  var lastKana = String(row['セイ'] || '');
  var firstKana = String(row['メイ'] || '');
  return {
    id: String(row['職員ID'] || ''),
    lastName: lastName,
    firstName: firstName,
    lastKana: lastKana,
    firstKana: firstKana,
    name: String(row['氏名'] || [lastName, firstName].join(' ').trim() || ''),
    kana: String(row['フリガナ'] || [lastKana, firstKana].join(' ').trim() || ''),
    email: String(row['メールアドレス'] || ''),
    role: String(row['職員権限コード'] || 'STAFF'),
    status: String(row['職員状態コード'] || 'ENROLLED'),
    joinedDate: normalizeDateInput_(row['入会日']),
    withdrawnDate: normalizeDateInput_(row['退会日'])
  };
}

function mergeSelfServiceBusinessStaffPayload_(base, incoming, allowedFields) {
  var result = {};
  var source = incoming || {};
  for (var key in base) {
    if (Object.prototype.hasOwnProperty.call(base, key)) {
      result[key] = base[key];
    }
  }
  for (var i = 0; i < allowedFields.length; i += 1) {
    var field = allowedFields[i];
    if (field === 'id') continue;
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      result[field] = source[field];
    }
  }
  return result;
}


// v143: 管理者会員詳細編集用サニタイズ — ADMIN_MEMBER_WRITABLE_FIELDS_ でフィルタ

// v143: 監査ログ追記 — ADMIN_AUDIT_FIELDS_ の変更を T_監査ログ に記録
// v259: ログSSが設定されている場合はそちらに書き込む
function appendAdminAuditLog_(ss, adminEmail, memberId, changes) {
  if (!changes || changes.length === 0) return;
  appendAuditLogEntries_(changes.map(function(c) {
    return { operatorEmail: adminEmail, operation: 'ADMIN_EDIT', tableName: 'T_会員',
      recordId: memberId, fieldName: c.field, oldValue: c.oldValue, newValue: c.newValue };
  }));
}


// ── v125: フラット人物リスト取得（個人会員+事業所職員を混合） ──

// ── v125: フラット人物の一括更新 ──
// v376.69: 一括編集で更新できる項目。
// 以前は 6 項目だけで、住所や電話をまとめて直す手段が無く「スプレッドシートを直接開く」しかなかった。
// GCP 移行後はシートを開けなくなるため（docs/261 T-07）、連絡先・住所まで拡張する。
//
// **意図的に含めないもの**（一括で書き換えると事故が大きい・別画面で扱う）:
//   氏名 / カナ / 介護支援専門員番号（本人特定と会員ログイン ID に直結）
//   会員種別 / 事業所の所属（移行機能で扱う）／職員数上限（事業所設定）
var ADMIN_BATCH_PERSON_WRITABLE_INDIVIDUAL_ = [
  'email', 'mailingPreference', 'preferredMailDestination',
  'status', 'joinedDate', 'withdrawnDate',
  // v376.69: 連絡先
  'phone', 'fax', 'mobilePhone',
  // v376.69: 勤務先
  'officeName', 'officePostCode', 'officePrefecture', 'officeCity', 'officeAddressLine', 'officeAddressLine2',
  // v376.69: 自宅
  'homePostCode', 'homePrefecture', 'homeCity', 'homeAddressLine', 'homeAddressLine2',
];
// 職員（T_事業所職員）は列が氏名・カナ・メール・権限・状態・入会/退会日・専門員番号のみで、
// **電話や住所の列を持たない**（連絡先は所属事業所＝T_会員 側が正本）。
// そのため一括編集の対象も従来どおり 4 項目に留める。列を増やす場合はスキーマ変更が先。
var ADMIN_BATCH_PERSON_WRITABLE_STAFF_ = [
  'email', 'status', 'joinedDate', 'withdrawnDate',
];

// 2026-12-20（docs/340 §11・データ・IF §15.8・TRD §3.3 W1〜W3・W5・E2）: 操作ID 必須。全員分の会員の行・職員の行・認証アカウントの停止を
// 1 つの書き込み計画に積み、操作記録と 1 回の一括書き込みで書く。以前は 1 人ずつその場で書き、途中で止まるとそれより前の人が保存済みで残った。
// 1 人でも確認に落ちたら 1 セルも書かない。同じ人が 2 回あれば断る。監査ログ（会員の状態・日付の変更）とキャッシュの消去は書けた後・鍵の外。
// 応答は { updatedCount }（以前の 1 人ずつの結果の配列は画面が読んでいなかった）

// 一括編集の 1 人分の計画（鍵の中で読んで確かめ、書き込み計画に積む。DB に直接書かない）

// 2026-12-20（docs/340 §9.5・段 4 の 6 回目・TRD §3.3 W1〜W3・W5・データ・IF §15.6）: 操作ID 必須。
// 鍵の中で操作記録を確かめ、本人の照合・許可リスト・職員の扱い（今までどおり）を通して、会員の行と職員の行（事業所会員）を
// 書き込み計画に積み、操作記録と 1 回の一括書き込みで書く。以前は会員の行と職員の行を 1 行ずつその場で書き、途中で止まると一部だけ残った。
// 同じ操作ID の 2 回目は書かずに最初の結果を返す。キャッシュの消去は鍵を手放して書けた後、新しく書いたときだけ（Chat は入口が alreadyApplied を見て出す）
function updateMemberSelf_(payload) {
  if (!payload || !payload.loginId) throw new Error('認証情報が不足しています。');
  if (!payload.id) throw new Error('会員IDが未指定です。');
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);
  var ss = getOrCreateDatabase_();
  var outcome;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: 'updateMemberSelf', boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) {
      return memberSelfPlanUpdate_(tx, ss, payload);
    });
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  }
  var answer = {};
  Object.keys(outcome.result || {}).forEach(function(k) { answer[k] = outcome.result[k]; });
  answer.operationId = operationId;
  answer.alreadyApplied = !!outcome.alreadyApplied;
  return answer;
}

// 本人の情報変更の計画（鍵の中で読んで確かめ、会員の行と職員の行を書き込み計画に積む。DB に直接書かない）
function memberSelfPlanUpdate_(tx, ss, payload) {
  // 1. loginId → 会員ID の照合（なりすまし防止）+ 職員ロール判定
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) throw new Error('認証テーブルが見つかりません。');
  var authRow = findRowByColumnValue_(authSheet, 'ログインID', String(payload.loginId).trim());
  if (!authRow) throw new Error('認証情報が不正です。');
  var authMemberId = String(authRow.row[authRow.columns['会員ID']] || '');
  if (authMemberId !== String(payload.id)) {
    throw new Error('他の会員のデータは更新できません。');
  }

  // v106: 呼び出し元の職員ロールを判定（NIST RBAC）
  var callerStaffId = String(authRow.row[authRow.columns['職員ID']] || '').trim();
  var callerStaffRole = '';
  if (callerStaffId) {
    var staffSheet = ss.getSheetByName('T_事業所職員');
    if (staffSheet) {
      var staffFound = findRowByColumnValue_(staffSheet, '職員ID', callerStaffId);
      if (staffFound) {
        callerStaffRole = String(staffFound.row[staffFound.columns['職員権限コード']] || 'STAFF');
      }
    }
  }

  // 2. payload をサーバーサイド allowlist でフィルタ
  var sanitized = { id: payload.id, type: payload.type };

  // v106: STAFF ロールは会員基本情報・事業所情報を変更不可
  if (callerStaffRole !== 'STAFF') {
    for (var i = 0; i < MEMBER_WRITABLE_FIELDS_.length; i++) {
      var key = MEMBER_WRITABLE_FIELDS_[i];
      if (Object.prototype.hasOwnProperty.call(payload, key)) {
        sanitized[key] = payload[key];
      }
    }
  }

  // 3. 職員データをロール別に制御しつつ、送信されなかった既存行は保持する
  if (Object.prototype.hasOwnProperty.call(payload, 'staff') && Array.isArray(payload.staff)) {
    var currentStaffRows = getBusinessStaffRowsByMember_(ss, String(payload.id || ''));
    var currentStaffById = {};
    for (var csr = 0; csr < currentStaffRows.length; csr += 1) {
      var currentStaffRow = currentStaffRows[csr] || {};
      var currentStaffRowId = String(currentStaffRow['職員ID'] || '').trim();
      if (!currentStaffRowId) continue;
      currentStaffById[currentStaffRowId] = buildSelfServiceBusinessStaffSnapshot_(currentStaffRow);
    }

    var submittedStaff = payload.staff.map(function(s) {
      return {
        id: String(s.id || ''),
        lastName: String(s.lastName || ''),
        firstName: String(s.firstName || ''),
        lastKana: String(s.lastKana || ''),
        firstKana: String(s.firstKana || ''),
        name: String(s.name || ''),
        kana: String(s.kana || ''),
        email: String(s.email || ''),
        role: String(s.role || ''),
        status: String(s.status || ''),
      };
    });

    var normalizedStaff = [];

    if (callerStaffRole === 'STAFF') {
      if (!currentStaffById[callerStaffId]) {
        throw new Error('自身の職員データが見つかりません。');
      }
      var ownSubmittedStaff = null;
      for (var ssi = 0; ssi < submittedStaff.length; ssi += 1) {
        if (submittedStaff[ssi].id === callerStaffId) {
          ownSubmittedStaff = submittedStaff[ssi];
          break;
        }
      }
      if (!ownSubmittedStaff) {
        throw new Error('他の職員のデータは更新できません。');
      }
      for (var currentStaffId in currentStaffById) {
        if (!Object.prototype.hasOwnProperty.call(currentStaffById, currentStaffId)) continue;
        var currentSnapshot = currentStaffById[currentStaffId];
        if (currentStaffId === callerStaffId) {
          normalizedStaff.push(mergeSelfServiceBusinessStaffPayload_(currentSnapshot, ownSubmittedStaff, STAFF_WRITABLE_FIELDS_SELF_));
        } else {
          normalizedStaff.push(currentSnapshot);
        }
      }
    } else if (callerStaffRole === 'ADMIN' || callerStaffRole === 'REPRESENTATIVE') {
      var otherOfficeStaffIds = null; // 他の事業所の職員ID（必要になったときだけ読む）
      for (var submittedIndex = 0; submittedIndex < submittedStaff.length; submittedIndex += 1) {
        var submitted = submittedStaff[submittedIndex];
        if (!submitted.id) continue;
        var currentSnapshotById = currentStaffById[submitted.id] || null;
        var currentRole = currentSnapshotById ? normalizeBusinessStaffRole_(currentSnapshotById.role) : '';

        if (callerStaffRole === 'ADMIN' && currentRole === 'REPRESENTATIVE') {
          normalizedStaff.push(currentSnapshotById);
          continue;
        }

        if (callerStaffRole === 'REPRESENTATIVE' && submitted.id === callerStaffId) {
          normalizedStaff.push(mergeSelfServiceBusinessStaffPayload_(
            currentSnapshotById || submitted,
            submitted,
            STAFF_WRITABLE_FIELDS_SELF_
          ));
          continue;
        }

        if (callerStaffRole === 'ADMIN' && submitted.id === callerStaffId) {
          normalizedStaff.push(mergeSelfServiceBusinessStaffPayload_(
            currentSnapshotById || submitted,
            submitted,
            ['id','name','kana','email','status']
          ));
          continue;
        }

        // 2026-10-13: 自分の事業所に無い職員IDは「新しい職員」に限る。以前は保存処理（upsertStaffRow_）が
        // シート全体から職員IDで行を探すため、他の事業所の職員を自分の事業所へ移し、メールを差し替えられた。
        if (!currentSnapshotById) {
          if (!otherOfficeStaffIds) {
            otherOfficeStaffIds = {};
            getRowsAsObjects_(ss, 'T_事業所職員').forEach(function(r) {
              if (String(r['会員ID'] || '') !== String(payload.id || '')) otherOfficeStaffIds[String(r['職員ID'] || '')] = true;
            });
          }
          if (otherOfficeStaffIds[submitted.id]) throw new Error('他の事業所の職員は変更できません。');
        }
        // 2026-10-13: 画面の権限の選択肢は「管理者／一般」だけ。代表者への変更は事務局が行う。
        // 以前はそのまま保存しており、事業所の管理者が同僚を代表者にできた。
        if (normalizeBusinessStaffRole_(submitted.role) === 'REPRESENTATIVE' && currentRole !== 'REPRESENTATIVE') {
          throw new Error('代表者の変更は事務局へご連絡ください。');
        }
        normalizedStaff.push(submitted);
      }

      for (var existingStaffId in currentStaffById) {
        if (!Object.prototype.hasOwnProperty.call(currentStaffById, existingStaffId)) continue;
        var alreadyIncluded = false;
        for (var ni = 0; ni < normalizedStaff.length; ni += 1) {
          if (normalizedStaff[ni].id === existingStaffId) {
            alreadyIncluded = true;
            break;
          }
        }
        if (!alreadyIncluded) {
          normalizedStaff.push(currentStaffById[existingStaffId]);
        }
      }
    }

    if (normalizedStaff.length > 0) {
      sanitized.staff = normalizedStaff;
    }
  }

  // 4. 会員セルフサービス専用経路: admin 認証 wrapper を通さず保存 core へ渡す（書き込み計画に積むだけ）
  saveMemberCore_(sanitized, {
    skipAdminCheck: true,
    ss: ss,
    adminSession: callerStaffId ? {
      staffId: callerStaffId,
      roleCode: callerStaffRole
    } : null,
    planTx: tx,
  });
  return { updated: true, memberId: String(payload.id) };
}

// 管理画面の会員の保存（2026-12-20・docs/340 §11・データ・IF §15.8・TRD §3.3 W1〜W3・W5・E2）: 操作ID 必須。
// 管理者用の許可リストで絞ってから、会員の行・職員の行（事業所会員）・ログインID の付け替えを計画に積み、操作記録と 1 回の一括書き込みで書く。
// 以前は会員の行・職員の行を 1 行ずつその場で書き、途中で止まると一部だけ残った。
// 書けた後・鍵の外・新しく書いたときだけ: キャッシュの消去 → 監査ログ（書けなければ auditLogFailed と Chat の要確認）→ Chat の確定通知


// 2026-11-29（docs/307 S32 前半・RD BR-16）: 事業所の職員数上限（個別上限）を保存する値に決める。
// 空欄・null は「全体の既定を使う」として '' を返す。値を送ったのに 1 以上の整数でなければ止める
// （以前は 0・負数・文字・小数を黙って空欄にして保存していた）。
// 値を送らない保存では、保存済みの値を今までどおり整える（過去の不正値で他の項目を直せなくしない）。
function resolveMemberStaffLimitForSave_(payload, storedValue) {
  var sent = !!payload && Object.prototype.hasOwnProperty.call(payload, 'staffLimit');
  if (!sent) {
    var storedNumber = Number(storedValue);
    return storedValue !== '' && storedValue !== null && isFinite(storedNumber) && storedNumber >= 1
      ? Math.floor(storedNumber) : '';
  }
  var raw = payload.staffLimit;
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string' && raw.trim() === '') return '';
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new Error('職員数上限は 1 以上の整数で入力してください（空欄なら全体の既定を使います）。');
  }
  var n = Number(typeof raw === 'string' ? raw.trim() : raw);
  if (!isFinite(n) || n < 1 || Math.floor(n) !== n) {
    throw new Error('職員数上限は 1 以上の整数で入力してください（空欄なら全体の既定を使います）。');
  }
  return n;
}

function saveMemberCore_(payload, options) {
  if (!payload || !payload.id) throw new Error('会員IDが未指定です。');
  var skipAdminCheck = false;
  var adminSession = null;
  var ss = null;
  var skipCacheClear = false;
  var enableAdminRoleValidation = false;
  var enableAdminAudit = false;
  var auditActor = '';
  // 2026-12-20（docs/340 §9.5・段 4 の 2 回目・TRD §3.3 W1・W2）: planTx（createSheetWriteTx_ の書き込み計画）を渡すと、
  // 確かめて同じ値を作るところまでは今までどおりで、会員の行をその場で書かずに差分セルを計画に積む。
  // 監査ログとキャッシュの消去もしない（呼ぶ側が一括書き込みの後で、返した auditChanges を使って行う）。
  // 2026-12-20（段 4 の 6 回目）: 職員の同期（payload.staff・会員本人の情報変更）も同じ計画に積む（以前は受け付けなかった）。
  var planTx = null;
  if (typeof options === 'boolean') {
    skipAdminCheck = options;
  } else if (options && typeof options === 'object') {
    skipAdminCheck = options.skipAdminCheck === true;
    adminSession = options.adminSession || null;
    ss = options.ss || null;
    skipCacheClear = options.skipCacheClear === true;
    enableAdminRoleValidation = options.enableAdminRoleValidation === true;
    enableAdminAudit = options.enableAdminAudit === true;
    auditActor = String(options.auditActor || '');
    planTx = options.planTx || null;
  }
  if (!ss) {
    ss = getOrCreateDatabase_();
  }
  var sheet = ss.getSheetByName('T_会員');
  if (!sheet) throw new Error('T_会員 シートが見つかりません。');

  var found = findRowByColumnValue_(sheet, '会員ID', String(payload.id));
  if (!found) throw new Error('対象会員が見つかりません。');

  var cols = found.columns;
  var row = found.row.slice();
  requireColumns_(cols, [
    '会員状態コード', '入会日', '退会日', '削除フラグ',
    '姓', '名', 'セイ', 'メイ',
    '勤務先名', '勤務先郵便番号', '勤務先都道府県', '勤務先市区町村', '勤務先住所',
    '勤務先電話番号', '勤務先FAX番号',
    '自宅郵便番号', '自宅都道府県', '自宅市区町村', '自宅住所',
    '携帯電話番号', '介護支援専門員番号'
  ]);

  var memberTypeCode = String(row[cols['会員種別コード']] || payload.type || 'INDIVIDUAL');
  var hasOwn = Object.prototype.hasOwnProperty;
  // v147: 退会済み事業所会員は代表者バリデーションをスキップ（代表者なしでも情報更新可能）
  var currentMemberStatus = String(row[cols['会員状態コード']] || 'ACTIVE');
  if (enableAdminRoleValidation && memberTypeCode === 'BUSINESS' && currentMemberStatus !== 'WITHDRAWN' && Object.prototype.hasOwnProperty.call(payload, 'staff')) {
    validateBusinessStaffRoleTransition_(ss, String(payload.id), payload.staff, adminSession);
  }
  function fromPayloadOrCurrent(key, currentValue) {
    return hasOwn.call(payload, key) ? payload[key] : currentValue;
  }
  function getCol(name) {
    var idx = cols[name];
    return idx != null ? row[idx] : '';
  }
  var loginIdFallback = String(fromPayloadOrCurrent('loginId', getAnyPasswordLoginIdByMemberId_(ss, String(payload.id))) || '');
  var storedCareManagerNumber = String(getCol('介護支援専門員番号') || '');
  // 賛助会員のログインIDは CM 番号ではない（自動採番の 9 桁等）。
  // これを CM 番号の代替値にすると、連絡先だけの変更承認でも 8 桁検証に失敗する。
  // 賛助会員は DB に既に任意値があれば保全し、空欄なら空欄のままにする。
  // 2026-10-04: 空の CM 番号をログインIDで埋めるのをやめた（docs/299）。
  // ログインIDは CM 番号が無い会員に自動採番される 9 桁（BR-01）で、**CM 番号ではない**。
  // 埋めると「登録されていない CM 番号」を捏造することになり、本番で 19 名が
  // 管理画面の編集 1 回で汚染される状態だった。空は空のまま持ち回る。
  var careManagerFallback = storedCareManagerNumber;
  var mergedPayload = {
    id: String(payload.id),
    type: memberTypeCode,
    lastName: fromPayloadOrCurrent('lastName', String(getCol('姓') || '')),
    firstName: fromPayloadOrCurrent('firstName', String(getCol('名') || '')),
    lastKana: fromPayloadOrCurrent('lastKana', String(getCol('セイ') || '')),
    firstKana: fromPayloadOrCurrent('firstKana', String(getCol('メイ') || '')),
    careManagerNumber: fromPayloadOrCurrent('careManagerNumber', careManagerFallback),
    email: fromPayloadOrCurrent('email', String(getCol('代表メールアドレス') || '')),
    mobilePhone: fromPayloadOrCurrent('mobilePhone', String(getCol('携帯電話番号') || '')),
    officeName: fromPayloadOrCurrent('officeName', String(getCol('勤務先名') || '')),
    officeNumber: fromPayloadOrCurrent('officeNumber', String(getCol('事業所番号') || '')),
    officePostCode: fromPayloadOrCurrent('officePostCode', String(getCol('勤務先郵便番号') || '')),
    officePrefecture: fromPayloadOrCurrent('officePrefecture', String(getCol('勤務先都道府県') || '')),
    officeCity: fromPayloadOrCurrent('officeCity', String(getCol('勤務先市区町村') || '')),
    officeAddressLine: fromPayloadOrCurrent('officeAddressLine', String(getCol('勤務先住所') || '')),
    officeAddressLine2: fromPayloadOrCurrent('officeAddressLine2', String(getCol('勤務先住所2') || '')),
    phone: fromPayloadOrCurrent('phone', String(getCol('勤務先電話番号') || '')),
    fax: fromPayloadOrCurrent('fax', String(getCol('勤務先FAX番号') || '')),
    homePostCode: fromPayloadOrCurrent('homePostCode', String(getCol('自宅郵便番号') || '')),
    homePrefecture: fromPayloadOrCurrent('homePrefecture', String(getCol('自宅都道府県') || '')),
    homeCity: fromPayloadOrCurrent('homeCity', String(getCol('自宅市区町村') || '')),
    homeAddressLine: fromPayloadOrCurrent('homeAddressLine', String(getCol('自宅住所') || '')),
    homeAddressLine2: fromPayloadOrCurrent('homeAddressLine2', String(getCol('自宅住所2') || '')),
    mailingPreference: fromPayloadOrCurrent('mailingPreference', String(getCol('発送方法コード') || 'EMAIL')),
    preferredMailDestination: fromPayloadOrCurrent('preferredMailDestination', String(getCol('郵送先区分コード') || 'OFFICE')),
    staffLimit: fromPayloadOrCurrent('staffLimit', getCol('職員数上限')),
    status: fromPayloadOrCurrent('status', String(getCol('会員状態コード') || 'ACTIVE')),
    joinedDate: fromPayloadOrCurrent('joinedDate', String(getCol('入会日') || '')),
    withdrawnDate: fromPayloadOrCurrent('withdrawnDate', String(getCol('退会日') || '')),
    withdrawalProcessDate: fromPayloadOrCurrent('withdrawalProcessDate', String(getCol('退会処理日') || '')),
    statusNote: fromPayloadOrCurrent('statusNote', String(getCol('ステータスメモ') || '')),
    midYearWithdrawal: fromPayloadOrCurrent('midYearWithdrawal', false),
  };
  // 2026-10-02: 勤務先が「勤務なし」なら、前職の連絡先と住所を会員行に残さない。
  //
  // 変更申請の承認は空文字を適用しない（空欄＝据え置きが仕様）。そのため退職の届け出で
  // phone:'' を送っても消えず、「勤務先名＝勤務なし ＋ 前職の電話・FAX・住所」という
  // 嘘の行ができていた。承認側に空文字の例外を作ると「空欄＝据え置き」が崩れるので、
  // 保存の正本であるここで不変条件として落とす（管理画面からの編集にも効く）。
  //
  // 空の勤務先名は対象にしない。isNoOfficeAffiliation_ は空も「勤務なし」と見なすが、
  // 空は単に未入力の古い行でもありうる。無関係な編集の巻き添えで住所を消さない。
  if (memberTypeCode !== 'BUSINESS'
      && String(mergedPayload.officeName || '').trim() === NO_OFFICE_AFFILIATION_LABEL_) {
    mergedPayload.phone = '';
    mergedPayload.fax = '';
    mergedPayload.officePostCode = '';
    mergedPayload.officePrefecture = '';
    mergedPayload.officeCity = '';
    mergedPayload.officeAddressLine = '';
    mergedPayload.officeAddressLine2 = '';
  }

  // v372.4: admin 権限（MASTER/ADMIN）の場合のみ CM 番号緩和を許可
  var allowRelaxedCm = isAllowedRelaxedCmNumber_(adminSession);
  // 2026-10-02: 書式検証は「値を変えるときだけ」効かせる。今 DB にある値をそのまま
  // 持ち回る保存（別項目だけの変更）は、過去データが書式に合わなくても通す。
  validateMemberPayload_(mergedPayload, memberTypeCode, currentMemberStatus, {
    allowRelaxedCmNumber: allowRelaxedCm,
    // DB 側が既に空なら、空のまま保存することを許す（捏造しないための対）
    allowBlankCareManagerNumber: !storedCareManagerNumber,
    stored: {
      mobilePhone: getCol('携帯電話番号'),
      phone: getCol('勤務先電話番号'),
      fax: getCol('勤務先FAX番号'),
      homePostCode: getCol('自宅郵便番号'),
      officePostCode: getCol('勤務先郵便番号'),
      email: getCol('代表メールアドレス'),
      officeNumber: getCol('事業所番号'),
      careManagerNumber: storedCareManagerNumber,
    },
  });
  // v372.4: DB 保存前に CM 番号を大文字化（既存純数字データは影響なし）
  if (mergedPayload.careManagerNumber) {
    mergedPayload.careManagerNumber = normalizeCmNumberForStorage_(mergedPayload.careManagerNumber);
  }
  var sharedMobile = memberTypeCode === 'BUSINESS' && !String(mergedPayload.mobilePhone || '').trim()
    ? String(mergedPayload.phone || '')
    : String(mergedPayload.mobilePhone || '');

  // v143: 監査ログ用 — 変更前の値を記録
  var prevStatus = String(getCol('会員状態コード') || 'ACTIVE');
  var prevJoinedDate = String(normalizeDateInput_(getCol('入会日')) || '');
  var prevWithdrawnDate = String(normalizeDateInput_(getCol('退会日')) || '');
  var prevWithdrawalProcessDate = String(normalizeDateInput_(getCol('退会処理日')) || '');
  var prevStatusNote = String(getCol('ステータスメモ') || '');

  function setCol(name, value) {
    var idx = cols[name];
    if (idx != null) row[idx] = value !== undefined ? value : '';
  }

  setCol('姓', mergedPayload.lastName || '');
  setCol('名', mergedPayload.firstName || '');
  // v376: kana 列は normalizeKana_ で全角カタカナに正規化（不正文字は throw）
  setCol('セイ', normalizeAndValidateKana_(mergedPayload.lastKana || '', '会員のセイ'));
  setCol('メイ', normalizeAndValidateKana_(mergedPayload.firstKana || '', '会員のメイ'));
  // v143: MASTER/ADMIN は全有効ステータスへ遷移可能（復旧・強制退会を含む）
  var rawStatus = String(mergedPayload.status || 'ACTIVE');
  // 値は M_会員状態。TRANSFERRED（移行済み）は同一人物の移行処理だけが付ける状態なので、ここからは付けさせない
  if (!isKnownMasterCode_(ss, 'M_会員状態', rawStatus) || rawStatus === 'TRANSFERRED') {
    throw new Error('無効な会員状態コードです: ' + rawStatus);
  }
  var nextStatus = rawStatus;
  setCol('会員状態コード', nextStatus);
  setCol('入会日', normalizeDateInput_(mergedPayload.joinedDate));
  setCol('退会日', normalizeDateInput_(mergedPayload.withdrawnDate));
  // v143: 退会処理日の保存
  if (cols['退会処理日'] != null) {
    setCol('退会処理日', normalizeDateInput_(mergedPayload.withdrawalProcessDate));
  }
  if (cols['ステータスメモ'] != null) {
    setCol('ステータスメモ', String(mergedPayload.statusNote || '').slice(0, 2000));
  }
  var immediateDelete = nextStatus === 'WITHDRAWN' &&
    (mergedPayload.midYearWithdrawal === true || String(mergedPayload.midYearWithdrawal || '').toLowerCase() === 'true');
  setCol('削除フラグ', immediateDelete);
  setCol('介護支援専門員番号', mergedPayload.careManagerNumber || '');
  setCol('代表メールアドレス', mergedPayload.email || '');
  setCol('携帯電話番号', sharedMobile);
  setCol('勤務先名', mergedPayload.officeName || '');
  // 2026-10-04: 事業所番号を書いていなかった。mergedPayload には載っていて
  // 管理者 allowlist にも入っているのに setCol が無く、updateMember が
  // success を返しながら列は変わらないという無言の空振りになっていた（docs/299）。
  setCol('事業所番号', mergedPayload.officeNumber || '');
  setCol('勤務先郵便番号', mergedPayload.officePostCode || '');
  setCol('勤務先都道府県', mergedPayload.officePrefecture || '');
  setCol('勤務先市区町村', mergedPayload.officeCity || '');
  setCol('勤務先住所', mergedPayload.officeAddressLine || '');
  setCol('勤務先住所2', mergedPayload.officeAddressLine2 || '');
  setCol('勤務先電話番号', mergedPayload.phone || '');
  setCol('勤務先FAX番号', mergedPayload.fax || '');
  setCol('自宅郵便番号', mergedPayload.homePostCode || '');
  setCol('自宅都道府県', mergedPayload.homePrefecture || '');
  setCol('自宅市区町村', mergedPayload.homeCity || '');
  setCol('自宅住所', mergedPayload.homeAddressLine || '');
  setCol('自宅住所2', mergedPayload.homeAddressLine2 || '');
  if (memberTypeCode !== 'BUSINESS') {
    assertMemberMailingCodes_(ss, mergedPayload.mailingPreference, mergedPayload.preferredMailDestination);
  }
  setCol('発送方法コード', mergedPayload.mailingPreference || 'EMAIL');
  setCol('郵送先区分コード', mergedPayload.preferredMailDestination || 'OFFICE');
  if (cols['職員数上限'] != null) {
    setCol('職員数上限', resolveMemberStaffLimitForSave_(payload, getCol('職員数上限')));
  }
  // v131: 事業所会員は姓/名/セイ/メイ/介護支援専門員番号/発送方法/郵送先区分をブランク強制
  if (memberTypeCode === 'BUSINESS') {
    setCol('姓', '');
    setCol('名', '');
    setCol('セイ', '');
    setCol('メイ', '');
    setCol('介護支援専門員番号', '');
    setCol('発送方法コード', '');
    setCol('郵送先区分コード', '');
  }
  setCol('更新日時', new Date().toISOString());
  if (planTx) txUpdateRow_(planTx, 'T_会員', found.rowNumber, found.row, row);
  else sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  if (hasOwn.call(payload, 'staff')) {
    syncBusinessStaffRows_(ss, String(payload.id), memberTypeCode, payload.staff || [], planTx);
  }

  // v143: 管理者操作の監査ログ出力
  // 2026-10-13: 以前は受け直したセッションの email 項目を見ていたが、管理者セッションに email は無い（loginId が正）。
  // 条件が常に偽で、会員状態・入会日・退会日の変更が監査ログに一度も残っていなかった（docs/304 H2）。
  var effectiveAdminSession = adminSession || (payload.__adminSession || null);
  var auditOperator = auditActor || String((effectiveAdminSession && effectiveAdminSession.loginId) || '');
  var auditChanges = [];
  if (enableAdminAudit && auditOperator) {
    var newJoinedDate = String(normalizeDateInput_(mergedPayload.joinedDate) || '');
    var newWithdrawnDate = String(normalizeDateInput_(mergedPayload.withdrawnDate) || '');
    var newWithdrawalProcessDate = String(normalizeDateInput_(mergedPayload.withdrawalProcessDate) || '');
    var newStatusNote = String(mergedPayload.statusNote || '').slice(0, 2000);
    if (nextStatus !== prevStatus) {
      auditChanges.push({ field: '会員状態コード', oldValue: prevStatus, newValue: nextStatus });
    }
    if (newJoinedDate !== prevJoinedDate) {
      auditChanges.push({ field: '入会日', oldValue: prevJoinedDate, newValue: newJoinedDate });
    }
    if (newWithdrawnDate !== prevWithdrawnDate) {
      auditChanges.push({ field: '退会日', oldValue: prevWithdrawnDate, newValue: newWithdrawnDate });
    }
    if (newWithdrawalProcessDate !== prevWithdrawalProcessDate) {
      auditChanges.push({ field: '退会処理日', oldValue: prevWithdrawalProcessDate, newValue: newWithdrawalProcessDate });
    }
    if (newStatusNote !== prevStatusNote) {
      auditChanges.push({ field: 'ステータスメモ', oldValue: prevStatusNote, newValue: newStatusNote });
    }
    if (!planTx) appendAdminAuditLog_(ss, auditOperator, payload.id, auditChanges);
  }
  if (planTx) {
    return { planned: true, memberId: String(payload.id), auditOperator: auditOperator, auditChanges: auditChanges };
  }

  if (!skipCacheClear) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  }
  return { updated: true, memberId: String(payload.id) };
}

function validateMemberPayload_(payload, memberTypeCode, currentMemberStatus, opts) {
  // v372.4: opts.allowRelaxedCmNumber === true で 1〜10 桁半角英数字を許可
  opts = opts || {};
  var allowRelaxedCm = opts.allowRelaxedCmNumber === true;
  function trim(v) { return String(v || '').trim(); }
  function isHalfWidthKana(v) { return /^[ｦ-ﾟ\s]+$/u.test(trim(v)); }
  function isEightDigits(v) { return /^\d{8}$/.test(trim(v)); }

  // 2026-10-02: 書式検証をサーバ側へ。BR-18「画面側の検証は入力の手助けであり、
  // 最終判定はサーバーで行う」。これまで書式を見ていたのは画面だけで、公開ポータルの
  // 変更申請は allowlist と trim を通るだけだったため、API を直接叩けば
  // 「でんわばんごう」が携帯電話番号として保存できた（docs/294 §2-1）。
  //
  // 正本は src/shared/validators.ts。GAS へ regex を build 注入すると pruner の罠を踏むため
  // （feedback_build_pruner_regex_action_traps）、ここにローカルで持ち、
  // npm run test:validation-matrix が両者の一致を検査する。
  var FORMAT_PHONE = /^[0-9+\-() ー−]{6,}$/;
  var FORMAT_POSTAL = /^\d{3}-?\d{4}$/;
  var FORMAT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var FORMAT_OFFICE_NO = /^[A-Za-z0-9]{10}$/;

  // 既存データを人質にしない。保存される値が今 DB にある値と同じなら書式を見ない。
  // 本番には `573 -1191`（空白混入）や事業所番号 `0` が実在し、無条件に弾くと
  // その会員は無関係な項目すら直せなくなる。**変更しようとしたときだけ**書式を見る。
  var storedValues = opts.stored || {};
  function checkFormat(key, pattern, label) {
    var value = trim(payload[key]);
    if (!value) return;
    if (trim(storedValues[key]) === value) return;
    if (!pattern.test(value)) throw new Error(label);
  }
  function toDate(v) {
    var text = trim(v);
    if (!text) return null;
    var parsed = new Date(text);
    return isNaN(parsed.getTime()) ? null : parsed;
  }
  var isBusiness = memberTypeCode === 'BUSINESS';
  var isSupport = memberTypeCode === 'SUPPORT';
  // v147: 退会済み会員は必須フィールドチェックをスキップ（全会員種別共通）
  var isWithdrawn = String(payload.status || currentMemberStatus || 'ACTIVE') === 'WITHDRAWN';

  // 事業所会員は姓/名/セイ/メイ/介護支援専門員番号をブランク運用（v131）
  if (!isBusiness && !isWithdrawn) {
    if (!trim(payload.lastName)) throw new Error('姓は必須です。');
    if (!trim(payload.firstName)) throw new Error('名は必須です。');
    if (!trim(payload.lastKana)) throw new Error('セイは必須です。');
    if (!trim(payload.firstKana)) throw new Error('メイは必須です。');
    // v376: 半角カナ制限を廃止。ひらがな/全角カナ/半角カナを許容し、保存時に normalizeAndValidateKana_ が全角カタカナに正規化する
    // 2026-10-04: 既に空の行は空のまま保存できる（AGENTS L3.3 既存データを人質にしない）。
    // 新規作成では従来どおり必須。saveMemberCore_ が「DB 側も空だった」ときだけ許可を渡す。
    if (!isSupport && !trim(payload.careManagerNumber) && opts.allowBlankCareManagerNumber !== true) {
      throw new Error('賛助会員以外は介護支援専門員番号が必須です。');
    }
    // 賛助会員の CM 番号は任意。過去データに残る任意値（自動採番ログインID等）も
    // 連絡先変更を妨げないため、必須・書式検証の対象外とする。
    if (!isSupport && trim(payload.careManagerNumber)) {
      // v372.4: admin 例外（MASTER/ADMIN 権限）なら 1〜10 桁半角英数字を許可
      if (allowRelaxedCm) {
        if (!isEightDigits(payload.careManagerNumber) && !isValidCmNumberRelaxed_(payload.careManagerNumber)) {
          throw new Error('介護支援専門員番号は 8 桁の半角数字、または例外として 1〜10 桁の半角英数字で入力してください（看護師等: HN+事業所番号下8桁 / 社会福祉士: HS+事業所番号下8桁）。');
        }
      } else {
        if (!isEightDigits(payload.careManagerNumber)) {
          throw new Error('介護支援専門員番号は8桁の半角数字で入力してください。');
        }
      }
    }
  }

  if (!isWithdrawn) {
    if (!trim(payload.mobilePhone) && !trim(payload.phone)) {
      if (isBusiness) {
        throw new Error('電話番号（または事業所電話番号）が必須です。');
      }
      throw new Error('勤務先電話番号または携帯電話番号のどちらかを入力してください。');
    }
  }

  var hasOfficeAffiliationInput =
    !!trim(payload.officeName) ||
    !!trim(payload.officePostCode) ||
    !!trim(payload.officePrefecture) ||
    !!trim(payload.officeCity) ||
    !!trim(payload.officeAddressLine) ||
    !!trim(payload.phone) ||
    !!trim(payload.fax);
  var preferredMailDestination = trim(payload.preferredMailDestination || (isBusiness ? 'OFFICE' : ''));
  var requireOfficeInfo = !isWithdrawn && (
    isBusiness ||
    (!isBusiness && preferredMailDestination === 'OFFICE')
  );
  var requireHomeInfo = !isWithdrawn && !isBusiness && preferredMailDestination === 'HOME';

  if (requireOfficeInfo) {
    if (!trim(payload.officeName)) throw new Error('事業所情報: 勤務先名は必須です。');
    // 2026-10-01: 「勤務なし」は非空文字なので上の必須チェックを素通りする。
    // 郵送先が勤務先のまま勤務なしにすると、宛名が「勤務なし」の郵便が出る。
    // 退職したなら郵送先は自宅であるはずなので、この組み合わせ自体を作らせない。
    if (!isBusiness && isNoOfficeAffiliation_(payload.officeName)) {
      throw new Error('勤務先が「勤務なし」のときは、郵送先区分を自宅にしてください。');
    }
    if (isBusiness) {
      if (!trim(payload.officePostCode)) throw new Error('事業所情報: 郵便番号は必須です。');
      if (!trim(payload.officePrefecture)) throw new Error('事業所情報: 都道府県は必須です。');
      if (!trim(payload.officeCity)) throw new Error('事業所情報: 市区町村は必須です。');
      if (!trim(payload.officeAddressLine)) throw new Error('事業所情報: 住所は必須です。');
      if (!trim(payload.phone)) throw new Error('事業所情報: 電話番号は必須です。');
    }
  }

  if (requireHomeInfo) {
    if (!trim(payload.homePostCode)) throw new Error('個人会員は自宅郵便番号が必須です。');
    if (!trim(payload.homePrefecture)) throw new Error('個人会員は自宅都道府県が必須です。');
    if (!trim(payload.homeCity)) throw new Error('個人会員は自宅市区町村が必須です。');
    if (!trim(payload.homeAddressLine)) throw new Error('個人会員は自宅住所が必須です。');
  }

  // 書式検証（入力がある項目だけ・値を変えるときだけ）。BR-15 / BR-16 / BR-18。
  // 退会済みも対象にする。履歴として残す値であっても、壊れた値を新たに書く理由は無い。
  checkFormat('mobilePhone', FORMAT_PHONE, '携帯電話番号は半角数字とハイフンで入力してください。');
  checkFormat('phone', FORMAT_PHONE, '電話番号は半角数字とハイフンで入力してください。');
  checkFormat('fax', FORMAT_PHONE, 'FAX番号は半角数字とハイフンで入力してください。');
  checkFormat('homePostCode', FORMAT_POSTAL, '自宅郵便番号は 123-4567 の形式で入力してください。');
  checkFormat('officePostCode', FORMAT_POSTAL, '勤務先郵便番号は 123-4567 の形式で入力してください。');
  checkFormat('email', FORMAT_EMAIL, 'メールアドレスの形式が正しくありません。');
  if (isBusiness) {
    checkFormat('officeNumber', FORMAT_OFFICE_NO, '事業所番号は半角英数字 10 文字で入力してください。');
  }

  // 日付形式と順序チェックはステータスに関係なく維持
  var joined = toDate(payload.joinedDate);
  var withdrawn = toDate(payload.withdrawnDate);
  if (trim(payload.joinedDate) && !joined) throw new Error('入会日は有効な日付で入力してください。');
  if (trim(payload.withdrawnDate) && !withdrawn) throw new Error('退会日は有効な日付で入力してください。');
  if (joined && withdrawn && joined.getTime() > withdrawn.getTime()) {
    throw new Error('退会日は入会日以降で入力してください。');
  }
  var payloadStatus = String(payload.status || 'ACTIVE');
  if ((payloadStatus === 'WITHDRAWN' || payloadStatus === 'WITHDRAWAL_SCHEDULED') && !trim(payload.withdrawnDate)) {
    throw new Error('退会済み・退会予定の会員は退会日の入力が必須です。');
  }
}

function normalizeDateInput_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd');
  }
  var text = String(value || '').trim();
  if (!text) return '';
  var ymd = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    var y = Number(ymd[1]);
    var m = Number(ymd[2]);
    var d = Number(ymd[3]);
    var strictDate = new Date(y, m - 1, d, 12, 0, 0, 0);
    if (
      strictDate.getFullYear() !== y ||
      strictDate.getMonth() !== m - 1 ||
      strictDate.getDate() !== d
    ) return '';
    return text;
  }
  var parsed = new Date(text);
  if (isNaN(parsed.getTime())) return '';
  return Utilities.formatDate(parsed, 'Asia/Tokyo', 'yyyy-MM-dd');
}





// v106: 年度開始日ユーティリティ（日本の会計年度: 4月1日〜翌年3月31日）
function getFiscalYearStart_(referenceDate) {
  var d = referenceDate || new Date();
  var year = d.getFullYear();
  var month = d.getMonth(); // 0-based: 0=Jan, 3=Apr
  // 1〜3月は前年度
  if (month < 3) year -= 1;
  return new Date(year, 3, 1, 0, 0, 0, 0); // 4月1日 00:00:00
}

function normalizeBusinessStaffRole_(value) {
  var role = String(value || 'STAFF');
  return hasMasterOption_(null, 'M_職員権限', role) ? role : 'STAFF';
}

function getBusinessStaffRowsByMember_(ss, memberId) {
  return getRowsAsObjects_(ss, 'T_事業所職員').filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['会員ID'] || '') === String(memberId || '');
  });
}

function validateBusinessStaffRoleTransition_(ss, memberId, staffPayloadList, adminSession) {
  var actorStaffId = String((adminSession && adminSession.staffId) || '').trim();
  var actorRoleCode = String((adminSession && adminSession.roleCode) || '');
  var currentRows = getBusinessStaffRowsByMember_(ss, String(memberId || ''));

  var currentRolesById = {};
  var currentStatusById = {};
  var currentRepIds = {};
  var actorStaffRole = '';

  for (var i = 0; i < currentRows.length; i += 1) {
    var row = currentRows[i];
    var staffId = String(row['職員ID'] || '');
    if (!staffId) continue;
    var role = normalizeBusinessStaffRole_(row['職員権限コード']);
    var status = String(row['職員状態コード'] || 'ENROLLED');
    currentRolesById[staffId] = role;
    currentStatusById[staffId] = status;
    if (status !== 'LEFT' && role === 'REPRESENTATIVE') {
      currentRepIds[staffId] = true;
    }
    if (actorStaffId && actorStaffId === staffId) {
      actorStaffRole = role;
    }
  }

  // システム管理権限（MASTER/ADMIN）は事業所内の職員ロールに関係なく全操作可能
  var adminPermLevel = adminSession ? String(adminSession.adminPermissionLevel || '') : '';
  var isSystemAdmin = (adminPermLevel === 'MASTER' || adminPermLevel === 'ADMIN');

  if (!actorStaffRole) {
    actorStaffRole = isSystemAdmin ? 'REPRESENTATIVE' : 'ADMIN';
  }

  var payloadRows = Array.isArray(staffPayloadList) ? staffPayloadList : [];
  var payloadById = {};
  var nextRolesById = {};
  var nextStatusById = {};
  var nextRepIds = {};

  for (var j = 0; j < payloadRows.length; j += 1) {
    var payload = payloadRows[j] || {};
    var staffId = String(payload.id || '').trim();
    if (!staffId) continue;
    payloadById[staffId] = {
      role: normalizeBusinessStaffRole_(payload.role),
      status: String(payload.status || 'ENROLLED') === 'LEFT' ? 'LEFT' : 'ENROLLED',
    };
  }

  for (var existingId in currentRolesById) {
    if (!Object.prototype.hasOwnProperty.call(currentRolesById, existingId)) continue;
    var currentRole = currentRolesById[existingId];
    var currentStatus = currentStatusById[existingId] || 'ENROLLED';
    var nextStatus = currentStatus;
    var nextRole = currentRole;
    if (Object.prototype.hasOwnProperty.call(payloadById, existingId)) {
      nextStatus = payloadById[existingId].status;
      nextRole = payloadById[existingId].role;
    } else {
      nextStatus = 'LEFT';
    }
    nextRolesById[existingId] = nextRole;
    nextStatusById[existingId] = nextStatus;
    if (nextStatus !== 'LEFT' && nextRole === 'REPRESENTATIVE') {
      nextRepIds[existingId] = true;
    }
    if (!isSystemAdmin && actorStaffRole !== 'REPRESENTATIVE') {
      // BR-06「ADMIN は…自分自身のロールも変更できない」。
      // 2026-10-02: 代表者がらみの遷移しか見ておらず、ADMIN の自己降格が通っていた
      // （docs/294 §2-3）。昇格は代表者ガードが止めるが、仕様どおりではなかった。
      if (actorStaffId && existingId === actorStaffId && nextRole !== currentRole) {
        throw new Error('自分自身のロールは変更できません。代表者にご依頼ください。');
      }
      if (currentRole === 'REPRESENTATIVE' && nextRole !== 'REPRESENTATIVE') {
        throw new Error('代表者ロールは代表者または管理者のみ変更できます。');
      }
      if (currentRole !== 'REPRESENTATIVE' && nextRole === 'REPRESENTATIVE') {
        throw new Error('代表者は代表者または管理者のみ登録できます。');
      }
    }
  }

  for (var payloadId in payloadById) {
    if (!Object.prototype.hasOwnProperty.call(payloadById, payloadId)) continue;
    if (Object.prototype.hasOwnProperty.call(currentRolesById, payloadId)) continue;
    var normalizedRole = payloadById[payloadId].role;
    var normalizedStatus = payloadById[payloadId].status;
    nextRolesById[payloadId] = normalizedRole;
    nextStatusById[payloadId] = normalizedStatus;
    if (normalizedStatus !== 'LEFT' && normalizedRole === 'REPRESENTATIVE') {
      nextRepIds[payloadId] = true;
    }
    if (!isSystemAdmin && actorStaffRole !== 'REPRESENTATIVE' && normalizedRole === 'REPRESENTATIVE') {
      throw new Error('代表者は代表者または管理者のみ登録できます。');
    }
  }

  var repCount = 0;
  var activeRepCount = 0;
  for (var finalId in nextRepIds) {
    if (Object.prototype.hasOwnProperty.call(nextRepIds, finalId)) {
      repCount += 1;
    }
  }
  if (repCount === 0) {
    throw new Error('代表者は必ず1名登録してください。');
  }
  if (repCount > 1) {
    throw new Error('代表者は1名のみ登録できます。');
  }

  for (var activeRoleId in nextRolesById) {
    if (!Object.prototype.hasOwnProperty.call(nextRolesById, activeRoleId)) continue;
    if ((nextStatusById[activeRoleId] || 'ENROLLED') === 'LEFT') continue;
    if (nextRolesById[activeRoleId] === 'REPRESENTATIVE') {
      activeRepCount += 1;
    }
  }
  if (activeRepCount === 0) {
    throw new Error('代表者は必ず1名登録してください。');
  }
  if (activeRepCount > 1) {
    throw new Error('代表者は1名のみ登録できます。');
  }
}

// 2026-11-29（docs/307 S38）: 以前は表や列が無いと何も言わずに戻り、ジョブは成功扱い（心拍も残る）になっていた。
// 表・列が無いときは throw して止める（runScheduledJob_ が Chat に知らせ、翌日もやり直す。処理は何度流しても同じ結果になる）。
// 行が 0 件の表は正しい 0 件として止めない。付けた件数を返し、呼び出し元がログに残す。

// 退会予定日を過ぎた WITHDRAWAL_SCHEDULED を WITHDRAWN に昇格 + 認証アカウント無効化。退会にした人数を返す。


// 2026-12-20（docs/340 §9.5・段 4 の 6 回目）: planTx（書き込み計画）を渡すと、同じ値で職員の行の差分セル・行の追加を計画に積み、
// その場では書かない（会員本人の情報変更が、会員の行・操作記録と 1 回の一括書き込みで書くため）。渡さなければ今までどおりその場で書く。
// 計画では、同じ職員ID が 2 回送られた保存は何も積まずに断る（以前は後の値が勝っていた）
function syncBusinessStaffRows_(ss, memberId, memberTypeCode, staffPayloadList, planTx) {
  var sheet = ss.getSheetByName('T_事業所職員');
  if (!sheet) return;
  var nowIso = planTx ? planTxNowIso_(planTx) : new Date().toISOString();

  var activeRows = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === String(memberId || '');
  });
  var byId = {};
  for (var i = 0; i < activeRows.length; i += 1) {
    byId[String(activeRows[i]['職員ID'] || '')] = activeRows[i];
  }

  if (memberTypeCode !== 'BUSINESS') {
    for (var k = 0; k < activeRows.length; k += 1) {
      var st = activeRows[k];
        upsertStaffRow_(ss, planTx, {
          職員ID: String(st['職員ID'] || ''),
          会員ID: String(memberId || ''),
          姓: String(st['姓'] || ''),
          名: String(st['名'] || ''),
          セイ: String(st['セイ'] || ''),
          メイ: String(st['メイ'] || ''),
          氏名: String(st['氏名'] || ''),
          フリガナ: String(st['フリガナ'] || ''),
        メールアドレス: String(st['メールアドレス'] || ''),
        職員権限コード: String(st['職員権限コード'] || 'STAFF'),
        職員状態コード: 'LEFT',
        入会日: String(st['入会日'] || ''),
        退会日: normalizeDateInput_(String(st['退会日'] || '')) || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'),
        更新日時: nowIso,
        削除フラグ: true,
      });
    }
    return;
  }

  var seen = {};
  var payloadRows = Array.isArray(staffPayloadList) ? staffPayloadList : [];
  for (var j = 0; j < payloadRows.length; j += 1) {
    var payload = payloadRows[j] || {};
    var staffId = String(payload.id || '').trim();
    if (!staffId) continue;
    if (planTx && seen[staffId]) throw new Error('同じ職員が 2 回含まれています。画面を開き直してから、もう一度保存してください。');
    seen[staffId] = true;
    var existing = byId[staffId];
    var normalizedStaffNames = normalizeStaffNameFields_({
      姓: payload.lastName != null ? payload.lastName : (existing ? existing['姓'] : ''),
      名: payload.firstName != null ? payload.firstName : (existing ? existing['名'] : ''),
      セイ: payload.lastKana != null ? payload.lastKana : (existing ? existing['セイ'] : ''),
      メイ: payload.firstKana != null ? payload.firstKana : (existing ? existing['メイ'] : ''),
      氏名: payload.name != null ? payload.name : (existing ? existing['氏名'] : ''),
      フリガナ: payload.kana != null ? payload.kana : (existing ? existing['フリガナ'] : ''),
    });
    var name = normalizedStaffNames.name;
    var kana = normalizedStaffNames.kana;
    var status = String(payload.status || 'ENROLLED') === 'LEFT' ? 'LEFT' : 'ENROLLED';
    // v147: 除籍済み職員は氏名・フリガナ必須チェックをスキップ
    if (status !== 'LEFT') {
      if (!name) throw new Error('職員氏名は必須です。');
      if (!kana) throw new Error('職員フリガナは必須です。');
    }
    // v106: 既存レコードから現行ステータスと日付を取得
    var prevStatus = existing ? String(existing['職員状態コード'] || 'ENROLLED') : 'ENROLLED';
    var joined = normalizeDateInput_(payload.joinedDate)
      || (existing ? normalizeDateInput_(existing['入会日']) : '');
    // v106: 退職日はバックエンドで自動記録（フロントエンドからの送信は無視）
    var withdrawn = (existing ? normalizeDateInput_(existing['退会日']) : '') || '';
    if (status === 'LEFT' && prevStatus !== 'LEFT' && !withdrawn) {
      // ENROLLED→LEFT 遷移時に退職日を自動セット
      withdrawn = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    }

    upsertStaffRow_(ss, planTx, {
      職員ID: staffId,
      会員ID: String(memberId || ''),
      姓: normalizedStaffNames.lastName,
      名: normalizedStaffNames.firstName,
      セイ: normalizedStaffNames.lastKana,
      メイ: normalizedStaffNames.firstKana,
      氏名: name,
      フリガナ: kana,
      メールアドレス: String(payload.email || ''),
      職員権限コード: normalizeBusinessStaffRole_(payload.role),
      職員状態コード: status,
      入会日: joined,
      退会日: withdrawn,
      介護支援専門員番号: String(payload.careManagerNumber || '').trim(),
      更新日時: nowIso,
      削除フラグ: false,
    });
  }

  for (var existingId in byId) {
    if (!Object.prototype.hasOwnProperty.call(byId, existingId)) continue;
    if (seen[existingId]) continue;
    var rowObj = byId[existingId];
    upsertStaffRow_(ss, planTx, {
      職員ID: existingId,
      会員ID: String(memberId || ''),
      姓: String(rowObj['姓'] || ''),
      名: String(rowObj['名'] || ''),
      セイ: String(rowObj['セイ'] || ''),
      メイ: String(rowObj['メイ'] || ''),
      氏名: String(rowObj['氏名'] || ''),
      フリガナ: String(rowObj['フリガナ'] || ''),
      メールアドレス: String(rowObj['メールアドレス'] || ''),
      職員権限コード: String(rowObj['職員権限コード'] || 'STAFF'),
      職員状態コード: 'LEFT',
      入会日: String(rowObj['入会日'] || ''),
      退会日: normalizeDateInput_(String(rowObj['退会日'] || '')) || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'),
      更新日時: nowIso,
      削除フラグ: true,
    });
  }
}

// planTx（書き込み計画）を渡すと、行の追加・差分セルを計画に積むだけにする（呼ぶのは職員の同期だけ）
function upsertStaffRow_(ss, planTx, rowObject) {
  var sheet = ss.getSheetByName('T_事業所職員');
  if (!sheet) return;
  var normalizedNameFields = normalizeStaffNameFields_(rowObject);
  var found = findRowByColumnValue_(sheet, '職員ID', String(rowObject['職員ID'] || ''));
  if (!found) {
    var now = String(rowObject['更新日時'] || new Date().toISOString());
    var newStaffRow = {
      職員ID: String(rowObject['職員ID'] || ''),
      会員ID: String(rowObject['会員ID'] || ''),
      姓: normalizedNameFields.lastName,
      名: normalizedNameFields.firstName,
      セイ: normalizedNameFields.lastKana,
      メイ: normalizedNameFields.firstKana,
      氏名: normalizedNameFields.name,
      フリガナ: normalizedNameFields.kana,
      メールアドレス: String(rowObject['メールアドレス'] || ''),
      職員権限コード: String(rowObject['職員権限コード'] || 'STAFF'),
      職員状態コード: String(rowObject['職員状態コード'] || 'ENROLLED'),
      // v106: 新規作成時は登録日を自動セット（フロントエンド値より優先）
      入会日: normalizeDateInput_(rowObject['入会日']) || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'),
      退会日: normalizeDateInput_(rowObject['退会日']),
      介護支援専門員番号: String(rowObject['介護支援専門員番号'] || ''),
      メール配信希望コード: String(rowObject['メール配信希望コード'] || 'YES'),
      作成日時: now,
      更新日時: now,
      削除フラグ: toBoolean_(rowObject['削除フラグ']),
    };
    if (planTx) txAppend_(planTx, 'T_事業所職員', newStaffRow);
    else appendRowsByHeaders_(ss, 'T_事業所職員', [newStaffRow]);
    return;
  }

  var row = found.row.slice();
  var cols = found.columns;
  function setCol(name, value) {
    var idx = cols[name];
    if (idx != null) row[idx] = value !== undefined ? value : '';
  }
  setCol('会員ID', String(rowObject['会員ID'] || ''));
  setCol('姓', normalizedNameFields.lastName);
  setCol('名', normalizedNameFields.firstName);
  setCol('セイ', normalizedNameFields.lastKana);
  setCol('メイ', normalizedNameFields.firstKana);
  setCol('氏名', normalizedNameFields.name);
  setCol('フリガナ', normalizedNameFields.kana);
  setCol('メールアドレス', String(rowObject['メールアドレス'] || ''));
  setCol('職員権限コード', String(rowObject['職員権限コード'] || 'STAFF'));
  setCol('職員状態コード', String(rowObject['職員状態コード'] || 'ENROLLED'));
  setCol('入会日', normalizeDateInput_(rowObject['入会日']));
  setCol('退会日', normalizeDateInput_(rowObject['退会日']));
  setCol('更新日時', String(rowObject['更新日時'] || new Date().toISOString()));
  setCol('削除フラグ', toBoolean_(rowObject['削除フラグ']));
  if (planTx) txUpdateRow_(planTx, 'T_事業所職員', found.rowNumber, found.row, row);
  else sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
}
// gas-src/31_annual_fee.gs — 会計年度・年会費。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

function parseTransferAccount_(raw, fallback) {
  var defaultAccount = fallback || DEMO_TRANSFER_ACCOUNT;
  if (!raw) return defaultAccount;
  var txt = String(raw);
  try {
    var parsed = JSON.parse(txt);
    if (parsed && parsed.bankName && parsed.accountNumber) {
      return parsed;
    }
  } catch (e) {}
  return defaultAccount;
}

function getAnnualFeeTransferAccountSetting_(ss) {
  var raw = getSystemSettingValue_(ss, 'ANNUAL_FEE_TRANSFER_ACCOUNT');
  if (!raw) return DEMO_TRANSFER_ACCOUNT;
  try {
    var parsed = JSON.parse(String(raw));
    if (parsed && parsed.bankName && parsed.accountNumber && parsed.accountName) {
      return {
        bankName: String(parsed.bankName || ''),
        branchName: String(parsed.branchName || ''),
        accountType: String(parsed.accountType || '普通') === '当座' ? '当座' : '普通',
        accountNumber: String(parsed.accountNumber || ''),
        accountName: String(parsed.accountName || ''),
        note: String(parsed.note || ''),
      };
    }
  } catch (e) {}
  return DEMO_TRANSFER_ACCOUNT;
}


function getCurrentFiscalYear_() {
  var now = new Date();
  var month = now.getMonth() + 1;
  return month >= 4 ? now.getFullYear() : now.getFullYear() - 1;
}




// v376.46: 会計年度ステータス判定の単一情報源 computeMemberFiscalStatus を
// src/shared/memberFiscalStatus.mjs から build 時に注入する（フロントと同一ロジック）。
// 下記マーカー間の stub は build（injectMemberFiscalStatusPlaceholders）で実体へ置換される。
// __MEMBER_FISCAL_STATUS_BUILD_INJECT_START__
function computeMemberFiscalStatus_(input, fiscalYear, currentFiscalYear) {
  var status = String((input && input.status) || 'ACTIVE');
  var joined = String((input && input.joinedDate) || '');
  var withdrawn = String((input && input.withdrawnDate) || '');
  var deleted = !!(input && input.deleted);
  var fy = Number(fiscalYear || 0);
  var cfy = Number(currentFiscalYear || 0);
  var prevEnd = String(fy) + '-03-31';        // 前年度末（= 当年度開始 Y-04-01 の直前）
  var yearEnd = String(fy + 1) + '-03-31';     // 当年度末

  // 1) その年度に在籍していない（削除 / 年度末より後に入会 / 前年度末以前に退会）
  if (deleted) return { status: 'NOT_IN_YEAR', includeInMailing: false };
  if (joined && joined > yearEnd) return { status: 'NOT_IN_YEAR', includeInMailing: false };
  if (withdrawn && withdrawn <= prevEnd) return { status: 'NOT_IN_YEAR', includeInMailing: false };

  // 2) 移行済み（別人物へ統合）: 在籍中に数えない・宛先対象外
  if (status === 'TRANSFERRED') return { status: 'TRANSFERRED', includeInMailing: false };

  // 3) 退会済みだが退会日未設定: 退会扱い・宛先対象外
  if (status === 'WITHDRAWN' && !withdrawn) return { status: 'WITHDRAWN', includeInMailing: false };

  // 4) 退会予定（当年度以降のみ「退会予定」扱い。過去年度ではその年度の在籍状況へ落とす）
  if (status === 'WITHDRAWAL_SCHEDULED' && fy >= cfy) {
    return { status: 'WITHDRAWAL_SCHEDULED', includeInMailing: true };
  }

  // 5) 当年度内に退会
  if (withdrawn && withdrawn <= yearEnd) return { status: 'WITHDRAWN', includeInMailing: true };

  // 6) 在籍中
  return { status: 'ACTIVE', includeInMailing: true };
}
// __MEMBER_FISCAL_STATUS_BUILD_INJECT_END__

function getMemberFiscalSnapshot_(memberRow, fiscalYear) {
  var normalizedYear = Number(fiscalYear || 0);
  var joinedIso = normalizeDateInput_(memberRow && memberRow['入会日']);
  var withdrawnIso = normalizeDateInput_(memberRow && memberRow['退会日']);
  var result = {
    eligible: false,
    memberStatus: 'OUT_OF_YEAR',
    joinedDate: joinedIso,
    withdrawnDate: withdrawnIso,
    fiscalYear: normalizedYear,
    reason: '',
  };
  if (!memberRow) {
    result.reason = 'NO_MEMBER';
    return result;
  }
  if (!isFinite(normalizedYear) || normalizedYear < 2000 || normalizedYear > 2100) {
    result.reason = 'INVALID_YEAR';
    return result;
  }
  // 単一情報源へ委譲（フロント getMemberStatusAtFiscalYear と同一ロジック）
  var r = computeMemberFiscalStatus_({
    status: String(memberRow['会員状態コード'] || 'ACTIVE'),
    joinedDate: joinedIso,
    withdrawnDate: withdrawnIso,
    deleted: toBoolean_(memberRow['削除フラグ']),
  }, normalizedYear, getCurrentFiscalYear_());
  result.eligible = r.includeInMailing;
  result.memberStatus = (r.status === 'NOT_IN_YEAR') ? 'OUT_OF_YEAR' : r.status;
  result.reason = r.status;
  return result;
}

function buildMemberAnnualFeeHistory_(memberRow, feeHistory, memberTypeFeeMap) {
  var history = Array.isArray(feeHistory) ? feeHistory.slice() : [];
  var currentFiscalYear = getCurrentFiscalYear_();
  var sortedActualHistory = history
    .sort(function(a, b) { return Number(b.year || 0) - Number(a.year || 0); });
  var actualByYear = {};
  for (var i = 0; i < sortedActualHistory.length; i += 1) {
    var record = sortedActualHistory[i];
    var year = Number(record && record.year || 0);
    if (!year || actualByYear[year]) continue;
    actualByYear[year] = record;
  }

  var prioritizedYears = [];
  var oldestDisplayYear = Math.max(2024, currentFiscalYear - 3);
  for (var displayYear = currentFiscalYear; displayYear >= oldestDisplayYear; displayYear -= 1) {
    if (isAnnualFeeEligibleMemberForYear_(memberRow, displayYear)) {
      prioritizedYears.push(displayYear);
    }
  }

  if (prioritizedYears.length === 0) {
    return sortedActualHistory.filter(function(record) {
      var actualYear = Number(record && record.year || 0);
      return actualYear >= 2024 && actualYear <= currentFiscalYear;
    }).slice(0, 4);
  }

  return prioritizedYears.map(function(year) {
    if (actualByYear[year]) return actualByYear[year];
    return {
      id: '',
      year: year,
      status: 'UNPAID',
      confirmedDate: '',
      amount: resolveAnnualFeeAmount_(memberRow, memberTypeFeeMap, 0),
      note: '',
      updatedAt: '',
    };
  });
}

function isAnnualFeeEligibleMemberForYear_(memberRow, fiscalYear) {
  return getMemberFiscalSnapshot_(memberRow, fiscalYear).eligible;
}





function clearRecentAnnualFeeAdminCaches_() {
  var currentFiscalYear = getCurrentFiscalYear_();
  for (var year = currentFiscalYear - 2; year <= currentFiscalYear + 1; year += 1) {
    clearAnnualFeeAdminCache_(year);
  }
}



// ── 年会費の書き込み（2026-12-20・TRD §3.3 W1〜W8・データ・IF §15.9・docs/340 §12）────────────────────
// 1 件の保存・一括の保存とも、操作ID 必須。鍵の中で、読む → 全部確かめる → 計画 → 年会費の行・更新履歴・
// （一括の前年度末退会では）会員の行と認証アカウントの停止・操作記録を 1 回の一括書き込みで書く（runOfficerMoneyWrite_）。
// 以前は退会の会員・年会費の行・更新履歴を別々に書き、途中で止まると一部だけ保存されていた。
// キャッシュの消去と退会の監査ログは書けた後・鍵の外（W5・E2）。結果の要約に備考を入れない。
var ANNUAL_FEE_TABLE_ = 'T_年会費納入履歴';
var ANNUAL_FEE_LOG_TABLE_ = 'T_年会費更新履歴';
var ANNUAL_FEE_COLUMNS_ = ['年会費履歴ID', '会員ID', '対象年度', '会費納入状態コード', '納入確認日', '金額', '備考', '作成日時', '更新日時', '削除フラグ'];
var ANNUAL_FEE_LOG_COLUMNS_ = ['年会費更新履歴ID', '年会費履歴ID', '会員ID', '対象年度', '操作種別', '更新前JSON', '更新後JSON', '実行者メール', '実行日時'];
var ANNUAL_FEE_ANOMALY_LABEL_ = '年会費';

// 年会費の書き込みが読むもの（会員・年会費・会員種別の年会費。1 リクエストで 1 回ずつ・W8）


// 同じ会員・同じ年度の行（削除の印があっても今までどおり対象）。2 行あればデータの異常で止める（W1・W6）


// 年会費の行（無ければ追加・あれば差分セル）と更新履歴の行を計画に積む。値は以前の setValues と同じ

// 書けた後・鍵の外で消すキャッシュ（以前の保存が鍵の中で消していたもの）





function buildColumnIndex_(sheet) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var cols = {};
  for (var i = 0; i < headers.length; i += 1) cols[String(headers[i] || '')] = i;
  return cols;
}






function getAnnualFeeAmountMap_(ss) {
  var rows = getRowsAsObjects_(ss, 'M_会員種別');
  var result = {};
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    var code = String(row['コード'] || '');
    if (!code) continue;
    result[code] = Number(row['年会費金額'] || 0);
  }
  return result;
}

// v376.67: 会員種別の【単一情報源】。ラベル・年会費既定値・整形関数を
// src/shared/memberTypes.mjs から build 時に注入する（フロントと同一ロジック）。
// 下記マーカー間の stub は build（injectMemberTypesPlaceholders）で実体へ置換される。
// 表示ラベルの最終正本は DB の M_会員種別.名称。memberTypeLabel_(code, overrides) の
// overrides にマスタ由来のラベルを渡すことでマスタが優先される。
// __MEMBER_TYPES_BUILD_INJECT_START__
var MEMBER_TYPE_CODES = ["INDIVIDUAL","BUSINESS","SUPPORT"];
var MEMBER_TYPE_LABELS = {"INDIVIDUAL":"個人会員","BUSINESS":"事業所会員","SUPPORT":"賛助会員"};
var MEMBER_TYPE_ANNUAL_FEE_DEFAULTS = {"INDIVIDUAL":3000,"BUSINESS":8000,"SUPPORT":5000};
function memberTypeLabel_(code, overrides) {
  var key = String(code || '');
  if (overrides && overrides[key]) return String(overrides[key]);
  return MEMBER_TYPE_LABELS[key] || key;
}
// __MEMBER_TYPES_BUILD_INJECT_END__

// v376.64: 会費設定の既定値（金額の既定は MEMBER_TYPE_ANNUAL_FEE_DEFAULTS）
var MEMBERSHIP_FEE_DEFAULTS = {
  publicVisible: true,
  note: '',
};

// 会員種別ごとの年会費を、公開・管理どちらでも同じ形（コード→金額）で返す。

function resolveAnnualFeeAmount_(memberRow, amountMap, fallbackAmount) {
  var memberType = String((memberRow && memberRow['会員種別コード']) || 'INDIVIDUAL');
  var configured = Number((amountMap && amountMap[memberType]) || 0);
  if (isFinite(configured) && configured > 0) return Math.floor(configured);
  var fallback = Number(fallbackAmount || 0);
  return isFinite(fallback) && fallback > 0 ? Math.floor(fallback) : 0;
}

function getAnnualFeeAdminCacheKey_(year) {
  // v362: kana 列追加 / v364: previousYear 列追加のためキャッシュ key を bump
  return 'annualFeeAdminData:' + DB_SCHEMA_VERSION + ':v364-prev:' + String(year || '');
}

function clearAnnualFeeAdminCache_(year) {
  removeChunkedCache_(CacheService.getScriptCache(), getAnnualFeeAdminCacheKey_(year));
}
// gas-src/32_change_requests.gs — 変更申請の承認・却下。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ── 管理者: 変更申請一覧取得 ──────────────────────────────────────────────────

// ── 管理者: 変更申請を承認し変更を適用 ─────────────────────────────────────────
// 変更申請の承認・却下は 1 件ずつ順に処理する（2026-10-14・docs/307 SX）。
// 以前は排他が無く、二人の管理者が同じ申請をほぼ同時に承認すると、どちらも「未処理」を読んで
// 二重に反映しえた（職員の二重追加・認証アカウントの二重発行）。状態の確認から書き込みまでをロックの中で行う。
// 入会申込の作成（入会の承認の計画 changeRequestPlanApproveMemberApplication_ が呼ぶ）は承認からしか呼ばれないので、ロックはここで一度だけ取る
// （同じスクリプトロックを内側でもう一度取って解放すると、外側のロックまで外れる）。

// 承認の入口（2026-12-20・docs/340 §9.5・段 4 の 2 回目〜5 回目）。鍵はここで取り、却下と同じく入口では取らない。
// どの申請種別も鍵の中で 1 回の一括書き込みまで済ませ、キャッシュの消去・監査ログ・メール・Chat は鍵を手放してから行う（W5）。

// 計画と 1 回の一括書き込みで承認する申請種別（全申請種別・操作ID 必須・データ・IF §15.6）。
// ここに無い申請種別は承認しない（公開の受付が作るのはこの 5 種だけ。以前は何も反映せずに APPROVED にしていた）
var CHANGE_REQUEST_RECORDED_APPROVAL_TYPES_ = ['WITHDRAWAL', 'STAFF_REMOVE', 'STAFF_ADD', 'MEMBER_APPLICATION', 'MEMBER_UPDATE'];

// 承認の本体。鍵（withChangeRequestDecisionLock_）の中で approveChangeRequestWithLock_ からだけ呼ぶ。
// after: 鍵を手放した後に行う作用を受け取る箱

// ── 計画と 1 回の一括書き込みで承認する（2026-12-20・docs/340 §9.5・段 4 の 2 回目〜5 回目・E1・E2・TRD §3.3 W1〜W3・W5・データ・IF §15.6）──
// 退会: 会員の行（updateMember_ → saveMemberCore_ が保存するのと同じ値）・認証アカウントの停止（即時退会）。
// 職員の除籍: 職員の行（removeStaffFromOffice_ と同じ値）・その職員の認証アカウントの停止。
// 職員の追加: 職員の行と認証アカウントの行（addApprovedStaffMember_・ensureStaffAuthAccount_ と同じ値）。
// 入会: 会員・職員・認証アカウントの行（createMemberApplicationDirectLocked_）。
// 情報変更: 会員の行・会員のログインID・職員の追加・除籍・情報変更（職員のログインID を含む）。
// どれも申請の APPROVED・操作記録と 1 回の一括書き込みで書く。以前は表ごとに別々に書き、途中で止まると
// 「会員・職員は変わったのに申請は審査待ち」が残った。鍵の中で呼ぶ。断るとき（処理済みなど）は以前と同じ { success:false, error } を返す

// 申請の行を処理済みにする差分セル（状態・処理日時・処理者・備考・更新日時）を予約する。承認と却下で共有

// 職員数の上限・番号の重なり・代表者の除籍を、何かを書き込む前に申請全体で確かめる。断る理由（文字列）か '' を返す。
// 職員の除籍・追加の計画（changeRequestPlanApproveStaffChange_）と、情報変更の計画（changeRequestPlanApproveMemberUpdate_）が使う

// 申請の職員を除籍する（氏名と番号で在籍職員を 1 人に特定できた分だけ）。除籍した人数を返す。
// planTx を渡すと書き込み計画に積む（職員の除籍・情報変更の承認。承認はどれも計画を渡す）。
// 職員の行は先に 1 回だけ読む（v376.9 perf）。同じ職員が 2 回書かれていたら、2 回目は特定できなかったとして知らせる
// （以前の職員の除籍だけの申請は 1 人ずつ書いて読み直していたので、2 回目は在籍の職員として見つからなかった）

// 職員の除籍・追加の承認の書き込み計画（2026-12-20・段 4 の 3 回目）: 申請を確かめ、職員と認証アカウントの変更と
// 申請の行の差分セルを予約する（DB には書かない・W1）。職員の値は管理画面の除籍・承認の職員追加と同じ関数で作る。
// 情報変更の計画（changeRequestPlanApproveMemberUpdate_・段 4 の 5 回目）も、changeRequestStaffPrecheckError_・applyApprovedStaffAdds_・changeRequestRemoveStaff_ に
// 同じ計画を渡して職員の部分を使う

// 職員の除籍・追加の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5）。
// 職員の除籍・追加は今も監査ログを書かない（管理画面の除籍・承認の職員追加と同じ）

// 入会の承認の書き込み計画（2026-12-20・段 4 の 4 回目・docs/340 §9.1）: 申請を確かめ、会員・職員（事業所）・認証アカウントの行と
// 申請の行の差分セルを予約する（DB には書かない・W1）。会員の値・確かめる内容は createMemberApplicationDirectLocked_ が以前と同じに作る。
// 以前は会員・職員・認証アカウントを appendRow で 1 行ずつ書いてから APPROVED を書いていたので、途中で止まると会員だけが残り、
// 承認し直すと会員がもう 1 人できた（番号を持たない事業所・賛助会員は番号の重なりの検査でも止まらない）。
// 初期パスワードの平文は info.credentialMails にだけ置き、操作記録・応答に入れない（データ・IF §15.4）

// 入会の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5）。
// 入会の承認は以前から監査ログを書かない

// 退会の承認の書き込み計画: 申請を確かめ、会員の行（退会予定・即時退会）と認証アカウントの停止（即時退会）と
// 申請の行の差分セルを予約する（DB には書かない・W1）。会員の検証は saveMemberCore_ のものをそのまま通す

// 退会の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5・E2）

// 情報変更の承認の書き込み計画（2026-12-20・段 4 の 5 回目・docs/340 §9.5・データ・IF §15.6）: 申請を確かめ、会員の行・会員のログインID・
// 職員の追加・除籍・情報変更（職員のログインID を含む）と申請の行の差分セルを予約する（DB には書かない・W1）。順番は以前の承認と同じ。
// 以前は会員・認証・職員を 1 つずつその場で書いてから APPROVED を書いたので、途中で止まると「一部だけ変わって申請は審査待ち」が残った。
// 反映できない職員の項目は、ここ（書く前）で見つけて飛ばし chatAnomalies に積む（以前と同じ「一部を反映しない」動き）。
// 飛ばした項目は計画に何も積まない。書き込みそのものは全部か無し。会員の検証に通らないときは今どおり全体を止める

// 情報変更に含まれる既存職員の更新（staffUpdate）を書き込み計画に積む（2026-12-20・段 4 の 5 回目）。
// 職員ごとに updateStaff_ と、番号が変わったら syncStaffLoginIdToCmNumber_ に計画を渡す。反映できない職員・項目は積まずに
// chatAnomalies に積んで続ける（どれも書く前に見つかる）。職員のログインID 変更・連絡先変更のメールは、宛先と差し込む値だけを作って返す
// （書けた後に changeRequestSendStaffMails_ が送る・E3）。戻り値: { applied, loginIdChanges, emailChanges, mails }

// 情報変更の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5・E2）

// 職員のログインID 変更・連絡先変更のメールを送る（承認から・申請を APPROVED に書いた後）。
// 文面は設定から描く（v376.99）。1 通の失敗で残りを止めない

// ── 管理者: 変更申請を却下 ──────────────────────────────────────────────────
// 2026-12-19（docs/340 §9.5・TRD §3.3 W2・W3・W5・データ・IF §15.6）: 操作ID 必須。申請の行と操作記録を 1 回の一括書き込みで書く。
// 鍵（承認と共有）はここで取り、却下メールは鍵を手放してから、新しく書いたときだけ送る。
// 断るとき（見つからない・処理済み・鍵が取れない）は以前と同じ { success:false, error } を返す。
var CHANGE_REQUEST_DECISION_COLUMNS_ = ['申請ID', '申請状態コード', '処理日時', '処理者メールアドレス', '処理備考', '更新日時'];


// 却下の書き込み計画: 申請の行を確かめて、状態・処理日時・処理者・備考・更新日時の差分セルを予約する（DB には書かない・W1）

// 管理者が承認した変更申請からのみ職員を追加する。
// 承認した職員追加を適用し、追加できた職員だけに案内メールを送る（変更申請の承認から呼ぶ）。
// 2026-10-13: 職員追加だけの申請（STAFF_ADD）と、登録情報変更に含まれる職員追加で処理が分かれており、
// 後者は案内メールを送っていなかった。失敗した職員にも「追加しました」と送っていた。
// - 追加に失敗した職員・ログイン用アカウントを作れなかった職員は chatAnomalies に積み、メールを送らない
// - 案内のログインIDは、実際に作られたもの（衝突回避で先頭に数字が付くことがある）を使う
// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、職員と認証アカウントを計画に積むだけにし、
// 案内メールは送らない（呼ぶ側が書けた後・鍵の外で changeRequestSendStaffAddMails_ に戻り値を渡す）。
// 戻り値: 案内を送る職員の一覧 [{ staff, loginId }]

// 追加できた職員と代表者へ、職員追加の案内メールを送る（設定が決める）。送れなかった分は chatAnomalies に積む

// 事業所会員の職員数上限と在籍人数。上限 0 は「上限なし」（会員行が無い場合も 0）。
// 2026-10-08: 事業所ごとの個別上限が未設定なら全体既定を使う（RD §136 / §205）。
// 以前は個別上限が空だと 0 として扱われ、**上限が一切効かなかった**。

// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、同じ確認と同じ値で職員の行と認証アカウントの行を
// 計画に積み、その場では書かずキャッシュも消さない。同じ計画で先に積んだ職員も、上限の人数・番号の重なり・職員ID に数える
// （以前は 1 人ずつ書いてから次を確かめていたので、先の職員が見えていた）。渡さなければ今までどおりその場で書く。

/**
 * 職員の認証アカウントを作る。ログインIDは介護支援専門員番号から採番する（BR-15）。
 * 既に同じ職員IDのアカウントがあれば何もしない（再承認や再実行で重複させない）。
 * 初期パスワードは乱数。**通知はここでは送らない**——送るかどうかは設定が決める。
 */
// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、行をその場で足さずに計画に積む。
// 同じ計画で先に採番したログインIDとも重ねない（計画の中の行はまだシートに無く、collectExistingLoginIds_ に見えないため）。
// gas-src/40_training.gs — 研修・申込・名簿・出欠。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。








// 研修の日付表記の単一情報源 src/shared/trainingDate.mjs::formatTrainingDateJa を
// build（injectTrainingDatePlaceholders）が下記マーカー間へ formatTrainingDateJa_ として注入する。
// __TRAINING_DATE_BUILD_INJECT_START__
// __TRAINING_DATE_BUILD_INJECT_END__

/**
 * メール・LINE・一覧の見出しに出す研修の日付（令和8年6月20日(土) 14:00〜16:30）。
 * セルの Date はここで文字列にする。文字列は new Date に通さない（日付だけの値が UTC 解釈で 9:00 になるため）。
 */

function formatDateForApi_(rawDate) {
  if (!rawDate) return '';
  if (Object.prototype.toString.call(rawDate) === '[object Date]') {
    return Utilities.formatDate(rawDate, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
  }
  if (typeof rawDate === 'string') {
    var parsedDate = new Date(rawDate);
    if (!isNaN(parsedDate.getTime())) {
      return Utilities.formatDate(parsedDate, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
    }
  }
  return String(rawDate);
}

/** 時刻セル（HH:mm）を文字列で返す。Date型もシート上の時刻セルも正しく処理する */
function formatTimeOnly_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Tokyo', 'HH:mm');
  }
  var s = String(val).trim();
  if (/^\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    var parts = s.split(':');
    return ('0' + parts[0]).slice(-2) + ':' + parts[1];
  }
  return '';
}

function parseTrainingOptions_(raw) {
  var defaultResult = {
    fieldConfig: null,
    cancelAllowed: false,
    inquiryPerson: '',
    inquiryContactType: 'PHONE',
    inquiryContactValue: '',
    inquiryPhone: '',
    inquiryEmail: '',
    askMemberNumber: null,
  };
  var text = String(raw || '').trim();
  if (!text) return defaultResult;
  try {
    var parsed = JSON.parse(text);
    if (parsed && parsed.fieldConfig !== undefined) {
      var contactType = String(parsed.inquiryContactType || 'PHONE') === 'EMAIL' ? 'EMAIL' : 'PHONE';
      var contactValue = String(parsed.inquiryContactValue || '');
      // 新フィールド優先、なければ旧フィールドから復元（後方互換）
      var phone = String(parsed.inquiryPhone || '');
      var email = String(parsed.inquiryEmail || '');
      if (!phone && !email) {
        if (contactType === 'PHONE') { phone = contactValue; }
        else { email = contactValue; }
      }
      return {
        fieldConfig: parsed.fieldConfig || null,
        cancelAllowed: parsed.cancelAllowed === true,
        inquiryPerson: String(parsed.inquiryPerson || ''),
        inquiryContactType: contactType,
        inquiryContactValue: contactValue,
        inquiryPhone: phone,
        inquiryEmail: email,
        // BR-21: 真偽で入っているときだけ持つ。null は「未設定（費用から決める）」
        askMemberNumber: typeof parsed.askMemberNumber === 'boolean' ? parsed.askMemberNumber : null,
      };
    }
    // 旧形式（fieldConfigオブジェクトのみ）
    return {
      fieldConfig: parsed || null,
      cancelAllowed: false,
      inquiryPerson: '',
      inquiryContactType: 'PHONE',
      inquiryContactValue: '',
      inquiryPhone: '',
      inquiryEmail: '',
      askMemberNumber: null,
    };
  } catch (e) {
    return defaultResult;
  }
}



// 旧関数（後方互換、seed/test コード向け）

function mapTrainingRowsForApi_(trainingRows) {
  return (trainingRows || []).map(function(t) {
    var availability = computeTrainingAvailability_(t);
    var feesRaw = String(t['費用JSON'] || '');
    var fees = [];
    if (feesRaw) {
      try {
        fees = JSON.parse(feesRaw);
      } catch (e) {
        var n = Number(feesRaw);
        if (!isNaN(n) && n >= 0) {
          fees = [{ label: '会員', amount: n }];
        }
      }
    }
    if (!fees || fees.length === 0) {
      fees = [{ label: '会員', amount: 0 }, { label: '非会員', amount: 0 }];
    }

    var trainingOptions = parseTrainingOptions_(t['項目設定JSON']);

    return {
      id: String(t['研修ID'] || ''),
      title: String(t['研修名'] || ''),
      summary: String(t['研修概要'] || ''),
      description: String(t['研修内容'] || ''),
      guidePdfUrl: String(t['案内状URL'] || ''),
      thumbnailUrl: String(t['案内状サムネイルURL'] || ''),
      applicationUrl: String(t['申込URL'] || ''), // v376.30: 外部申込フォーム URL
      // v376.7: admin 一覧で削除済フィルタを表示するため isDeleted を公開（公開ポータルは別パス）
      isDeleted: toBoolean_(t['削除フラグ']),
      date: formatDateForApi_(t['開催日']),
      endTime: formatTimeOnly_(t['開催終了時刻']),
      capacity: Number(t['定員'] || 0),
      applicants: Number(t['申込者数'] || 0),
      location: String(t['開催場所'] || ''),
      status: availability.isApplicationOpen ? 'OPEN' : 'CLOSED',
      lifecycleStatus: availability.lifecycleStatus,
      applicationStatus: availability.applicationStatus,
      applicationStatusReason: availability.applicationStatusReason,
      isApplicationOpen: availability.isApplicationOpen,
      organizer: String(t['主催者'] || ''),
      isNonMandatory: toBoolean_(t['法定外研修フラグ']),
      fees: fees,
      applicationOpenDate: formatDateForApi_(t['申込開始日']),
      applicationCloseDate: formatDateForApi_(t['申込締切日']),
      instructor: String(t['講師'] || ''),
      fieldConfig: trainingOptions.fieldConfig,
      cancelAllowed: trainingOptions.cancelAllowed,
      inquiryPerson: trainingOptions.inquiryPerson,
      inquiryContactType: trainingOptions.inquiryContactType,
      inquiryContactValue: trainingOptions.inquiryContactValue,
      inquiryPhone: trainingOptions.inquiryPhone,
      inquiryEmail: trainingOptions.inquiryEmail,
      // BR-21: 判定済みの値を渡す（画面は費用から自分で決めない）
      askMemberNumber: resolveTrainingAsksMemberNumber_(t),
    };
  });
}


// 研修の削除・復元を、この管理者に許すか（2026-11-02 operator 決定・docs/319 §5.9）。
// 研修の編集範囲が「自分の研修のみ」（OWN）のロールには許さない。MASTER は常に可。
// 以前はメニュー単位の判定だけで、研修登録者が他人の研修まで削除・復元できた。
// 管理者を確かめられない・編集範囲が読めないときは止める（fail-closed）。
// 段 2 で T_権限ロール.許可操作JSON による操作ごとの権限へ置き換える。

// 研修ごとの操作（書き込み・送信）。研修登録者（編集範囲 OWN）は自分が登録した研修にだけ許す
// （2026-11-02 operator 決定: 他の研修は見られるが、操作はできない）。値は対象の研修の見つけ方。
// 研修の保存は saveTraining_ の中で、削除・復元は assertTrainingDeleteAllowed_ で別に確かめる。
var TRAINING_SCOPED_OPERATION_ACTIONS_ = {
  regenerateThumbnailForTraining: 'trainingId',
  sendTrainingReminder: 'trainingId',
  sendTrainingMail: 'trainingId',
  addRosterEntry: 'trainingId',
  addGuestRosterEntry: 'trainingId',
  saveAttendance: 'applyId',
  saveAttendanceBatch: 'entries',
  cancelRosterEntry: 'applyId',
  updateRosterEntry: 'applyId',
};

// 操作の対象の研修IDを集める。見つけられないものがあれば止める（fail-closed）


// ── 研修の登録・削除・復元（2026-12-20・TRD §3.3 W1〜W8・データ・IF §15.10・docs/340 §13）────────────────
// - 新規登録・削除・復元は操作ID 必須。鍵の中で、読む → 確かめる → 研修の行と操作記録を 1 回の一括書き込み（runRecordedOperation_）
// - 変更は 1 行の上書き（データ・IF §15.1 の対象外）。差分セルだけを 1 回で書き、申込者数は書かない
//   （鍵はプロジェクトごとなので、公開・会員の申込が同じ間に書いた申込者数を、読んだ古い値で戻さない）
// - 差し替えた古い案内状・サムネイルのゴミ箱移動とキャッシュの消去は、書けた後・鍵の外（W5）
// ※ build pruner の罠を避けるため、正規表現リテラルと引数名 action を使わない（gas-admin-tool §4）
var TRAINING_TABLE_ = 'T_研修';
var TRAINING_REQUIRED_COLUMNS_ = ['研修ID', '研修名', '開催日', '研修状態コード', '削除フラグ', '更新日時'];

// スクリプトの鍵の中で fn を実行する（研修の登録・メールの書式の書き込みが共有する。鍵は「確かめる＋1 回の書き込み」の間だけ）

// 表を 1 回読み、見出しと行（行の位置 i はシートの i + 2 行目）を返す。表・必要な列が無ければ止めて知らせる（W1・W6）

// keyColumn が key の行（{ index, row }）。無ければ null。2 行あれば止めて知らせる

// データの異常（列の欠け・ID の重複）は要確認通知に出してから止める（W6）。通常の入力の誤りは通知しない

// 読んだ行（found: { index, row }）の列を変える計画を積む（差分セルだけ。表に無い列は書かない＝今どおり）

// v376.7: 研修の soft delete（削除フラグ=true）。物理削除しない。
//   payload: { trainingId, operationId }
//   返却: { trainingId, applicantCount, deleted: true, alreadyDeleted? } + operationId・alreadyApplied
//   申込実績がある場合も削除可能（呼出側で警告表示 → 確認後実行する設計）。
//   削除後は公開ポータル/admin dashboard から自動非表示（既存の !削除フラグ filter 経由）。

// v376.7: 研修の復元（削除フラグ=false）。soft delete の取消。返却: { trainingId, restored: true, alreadyActive? } + operationId・alreadyApplied


// 取消されていない申込の件数（削除の確認の参考表示用）。読めなければ 0（削除を止めない・今どおり）

// 書けた後・鍵の外で研修のキャッシュを消す。消せなくても書き込みは済んでいるので止めない

/**
 * 研修を新規登録または更新する。
 * payload.id が空の場合は新規作成（operationId 必須）、ある場合は既存行の変更。
 * 2026-11-02（docs/319 1.1 #5）: 申込の受付と同じスクリプトロックの中で保存する。
 */

// 研修の行に書く値（新規と変更で共通）。askMemberNumber は呼ぶ側が決める（変更で画面が送らなければ保存済みの値）

// 新しい研修ID（T + 8 桁）。読んだ表の研修ID と重ならないものを選ぶ

// 入力の確認 → 計画 → 1 回の書き込み（鍵の中で呼ぶ）。返却: { wrote, trashUrls, response }

/**
 * 会員/職員の研修申込を登録する。
 * - 重複申込を防止
 * - 受付期間/受付状態/定員を検証
 * - T_研修申込 へ追記
 * - T_研修 の申込者数を同期
 */
// 2026-12-19 docs/340 段 2（TRD §3.3 W1〜W8・データ・IF §15）: 会員マイページからの申込・取消。
// 読むのは 1 回（研修・会員・職員・外部申込者・申込）、申込（または取消）・申込者数・操作記録を 1 回の一括書き込みで書く。
// 同じ操作ID の 2 回目は書かずに前の結果を返す。キャッシュの消去は鍵の外。
// 以前は申込のたびに申込表の全行の区分の補正と関係表の読み直し（数え直しのたび）をしていた。
// 会員の経路は、同じ研修・同じ人の有効な申込があれば今まで通り新しく作らない（BR-23 v2.8 の受け付けは公開の申込だけ）。
var TRAINING_APPLY_READ_TABLES_ = ['T_研修', 'T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込'];

// 研修の申込・取消・名簿で読む表を、なるべく少ない通信で読む（2026-12-19 docs/340 §7 の実測: 表 1 つの読み込みが 0.3〜0.7 秒）。
// T_研修 は SpreadsheetApp で読む（開催日・申込期間を Date のまま判定に使うため）。
// 残りの 4 表は Sheets API の 1 回の通信で読む。日付のセルは文字列になるが、計画はこの 4 表の日付を判定に使わず、
// 差分だけを書く（txUpdateRow_）ので変えないセルは書き戻さない。通信に失敗したら今まで通り 1 表ずつ読む。
// 戻り値は getRowsAsObjectsBatch_ と同じ（表名 → 行の配列。行の位置 i はシートの i + 2 行目）。
// 1 回の通信で読めたときは、同じ通信で操作記録（T_操作記録）も読み、見出しと一緒に
// trainingApplyRecordContext_ で runRecordedOperation_ へ渡す（見出し・操作記録を表ごとに読み直さない）
function readTrainingApplySnap_(ss) {
  var restNames = ['T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込', OPERATION_RECORD_TABLE_];
  var values = fetchSheetsValuesBatch_(ss, restNames.map(function(n) { return "'" + n + "'"; }), 'ROWS');
  if (!values) return getRowsAsObjectsBatch_(ss, TRAINING_APPLY_READ_TABLES_);
  var trainingSheet = ss.getSheetByName('T_研修');
  var trainingValues = trainingSheet ? trainingSheet.getDataRange().getValues() : [];
  var snap = { 'T_研修': rowsFromValues_(trainingValues) };
  var headers = { 'T_研修': (trainingValues[0] || []).map(String) };
  for (var i = 0; i < restNames.length; i += 1) {
    if (restNames[i] !== OPERATION_RECORD_TABLE_) snap[restNames[i]] = rowsFromValues_(values[i]);
    headers[restNames[i]] = (values[i][0] || []).map(String);
  }
  // 表名 → 行の配列の形を崩さないよう、列挙されない印として持つ
  Object.defineProperty(snap, '__recordContext', {
    value: { headers: headers, operationRows: rowsFromValues_(values[restNames.length - 1]) }, enumerable: false,
  });
  return snap;
}

// runRecordedOperation_ の ctx に足す見出しと操作記録（1 回の通信で読めなかったときは空・今まで通り表から読む）
function trainingApplyRecordContext_(snap) {
  return (snap && snap.__recordContext) || {};
}

// ── D2: 書いた後に定員を数え直す（2026-12-19 operator 決定・TRD §3.3 W7・docs/340 §6）──────────
// 鍵はプロジェクトごとなので、公開・会員・管理からの申込は互いに並ばない（鍵を持つ間は実測 2.4〜5 秒）。
// 申込を書いた後に、申込の表を Sheets API で読み直し（同じ実行の SpreadsheetApp は一括書き込みの後を返さない）、
// その研修の有効な申込を行の順（書かれた順）に並べる。自分の申込が定員より後ろなら、自分の申込だけを取り消す。
// どの経路も同じ順で判定するので、超えた分だけが取り消される。管理画面の名簿の追加は、定員を超えても事務局の判断で入れるので対象外。
var TRAINING_CAPACITY_OVERFLOW_NOTE_ = '定員超過のため自動で取り消し（同時に届いた申込）';

// found: { index, row }（書く前に読んだ研修の行）、writtenApplicants: さっき書いた申込者数（表示用の写し）
// 戻り値: { checked: 数え直せたか, overflow: 自分の申込を取り消したか }
function settleTrainingCapacityAfterCommit_(ss, found, applyId, writtenApplicants, nowIso) {
  var capacity = Number(found.row['定員'] || 0);
  if (!(capacity > 0)) return { checked: true, overflow: false };
  var fresh = readTrainingApplyRowsViaApi_(ss, found.row);
  if (!fresh) return { checked: false, overflow: false };
  var applyRows = fresh['T_研修申込'];
  var applied = getTrainingApplicationRows_(ss, {
    appliedOnly: true, trainingId: String(found.row['研修ID'] || ''),
    context: buildTrainingApplicationRelationContextFromRows_(fresh), rows: applyRows,
  });
  var rank = -1;
  for (var i = 0; i < applied.length; i += 1) if (String(applied[i]['申込ID'] || '') === applyId) { rank = i; break; }
  if (rank < 0) return { checked: false, overflow: false };
  if (rank < capacity) return { checked: true, overflow: false };

  var tx = createSheetWriteTx_(ss);
  var aHeaders = txHeaders_(tx, 'T_研修申込');
  var needed = ['申込状態コード', '取消日時', '更新日時', '備考'];
  for (var n = 0; n < needed.length; n += 1) if (aHeaders.indexOf(needed[n]) < 0) return { checked: false, overflow: false };
  var rowIndex = applyRows.indexOf(applied[rank]);
  var aOrig = aHeaders.map(function(h) { return applied[rank][h] === undefined ? '' : applied[rank][h]; });
  var aNext = aOrig.slice();
  aNext[aHeaders.indexOf('申込状態コード')] = 'CANCELED';
  aNext[aHeaders.indexOf('取消日時')] = nowIso;
  aNext[aHeaders.indexOf('更新日時')] = nowIso;
  aNext[aHeaders.indexOf('備考')] = TRAINING_CAPACITY_OVERFLOW_NOTE_;
  txUpdateRow_(tx, 'T_研修申込', rowIndex + 2, aOrig, aNext);
  // 申込者数（表示用の写し）は、さっき書いた値から数え直した値へ
  var tHeaders = txHeaders_(tx, 'T_研修');
  var countCol = tHeaders.indexOf('申込者数');
  if (countCol >= 0) {
    var tOrig = tHeaders.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
    tOrig[countCol] = writtenApplicants;
    var tNext = tOrig.slice();
    tNext[countCol] = applied.length - 1;
    txUpdateRow_(tx, 'T_研修', found.index + 2, tOrig, tNext);
  }
  var commit = txCommit_(tx);
  if (commit.status === 'APPLIED') return { checked: true, overflow: true };
  // 取り消せなかった（定員を 1 人超えたまま）。申込は有効なので受け付けとして返し、事務局が名簿で気づけるよう記録する
  console.error('[capacity] 定員超過の申込を取り消せませんでした（研修ID ' + String(found.row['研修ID'] || '') + '・' + commit.status + '）');
  return { checked: true, overflow: false, compensationFailed: true };
}

// 数え直しに使う 4 表を Sheets API の 1 回の通信で読む（失敗したら null・SpreadsheetApp では読まない）。T_研修 は書く前に読んだ行を使う
function readTrainingApplyRowsViaApi_(ss, trainingRow) {
  var restNames = ['T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込'];
  var values = fetchSheetsValuesBatch_(ss, restNames.map(function(n) { return "'" + n + "'"; }), 'ROWS');
  if (!values) return null;
  var out = { 'T_研修': [trainingRow] };
  for (var i = 0; i < restNames.length; i += 1) out[restNames[i]] = rowsFromValues_(values[i]);
  return out;
}

// 送り直し（同じ操作ID）で、最初の申込が定員超過で取り消されていたか（読んだ行で）
function isCapacityOverflowCanceledInSnap_(snap, applyId) {
  var rows = snap['T_研修申込'] || [];
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i]['申込ID'] || '') !== applyId) continue;
    return String(rows[i]['申込状態コード'] || '') === 'CANCELED' && String(rows[i]['備考'] || '') === TRAINING_CAPACITY_OVERFLOW_NOTE_;
  }
  return false;
}

function applyTraining_(payload) {
  return runMemberTrainingWrite_(payload, 'applyTraining', planMemberTrainingApplication_);
}

/**
 * 申込済み研修をキャンセルする（研修のキャンセル可否を確かめ、APPLIED の申込を CANCELED にし、申込者数を数え直す）。
 */
function cancelTraining_(payload) {
  return runMemberTrainingWrite_(payload, 'cancelTraining', planMemberTrainingCancel_);
}

function runMemberTrainingWrite_(payload, actionName, planFn) {
  if (!payload) throw new Error('payload が空です。');
  var input = {
    trainingId: String(payload.trainingId || '').trim(),
    memberId: String(payload.memberId || '').trim(),
    staffId: String(payload.staffId || '').trim(),
  };
  if (!input.trainingId) throw new Error('trainingId が未指定です。');
  if (!input.memberId) throw new Error('memberId が未指定です。');
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);

  var outcome;
  var overflow = false;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    var ss = getOrCreateDatabase_();
    var snap = readTrainingApplySnap_(ss);
    var nowIso = new Date().toISOString();
    var recordContext = trainingApplyRecordContext_(snap);
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: actionName, boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
      headers: recordContext.headers, operationRows: recordContext.operationRows,
    }, function(tx) {
      return planFn(tx, snap, input, nowIso);
    });
    // D2: 新しく申込を書いたときだけ定員を数え直す。送り直しは最初の申込が取り消されていたかを見る
    var applied = outcome.result || {};
    if (actionName === 'applyTraining' && applied.applicationId && !applied.duplicate) {
      if (outcome.alreadyApplied) {
        overflow = isCapacityOverflowCanceledInSnap_(snap, String(applied.applicationId));
      } else {
        overflow = settleTrainingCapacityAfterCommit_(ss, findTrainingInSnap_(snap, input.trainingId),
          String(applied.applicationId), applied.applicants, nowIso).overflow;
      }
    }
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied || overflow) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  }
  if (overflow) throw new Error('定員に達したため、申し込みできません。');
  return outcome.result;
}

// 読んだ行の中の研修（削除されていないもの）。位置 index はシートの index + 2 行目
function findTrainingInSnap_(snap, trainingId) {
  var trainings = snap['T_研修'] || [];
  for (var i = 0; i < trainings.length; i += 1) {
    if (String(trainings[i]['研修ID'] || '') === trainingId && !toBoolean_(trainings[i]['削除フラグ'])) {
      return { index: i, row: trainings[i] };
    }
  }
  return null;
}

// 会員（と職員）が実在し、職員がその会員に属するか（assertTrainingMemberApplicationWritable_ と同じ規則を読んだ行で）
function assertMemberApplicantInSnap_(snap, memberId, staffId) {
  var member = (snap['T_会員'] || []).filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['会員ID'] || '') === memberId;
  });
  if (!member.length) throw new Error('対象会員が見つかりません。');
  if (!staffId) return;
  var staff = (snap['T_事業所職員'] || []).filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['職員ID'] || '') === staffId;
  });
  if (!staff.length) throw new Error('対象職員が見つかりません。');
  if (String(staff[0]['会員ID'] || '') !== memberId) throw new Error('職員IDと会員IDの紐付けが一致しません。');
}

// 研修の申込者数（表示用の写し）と更新日時を書き込み計画に予約する
function txTrainingApplicantCount_(tx, found, applicants, nowIso) {
  var headers = txHeaders_(tx, 'T_研修');
  var orig = headers.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  var next = orig.slice();
  if (headers.indexOf('申込者数') >= 0) next[headers.indexOf('申込者数')] = applicants;
  if (headers.indexOf('更新日時') >= 0) next[headers.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修', found.index + 2, orig, next);
}

function appliedRowsInSnap_(tx, snap, trainingId) {
  return getTrainingApplicationRows_(tx.ss, {
    appliedOnly: true, trainingId: trainingId,
    context: buildTrainingApplicationRelationContextFromRows_(snap), rows: snap['T_研修申込'] || [],
  });
}

function planMemberTrainingApplication_(tx, snap, input, nowIso) {
  assertMemberApplicantInSnap_(snap, input.memberId, input.staffId);
  var found = findTrainingInSnap_(snap, input.trainingId);
  if (!found) throw new Error('対象研修が見つかりません。');
  var headers = txHeaders_(tx, 'T_研修');
  ['申込開始日', '申込締切日', '定員', '申込者数'].forEach(function(h) {
    if (headers.indexOf(h) < 0) throw new Error('T_研修 に必要な列がありません: ' + h);
  });
  var availability = computeTrainingAvailability_(found.row);
  if (!availability.isApplicationOpen) throw new Error(availability.applicationStatusReason || 'この研修は受付期間外です。');

  // 重複・定員の判定は 3 経路で同じルール（数え方は countAppliedApplicants_ と同じ）
  var applied = appliedRowsInSnap_(tx, snap, input.trainingId);
  for (var i = 0; i < applied.length; i += 1) {
    if (isMemberApplicationRecord_(applied[i], input.trainingId, input.memberId, input.staffId)) {
      return { applicationId: String(applied[i]['申込ID'] || ''), applicants: applied.length, duplicate: true };
    }
  }
  var capacity = Number(found.row['定員'] || 0);
  if (capacity > 0 && applied.length >= capacity) throw new Error('定員に達したため、申し込みできません。');

  var applicationId = generateTrainingApplyId_();
  txAppend_(tx, 'T_研修申込', {
    '申込ID': applicationId, '研修ID': input.trainingId, '会員ID': input.memberId,
    '申込者区分コード': 'MEMBER', '申込者ID': input.memberId, '職員ID': input.staffId,
    '申込状態コード': 'APPLIED', '申込日時': nowIso, '取消日時': '', '備考': '',
    '作成日時': nowIso, '更新日時': nowIso, '削除フラグ': false,
  });
  var applicants = applied.length + 1;
  txTrainingApplicantCount_(tx, found, applicants, nowIso);
  return { applicationId: applicationId, applicants: applicants, duplicate: false };
}

function planMemberTrainingCancel_(tx, snap, input, nowIso) {
  var found = findTrainingInSnap_(snap, input.trainingId);
  if (!found) throw new Error('対象研修が見つかりません。');
  var tHeaders = txHeaders_(tx, 'T_研修');
  var tCols = {};
  tHeaders.forEach(function(h, idx) { tCols[h] = idx; });
  var tRow = tHeaders.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  if (!isTrainingCancelable_(tRow, tCols)) throw new Error('この研修はキャンセルできません。');

  var applies = snap['T_研修申込'] || [];
  var aIndex = -1;
  for (var r = 0; r < applies.length; r += 1) {
    var row = applies[r];
    if (toBoolean_(row['削除フラグ'])) continue;
    if (!isMemberApplicationRecord_(row, input.trainingId, input.memberId, input.staffId)) continue;
    if (String(row['申込状態コード'] || '') !== 'APPLIED') continue;
    aIndex = r;
    break;
  }
  if (aIndex < 0) throw new Error('キャンセル対象の申込が見つかりません。');
  var aHeaders = txHeaders_(tx, 'T_研修申込');
  ['研修ID', '職員ID', '申込状態コード', '取消日時', '更新日時', '削除フラグ'].forEach(function(h) {
    if (aHeaders.indexOf(h) < 0) throw new Error('T_研修申込 に必要な列がありません: ' + h);
  });
  var target = applies[aIndex];
  var aOrig = aHeaders.map(function(h) { return target[h] === undefined ? '' : target[h]; });
  var aNext = aOrig.slice();
  aNext[aHeaders.indexOf('申込状態コード')] = 'CANCELED';
  aNext[aHeaders.indexOf('取消日時')] = nowIso;
  aNext[aHeaders.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修申込', aIndex + 2, aOrig, aNext);

  var targetId = String(target['申込ID'] || '');
  var applicants = appliedRowsInSnap_(tx, snap, input.trainingId).filter(function(a) {
    return String(a['申込ID'] || '') !== targetId;
  }).length;
  txTrainingApplicantCount_(tx, found, applicants, nowIso);
  return { canceled: true, applicants: applicants };
}

function isTrainingCancelable_(trainingRow, trainingCols) {
  var idx = trainingCols['項目設定JSON'];
  if (idx == null) return false;
  var options = parseTrainingOptions_(trainingRow[idx]);
  if (options.cancelAllowed !== true) return false;
  // 2026-10-13: 開催日を過ぎた研修は取り消せない（以前は開催後でも取り消せ、受講済みの記録が「取消」に変わった）。
  // 2026-11-02（operator 決定・BR-22）: 受付と同じく開催日の当日 23:59（日本時間）まで。以前は開始時刻で締めていた
  // 2026-11-03: 開催日の列が無い・空・読めないときは取り消させない（以前は日付を確かめずに通していた・fail-closed）。
  var dateIdx = trainingCols['開催日'];
  var eventEndMs = dateIdx == null ? null : jstDayEndMs_(trainingRow[dateIdx]);
  if (eventEndMs == null) return false;
  if (new Date().getTime() > eventEndMs) return false;
  return true;
}


// ── 研修申込の共通ルール ────────────────────────────────────────────────
//
// 2026-09-27: 申込の入口は 3 つある（会員マイページ / 公開ポータル / 管理画面の名簿追加）。
// 以前はそれぞれが独自に判定しており、管理画面からの追加には重複検査も定員検査も無く、
// 公開申込は同じメールの人でも申込のたびに T_外部申込者 を作り直していた。
// 「どこから登録しても 1 人の申込は 1 人」を守るため、判定をここに集める。
// 入口ごとの手続き（本人確認・権限・メール）は別物なので共通化しない。

// 外部申込者の同一性はメールアドレスで見る。氏名は表記ゆれが避けられず、
// 同姓同名もありうるので鍵にしない。メールが無い場合だけ新規に起こす。

// 既存の外部申込者を返す。無ければ 1 件だけ作る。
// 連絡先が変わっていれば最新で上書きする（同じ人を増やさない）。

// 既存の外部申込者の連絡先を、空でない値だけ更新する。
// 空で上書きすると、管理画面のゲスト追加（メール任意）が既存の連絡先を消してしまう。

// 同じ研修に同じ人の有効な申込が既にあるか。無ければ null。
// applicant: { kind: 'MEMBER'|'EXTERNAL', memberId, staffId, externalId }

// 研修IDだけ分かっている呼び出し元（管理画面の名簿追加）向け。

// 定員の判定。数え方は countAppliedApplicants_ に一本化する。
// 管理画面からは意図的に超過させられるが、超えたことは呼び出し元へ返して伝える
// （運用の基本は定員そのものを広げること）。

function isMemberApplicationRecord_(rowObj, trainingId, memberId, staffId) {
  if (String(rowObj['研修ID'] || '') !== String(trainingId || '')) return false;
  if (String(rowObj['職員ID'] || '') !== String(staffId || '')) return false;
  var applicantType = getApplicationApplicantType_(rowObj);
  var applicantId = getApplicationApplicantId_(rowObj);
  if (applicantType || applicantId) {
    return applicantType === 'MEMBER' && applicantId === String(memberId || '');
  }
  return String(rowObj['会員ID'] || '') === String(memberId || '');
}


// ============================================================
// 【申込者解決ヘルパーの使い分け — 重要・v376.21 ガードレール】
//
// 申込者の解決には用途の異なる 2 モデルが併存する。混同禁止:
//
//  (1) getCanonicalApplicantRef_  … v360 正本・STAFF を独立 type として返す。
//      「実際に申込んだのは誰か（送信先メール・名簿表示・本人解決）」を求める用途は
//      必ずこちら。STAFF 申込を職員個人として正しく解決する。
//
//  (2) getApplicationApplicantType_ / getApplicationApplicantId_ /
//      getMemberIdFromApplication_  … legacy「MEMBER + 別途 職員ID」モデル。
//      整合性検証 (getTrainingApplicationIntegrityIssues_) と会員申込フィルタが
//      この前提で組まれているため温存している。STAFF 申込を独立解決しない。
//
// ⚠️ 禁止: (2) を「送信先・名簿・本人」の解決に使わないこと。STAFF 申込が
//    会員として誤解決され、事業所代表メールへ誤送信される（v376.12 で実際に発生）。
//    送信先・表示・本人解決は必ず (1) getCanonicalApplicantRef_ を使う。
// ============================================================
/**
 * @deprecated v376.52〜（docs/248 是正）。legacy「MEMBER + 別途 職員ID」モデル。
 * 用途は整合性検証・会員申込フィルタに限定（上記ガードレール参照）。
 * 送信先・名簿・本人解決に使うことは禁止。新規呼出は追加しない（v377 で撤去予定）。
 */
function getApplicationApplicantType_(rowObj) {
  // legacy モデル: 3-FK XOR を優先評価し、空ならば legacy 申込者区分コードへフォールバック。
  // STAFF を独立解決しない（送信先・名簿解決には使わない / 上記ガードレール参照）。
  var externalId = String(rowObj['外部申込者ID'] || '').trim();
  if (externalId) return 'EXTERNAL';
  var applicantType = String(rowObj['申込者区分コード'] || '').trim();
  if (applicantType) return applicantType;
  return String(rowObj['会員ID'] || '').trim() ? 'MEMBER' : '';
}

function getApplicationApplicantId_(rowObj) {
  // legacy モデル（getApplicationApplicantType_ と対。送信先・名簿解決には使わない）
  var externalId = String(rowObj['外部申込者ID'] || '').trim();
  if (externalId) return externalId;
  var applicantId = String(rowObj['申込者ID'] || '').trim();
  if (applicantId) return applicantId;
  return String(rowObj['会員ID'] || '').trim();
}

// v360: 申込者の正本参照を取得（3-FK XOR 優先・STAFF を独立 type として返す）。
// 送信先メール・名簿表示・本人解決はすべてこの関数を使うこと（上記ガードレール参照）。

// legacy モデル: 会員申込フィルタ専用（MEMBER 以外は '' を返す）。
// 送信先・名簿・本人解決には使わない（getCanonicalApplicantRef_ を使う / 上記ガードレール参照）。
function getMemberIdFromApplication_(rowObj) {
  var applicantType = getApplicationApplicantType_(rowObj);
  if (applicantType !== 'MEMBER') return '';
  return getApplicationApplicantId_(rowObj);
}

function buildTrainingApplicationRelationContext_(ss) {
  return buildTrainingApplicationRelationContextFromRows_(getRowsAsObjectsBatch_(ss, [
    'T_研修',
    'T_会員',
    'T_事業所職員',
    'T_外部申込者',
  ]));
}

function getTrainingApplicationIntegrityIssues_(rowObj, context) {
  var issues = [];
  var trainingId = String(rowObj['研修ID'] || '').trim();
  var rawApplicantType = String(rowObj['申込者区分コード'] || '').trim();
  var rawApplicantId = String(rowObj['申込者ID'] || '').trim();
  var applicantType = getApplicationApplicantType_(rowObj);
  var applicantId = getApplicationApplicantId_(rowObj);
  var memberId = String(rowObj['会員ID'] || '').trim();
  var staffId = String(rowObj['職員ID'] || '').trim();

  if (!trainingId || !context.trainingMap[trainingId]) {
    issues.push('研修ID参照不正');
  }

  if (!rawApplicantType) {
    issues.push('申込者区分コード未設定');
  }
  if (!rawApplicantId && memberId) {
    issues.push('申込者ID未設定');
  }

  if (applicantType === 'MEMBER') {
    var effectiveMemberId = applicantId || memberId;
    if (!effectiveMemberId) {
      issues.push('会員申込なのに会員IDが空');
    } else if (!context.memberMap[effectiveMemberId]) {
      issues.push('会員ID参照不正');
    }
    if (memberId && effectiveMemberId && memberId !== effectiveMemberId) {
      issues.push('会員IDと申込者IDが不一致');
    }
    if (staffId) {
      var staffRow = context.staffMap[staffId];
      if (!staffRow) {
        issues.push('職員ID参照不正');
      } else if (effectiveMemberId && String(staffRow['会員ID'] || '') !== effectiveMemberId) {
        issues.push('職員IDと会員IDの関連不一致');
      }
    }
  } else if (applicantType === 'EXTERNAL') {
    if (!applicantId) {
      issues.push('外部申込者IDが空');
    } else if (!context.externalMap[applicantId]) {
      issues.push('外部申込者ID参照不正');
    }
    if (staffId) {
      issues.push('外部申込に職員IDが設定されている');
    }
  } else {
    issues.push('申込者区分コード不正');
  }

  return issues;
}

function isTrainingApplicationRowValid_(rowObj, context) {
  return getTrainingApplicationIntegrityIssues_(rowObj, context).length === 0;
}

function getTrainingApplicationRows_(ss, options) {
  var opts = options || {};
  var context = opts.context || buildTrainingApplicationRelationContext_(ss);
  var sourceRows = opts.rows || getRowsAsObjects_(ss, 'T_研修申込');
  return sourceRows.filter(function(row) {
    if (toBoolean_(row['削除フラグ'])) return false;
    if (opts.appliedOnly && String(row['申込状態コード'] || '') !== 'APPLIED') return false;
    if (opts.trainingId && String(row['研修ID'] || '') !== String(opts.trainingId)) return false;
    if (!isTrainingApplicationRowValid_(row, context)) return false;
    if (opts.memberId && getMemberIdFromApplication_(row) !== String(opts.memberId)) return false;
    return true;
  });
}



// 研修の登録と受付期間のルールの単一情報源 src/shared/trainingRules.mjs を、
// build（injectTrainingRulesPlaceholders）が下記マーカー間へ toJstYmd_ / jstDayStartMs_ / jstDayEndMs_ /
// validateTrainingRegistration_ として注入する（2026-11-02・BR-22）。
// 日付は日本時間で区切る。以前は setHours（スクリプトのタイムゾーン America/New_York）で区切っており、
// 申込締切日が日本時間 13:59 に終わり、日付型の申込開始日は前日 14:00 に始まっていた。
// __TRAINING_RULES_BUILD_INJECT_START__
function toJstYmd_(value) {
  if (value == null || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    var t = value.getTime();
    if (t !== t) return '';
    return new Date(t + 9 * 3600000).toISOString().slice(0, 10);
  }
  var raw = String(value).trim();
  if (!raw) return '';
  var head = raw.split('T')[0].split(' ')[0].split('/').join('-');
  var parts = head.split('-');
  if (parts.length !== 3 || parts[0].length !== 4) return '';
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var d = Number(parts[2]);
  if (!(y > 0) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return '';
  var check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return '';
  return String(y) + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
}

function jstDayStartMs_(value) {
  var ymd = toJstYmd_(value);
  if (!ymd) return null;
  var p = ymd.split('-');
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) - 9 * 3600000;
}

function jstDayEndMs_(value) {
  var start = jstDayStartMs_(value);
  return start == null ? null : start + 86400000 - 1;
}

// __TRAINING_RULES_BUILD_INJECT_END__


function normalizeTrainingLifecycleStatus_(raw) {
  var status = String(raw || '').trim().toUpperCase();
  if (status === 'DRAFT') return 'DRAFT';
  if (status === 'CANCELLED' || status === 'CANCELED') return 'CANCELLED';
  if (status === 'ARCHIVED') return 'ARCHIVED';
  // Legacy OPEN/CLOSED only described application availability. Treat them as visible trainings.
  return 'PUBLISHED';
}

// 日付の欄に何か入っているか（空欄は「未設定」、値があって読めないものは「確認できない」と分けるため）。
function hasTrainingDateValue_(value) {
  if (value == null) return false;
  if (Object.prototype.toString.call(value) === '[object Date]') return true;
  return String(value).trim() !== '';
}

function computeTrainingAvailability_(trainingRow, options) {
  var now = options && options.now ? options.now : new Date();
  var nowMs = now.getTime();
  var lifecycleStatus = normalizeTrainingLifecycleStatus_(trainingRow && trainingRow['研修状態コード']);
  // 日付は日本時間で区切る（BR-22）。受付は開催日の当日 23:59 まで（2026-11-01 operator 決定。以前は開始時刻で終了）
  var openStartMs = jstDayStartMs_(trainingRow && trainingRow['申込開始日']);
  var closeEndMs = jstDayEndMs_(trainingRow && trainingRow['申込締切日']);
  var eventEndMs = jstDayEndMs_(trainingRow && trainingRow['開催日']);
  var capacity = Number(trainingRow && trainingRow['定員'] || 0);
  var applicants = Number(trainingRow && trainingRow['申込者数'] || 0);

  if (lifecycleStatus !== 'PUBLISHED') {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'UNAVAILABLE', isApplicationOpen: false, applicationStatusReason: '研修が公開状態ではありません。' };
  }
  // 2026-11-03: 日付を確かめられないときは受け付けない（fail-closed）。以前は開催日が空・読めないと
  // 開催日の判定を飛ばし、申込開始日・締切日も値があって読めなければ制限なしとして受け付けていた。
  // 申込開始日・締切日は任意項目なので、空は今までどおり制限なし。
  if (eventEndMs == null) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'UNAVAILABLE', isApplicationOpen: false, applicationStatusReason: '開催日を確認できないため受け付けていません。' };
  }
  if ((openStartMs == null && hasTrainingDateValue_(trainingRow && trainingRow['申込開始日']))
      || (closeEndMs == null && hasTrainingDateValue_(trainingRow && trainingRow['申込締切日']))) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'UNAVAILABLE', isApplicationOpen: false, applicationStatusReason: '申込期間を確認できないため受け付けていません。' };
  }
  if (nowMs > eventEndMs) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'CLOSED', isApplicationOpen: false, applicationStatusReason: '開催日を過ぎています。' };
  }
  if (openStartMs != null && nowMs < openStartMs) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'NOT_STARTED', isApplicationOpen: false, applicationStatusReason: '申込開始日前です。' };
  }
  if (closeEndMs != null && nowMs > closeEndMs) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'CLOSED', isApplicationOpen: false, applicationStatusReason: '申込締切日を過ぎています。' };
  }
  if (capacity > 0 && applicants >= capacity) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'FULL', isApplicationOpen: false, applicationStatusReason: '定員に達しています。' };
  }
  return { lifecycleStatus: lifecycleStatus, applicationStatus: 'OPEN', isApplicationOpen: true, applicationStatusReason: '' };
}


// ─── 申込者数ヘルパー ────────────────────────────────────────────────────────


// ── v264 変更申請キュー ここまで ────────────────────────────────────────────


// v373.7 (S5 Phase 2): migrateRosterTemplateLibraryCategoryForV360_ 撤去（操作者確認済み）

/**
 * T_研修申込 の 3-FK XOR 違反を検出（v360 以降の不変条件）。
 * Strict-XOR は外部申込者ID/会員ID/職員ID のいずれか1つだけ non-empty。
 * legacy 行（外部申込者ID 空 + 申込者ID 持ち）は warning 扱い。
 */
// ─── v360: 研修名簿管理 API ─────────────────────────────────────────────

/**
 * 研修詳細名簿取得（管理者専用）。
 * 既存 getTrainingApplicants_ を拡張し、出欠状態・事務局メモ・申込者サブ種別情報を追加する。
 */

/**
 * 出欠状態を 1 件記録。
 */

/**
 * 出欠を一括更新（全員出席セット等）。
 * 2026-12-19 docs/340 段 2（TRD §3.3 W2・W8）: 以前は 1 件ごとに申込表を全部読み直して 1 行ずつ書いていた
 * （途中で失敗すると一部だけ保存された）。1 回読んで、確かめてから、1 回の一括書き込みで全員分を書く。
 * 同じ値の上書きなので操作ID は使わない（データ・IF §15.1 の対象外）。結果の形（results）は以前と同じ。
 */

// ── 名簿の書き込み（管理画面・2026-12-19 docs/340 段 2・TRD §3.3 W1〜W8・データ・IF §15）─────────────
// 以前は鍵を取らず、申込行・外部申込者・申込者数を別々に書き、数え直しのたびに関係表を読み直していた。
// 追加・ゲスト追加・取消を、読むのは 1 回、申込（と外部申込者）・申込者数・操作記録を 1 回の一括書き込みにする。
// 同じ操作ID の 2 回目は書かずに前の結果を返す。断るとき（重複・見つからない）は以前と同じ { error } を返す。



// 外部申込者をメールアドレスで探し、いれば空欄だけ埋め、いなければ作る（書き込み計画に予約するだけ）。
// メールアドレスが空なら必ず新しく作る（resolveOrCreateExternalApplicant_ と同じ規則）。登録済みの値は上書きしない

/**
 * 管理者による申込者の手動追加（会員・職員）。
 * payload: { trainingId, memberId? | staffId?, memo?, operationId }
 */


/**
 * 管理者によるゲスト（非会員）申込追加。外部申込者と申込を 1 回の一括書き込みで作る。
 * payload: { trainingId, guest: { name, kana?, email?, phone?, officeName? }, memo?, operationId }
 */


/**
 * 管理者による申込キャンセル。物理削除はせず、申込状態=CANCELED + 取消日時 を記録。
 * 2026-12-19: 申込中のものだけ取り消す（以前は取消済みでも取消日時を書き換え、備考に重ねて書いていた）
 */


/**
 * 申込レコードの編集（事務局メモのみ変更可能 - データ整合性のため）。
 */

/**
 * 研修の集計指標を返す（残席・区分内訳・出欠率・事業所別）。
 */

/**
 * 会員ごとの受講履歴を返す。
 * payload: { memberId? | staffId? | externalId? }
 */

// gas-src/41_training_files.gs — 研修の案内状ファイル・サムネイル。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

/**
 * 研修案内状ファイル（base64）をGoogle Driveにアップロードし、共有URLを返す。
 * PDFの場合はGoogleが自動生成するサムネイルを取得して永続保存し thumbnailUrl も返す。
 * payload: { base64: string, filename: string, mimeType: string }
 */
/**
 * 研修ファイル用フォルダを取得する（T_システム設定の TRAINING_FILE_FOLDER_ID）。
 * 2026-11-12 docs/324 ②（operator 指示「作らない様にして」）: **開けない・未設定のときは作らずに止める**（fail-closed）。
 *   以前は開けないと黙ってマイドライブ直下に「研修案内状」を作り、ID をスクリプトプロパティにだけ控えていた。
 *   設定へ書き戻さないので 10 分ごとの processPendingThumbnails が毎回作り、2026-11 に空フォルダが大量にできた。
 * 2026-11-29 docs/337: 保存先は公開用の共有ドライブの標準の場所。設定の入口は設定画面の
 *   「公開用の共有ドライブに保存先を設定する」（setupTrainingFileFolder_ → ensurePublicAssetFolder_）だけで、
 *   マイドライブには作らない。
 * getFoldersByName() は Drive 全体検索を行うため失敗リスクが高く使用しない。
 */

/**
 * 設定画面の「公開用の共有ドライブに保存先を設定する」（研修案内状）。管理 action setupTrainingFileFolder。
 * 公開用の共有ドライブの 協議会基幹システム/<本番|ステージング>/研修案内状 を探し（無い段は作り）、設定へ保存する。
 */


/**
 * v350: 単一研修のサムネイル PNG を再生成する admin action。
 * 編集モーダルの「サムネイル再生成」ボタンから呼ぶ。
 * payload: { trainingId }
 * 返り値: { trainingId, thumbnailUrl, thumbnailGenerationStatus, reason? }
 */


/**
 * v350: processPendingThumbnails を 10 分ごとに走らせるトリガーを登録する。
 * 既存の同名トリガーを削除して再登録（冪等）。
 * admin の Apps Script editor から 1 回手動実行する想定。
 */

/**
 * v349: 既存 PDF (Drive 上の fileId) から 1 ページ目のサムネイル PNG を生成し、
 * 同フォルダに ANYONE_WITH_LINK の PNG ファイルとして保存して URL を返す。
 *
 * 流れ:
 *   1. Drive REST API v3 files.get?fields=thumbnailLink を Bearer 付きで呼び、
 *      Drive が裏で生成した lh3.googleusercontent.com の URL を取得。
 *      生成が間に合わない場合があるため最大 3 回まで sleep ＋ retry。
 *   2. thumbnailLink の =s220 を =w800 に置換して解像度を引き上げ、Bearer 付きで
 *      fetch して PNG bytes を取得。
 *   3. PNG を専用ファイル名で同フォルダに createFile + ANYONE_WITH_LINK 共有。
 *   4. 永続化した PNG の getUrl() を返却。
 *
 * 失敗時は空文字を返す（呼び出し側で UI fallback を出す）。
 *
 * Ref: Tanaike, 2023 ("Converting All Pages in PDF File to PNG Images using Google
 *      Apps Script") — multi-page splitting 部分は不要なので簡素化した形を採用。
 */

/**
 * v349: URL から fileId を抽出して Drive 上のファイルを trashed にする。
 * 想定: 研修案内 PDF / サムネイル PNG の差し替え時に旧ファイルを GC する。
 * fileId が抽出できない / 既に trashed / 権限不足 等は黙って無視する。
 */
/**
 * v349 backfill: 既存研修のサムネイル PNG を一括生成する MASTER 専用ツール。
 * clasp run regenerateAllThumbnails --params '[{ ... }]' から呼ぶ。
 *
 * payload:
 *   - trainingId?: string  特定の研修だけ対象。未指定で全件
 *   - force?: boolean      既にサムネイル URL がある研修も上書きする
 *   - dryRun?: boolean     生成は行わず対象数だけ報告
 *
 * 返却: { dryRun, processed, succeeded, skipped, failed: [{id,name,reason}] }
 *
 * セキュリティ: clasp run は OAuth 認証済の deployer (k.noguchi@hcm-n.org) として
 * 実行されるため、ここでは MASTER 確認を行わない。Apps Script editor から
 * 誤って呼ばれても damage は「サムネイル再生成」だけで非破壊。元 PDF が現 deployer
 * から不可視 (Drive REST 404) のものはスキップして失敗扱い + 理由をログへ。
 */

// 研修の案内状サムネイルURL と更新日時を、鍵の中で読み直してから 1 回の一括書き込みで書く（記録なし・1 行の上書き）。
// 戻り: 'APPLIED' / 'NOT_APPLIED' / 'UNKNOWN' / 'NOT_FOUND'（研修が無い・削除された）。列の欠け・ID の重複は止めて知らせる



// v345: Google Drive ファイルのサムネイルを base64 data URL で返す。
//
// 真因の経緯:
//   - v272 で DriveApp.getFileById(id).getThumbnail() を使用していたが、これは
//     PDF に対し常に null を返す Apps Script の既知制約があり、PDF サムネイルが
//     一切表示できない状態だった（issuetracker / forums 多数）。
//   - v345 で Google Drive の公開 thumbnail endpoint
//     `https://drive.google.com/thumbnail?id=<id>&sz=w400` を UrlFetchApp で取得し、
//     bytes を base64 へ変換するアプローチへ切替。Drive の thumbnail CDN が PDF→
//     画像変換を裏で実行するため、PDF にもサムネイルが返る。
//   - <img src> 直接参照では rate limit / 多枚問題が起きるが、サーバー側で取得して
//     base64 化すればクライアントは data: URL を読むだけなので回避できる。
//   - ANYONE_WITH_LINK 共有ファイルは無認証 UrlFetchApp で取得可能（member split は
//     drive scope 無しだが script.external_request はあるため動作する）。
//   - CacheService で 1 時間キャッシュ（item size limit 100KB を考慮し、超える
//     payload はキャッシュをスキップ）。
/**
 * v349: 引数で渡される URL は「PDF の URL」ではなく **「事前生成済み PNG サムネイル」
 * の Drive URL** である前提（uploadTrainingFile_ が生成して T_研修.案内状サムネイルURL
 * に保存している）。実行ユーザー所有の PNG なので DriveApp.getBlob() で確実に取れる。
 *
 * v358: payload.size でリサイズ指示を受け付ける。
 *   - 未指定 / 0: 既存の DriveApp.getBlob() (元 PNG をそのまま返却、低解像度サムネ用)
 *   - 数値 (例: 2000): Drive thumbnailLink を w<N> で再取得して高解像度 PNG を返す
 *     （lightbox 拡大表示用）
 *
 * 想定外（fileId 抽出不可 / 取得例外 / image 以外）の場合は SVG プレースホルダを返却し、
 * 画面が空にならないようにする。
 */
function getFileThumbnail_(payload) {
  var fileUrl = String((payload && payload.fileUrl) || '').trim();
  if (!fileUrl) return { thumbnail: null };
  var requestedSize = Number((payload && payload.size) || 0);

  var fileId = extractDriveFileId_(fileUrl);
  if (!fileId) {
    Logger.log('getFileThumbnail_: cannot extract fileId from url=' + fileUrl);
    return { thumbnail: makePdfSvgPlaceholder_('PDF') };
  }
  if (!isTrainingGuideDriveFileAllowed_(fileId)) {
    Logger.log('getFileThumbnail_: denied non-training fileId=' + fileId);
    return { thumbnail: makePdfSvgPlaceholder_('PDF') };
  }

  var cache = CacheService.getScriptCache();
  var cacheKey = 'thumb_v358_' + fileId + '_s' + (requestedSize || 0);
  try {
    var cached = cache.get(cacheKey);
    if (cached) return { thumbnail: cached };
  } catch (e1) {}

  // v358: 大きいサイズ要求時は thumbnailLink (lh3.googleusercontent.com) を再取得
  if (requestedSize > 0) {
    try {
      var authHeaders = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
      var metaUrl = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) +
        '?fields=thumbnailLink,mimeType,name&supportsAllDrives=true';
      var metaResp = UrlFetchApp.fetch(metaUrl, { muteHttpExceptions: true, headers: authHeaders });
      if (metaResp.getResponseCode() === 200) {
        var meta = JSON.parse(metaResp.getContentText());
        if (meta && meta.thumbnailLink) {
          var sizedLink = meta.thumbnailLink
            .replace(/=s\d+(-.+)?$/, '=w' + requestedSize)
            .replace(/=s\d+$/, '=w' + requestedSize)
            .replace(/=w\d+(-.+)?$/, '=w' + requestedSize);
          var imgResp = UrlFetchApp.fetch(sizedLink, {
            muteHttpExceptions: true,
            followRedirects: true,
            headers: authHeaders,
          });
          if (imgResp.getResponseCode() === 200) {
            var hrBlob = imgResp.getBlob();
            var hrCt = hrBlob.getContentType() || 'image/png';
            if (hrCt.indexOf('image/') === 0) {
              var hrDataUrl = 'data:' + hrCt + ';base64,' + Utilities.base64Encode(hrBlob.getBytes());
              if (hrDataUrl.length < 95 * 1024) {
                try { cache.put(cacheKey, hrDataUrl, 3600); } catch (e2) {}
              }
              return { thumbnail: hrDataUrl };
            }
          } else {
            Logger.log('getFileThumbnail_ high-res link fetch code=' + imgResp.getResponseCode());
          }
        }
      } else {
        Logger.log('getFileThumbnail_ high-res files.get code=' + metaResp.getResponseCode());
      }
      // 高解像度取得が何らかで失敗した場合は通常 PNG 取得経路へ fallback
    } catch (eHr) {
      Logger.log('getFileThumbnail_ high-res error: ' + eHr.message);
    }
  }

  return { thumbnail: readStoredThumbnailDataUrl_(fileId) };
}

function readStoredThumbnailDataUrl_(fileId) {
  // 保存済みのサムネイル PNG（T_研修.案内状サムネイルURL）を data URL で返す。1 時間のキャッシュつき。
  // 1 枚ずつの取得と、公開の一覧のまとめ取りが共有する（キャッシュのキーも同じ。説明は関数の中に置く: 外のコメントは別の split に残る）。
  // 呼び出し側で、そのファイルを出してよいか（研修に登録済みか）を確かめてから呼ぶこと。
  var cache = null;
  var cacheKey = 'thumb_v358_' + fileId + '_s0';
  try {
    cache = CacheService.getScriptCache();
    var cached = cache.get(cacheKey);
    if (cached) return cached;
  } catch (e1) {}
  try {
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    var contentType = blob.getContentType() || '';
    if (contentType.indexOf('image/') !== 0) {
      // 受け取ったのが PNG ではなく PDF だった等の異常系
      Logger.log('readStoredThumbnailDataUrl_: not an image fileId=' + fileId + ' ct=' + contentType);
      return makePdfSvgPlaceholder_(file.getName());
    }
    var dataUrl = 'data:' + contentType + ';base64,' + Utilities.base64Encode(blob.getBytes());
    if (cache && dataUrl.length < 95 * 1024) {
      try { cache.put(cacheKey, dataUrl, 3600); } catch (e2) {}
    }
    return dataUrl;
  } catch (e) {
    Logger.log('readStoredThumbnailDataUrl_: error fileId=' + fileId + ' msg=' + (e && e.message ? e.message : e));
    return makePdfSvgPlaceholder_('PDF');
  }
}

// Drive の URL からファイル ID を取り出す処理の単一情報源 src/shared/driveFile.mjs::extractDriveFileId を
// build（injectDriveFilePlaceholders）が下記マーカー間へ extractDriveFileId_ として注入する（2026-11-29 docs/337 §3.5）。
// 受け付ける形は v358 のこの場所の実装と同じ（/file/d/<id>・/d/<id>・?id=・&id=・ID だけ・URL エンコード）。
// __DRIVE_FILE_BUILD_INJECT_START__
function extractDriveFileId_(url) {
  if (url === null || url === undefined || url === '') return null;
  var decoded;
  try { decoded = decodeURIComponent(String(url)); } catch (e) { decoded = String(url); }

  function isIdChar(c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_';
  }
  function idAt(from) {
    var end = from;
    while (end < decoded.length && isIdChar(decoded.charAt(end))) end += 1;
    return decoded.slice(from, end);
  }
  // marker の後ろに 20 文字以上の ID が続く最初の位置。queryOnly なら直前が ? か & のときだけ（?id= ／ &id=）
  function afterMarker(marker, queryOnly) {
    var at = decoded.indexOf(marker);
    while (at !== -1) {
      var before = at > 0 ? decoded.charAt(at - 1) : '';
      if (!queryOnly || before === '?' || before === '&') {
        var id = idAt(at + marker.length);
        if (id.length >= 20) return id;
      }
      at = decoded.indexOf(marker, at + 1);
    }
    return null;
  }

  var found = afterMarker('/file/d/', false) || afterMarker('/d/', false) || afterMarker('id=', true);
  if (found) return found;
  if (decoded.length >= 28 && decoded.length <= 44 && idAt(0).length === decoded.length) return decoded;
  return null;
}
// __DRIVE_FILE_BUILD_INJECT_END__

/**
 * Drive proxy の公開面を T_研修 に登録済みの案内 PDF / 生成済みサムネイルだけへ制限する。
 * WebApp は USER_DEPLOYING 権限で Drive を読むため、任意 fileId proxy にならないよう fail-closed。
 */
function isTrainingGuideDriveFileAllowed_(fileId) {
  var targetId = String(fileId || '').trim();
  if (!targetId) return false;
  try {
    var ss = getOrCreateDatabase_();
    var rows = getRowsAsObjects_(ss, 'T_研修');
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (toBoolean_(row['削除フラグ'])) continue;
      if (APP_SECURITY_BOUNDARY === 'public' && !computeTrainingAvailability_(row).isApplicationOpen) continue;
      var pdfId = extractDriveFileId_(row['案内状URL']);
      if (pdfId && pdfId === targetId) return true;
      var thumbId = extractDriveFileId_(row['案内状サムネイルURL']);
      if (thumbId && thumbId === targetId) return true;
    }
  } catch (e) {
    Logger.log('isTrainingGuideDriveFileAllowed_: fail-closed error=' + (e && e.message ? e.message : String(e)));
  }
  return false;
}

/**
 * v357: Drive 上の PDF 本体の bytes を base64 で返す。lightbox 内 iframe で
 * ブラウザ内蔵 PDF viewer に表示する用途。
 *
 * 背景: Drive の /file/d/<id>/preview を直接 iframe で埋め込むと、Drive が
 * CSP `frame-ancestors https://drive.google.com` を返すため外部からの埋め込み
 * が CSP 違反でブロックされる (2024 以降の Google セキュリティ強化)。
 * GAS server で PDF bytes を取得して base64 で返し、client で blob URL を
 * 作って iframe に渡せば CSP の制約を受けない。
 *
 * 制限: 大きい PDF を毎回 client へ送るとレスポンス時間が伸びるため、
 * 10MB 超のファイルは error code で返して client に「別タブで開く」案内へ
 * 切り替えてもらう。
 */

function makePdfSvgPlaceholder_(name) {
  var safe = String(name || 'PDF')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .substring(0, 60);
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">' +
    '<rect width="320" height="180" fill="#f1f5f9"/>' +
    '<text x="160" y="80" text-anchor="middle" font-family="sans-serif" font-size="42" fill="#94a3b8">PDF</text>' +
    '<text x="160" y="130" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#475569">' + safe + '</text>' +
    '</svg>';
  return 'data:image/svg+xml;base64,' + Utilities.base64Encode(Utilities.newBlob(svg, 'image/svg+xml').getBytes());
}
// gas-src/50_public_portal.gs — 公開ポータル（設定・研修・本人確認・変更申請の受付）。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

var PUBLIC_PORTAL_DEFAULTS = {
  // 2026-10-02: プライバシーポリシーの掲載先。**既定は空**にする。
  // URL は外部サイト（Google Sites）にあり移動しうるので、コードではなくデータで持つ。
  // 空のときは画面にリンクを出さない（押せるのにどこへも飛ばない状態を作らない）。
  // 定款の掲載先が変わってリンクが古くなった件（T_規程 REG-005）と同じ轍を踏まないため。
  privacyPolicyUrl: '',
  heroBadgeEnabled: false,
  heroBadgeLabel: 'お申込みポータル',
  heroTitle: '研修申込・申込取消・新規入会申込を受け付けています',
  heroDescriptionEnabled: false,
  heroDescription: 'ご希望の手続きを選択し、そのまま申込画面へ進んでください。',
  membershipBadgeEnabled: true,
  membershipBadgeLabel: '入会申込',
  membershipTitleEnabled: true,
  membershipTitle: '新規入会を申し込む',
  membershipDescriptionEnabled: true,
  membershipDescription: '個人会員・事業所会員・賛助会員の入会申込を受け付けています。',
  membershipCtaLabel: '入会申込へ進む',
  completionGuidanceVisible: true,
  completionGuidanceBodyWhenCredentialSent: [
    '申込内容を事務局で確認し、承認後にログイン情報をご登録のメールアドレスへお送りします。',
    '年会費や振込先などのご案内は、登録メールアドレスをご確認ください。',
    '追加確認が必要な場合のみ、事務局からご連絡します。'
  ].join('\n'),
  completionGuidanceBodyWhenCredentialNotSent: [
    'ログイン情報メールは現在送信していません。会員ページの公開準備後にご案内します。',
    '年会費や振込先などのご案内は、登録メールアドレスをご確認ください。',
    '追加確認が必要な場合のみ、事務局からご連絡します。'
  ].join('\n'),
  completionLoginInfoBlockVisible: true,
  completionLoginInfoVisible: true,
  completionLoginInfoBodyWhenCredentialSent: 'ログイン情報は画面に表示していません。登録済みのメールをご確認ください。',
  completionLoginInfoBodyWhenCredentialNotSent: 'ログイン情報メールは現在送信していません。公開準備後にご案内します。',
  completionNoCredentialNotice: 'ログイン情報メールは現在送信していません。会員ページの公開準備後にご案内します。',
  completionCredentialNotice: '申込内容を事務局で確認し、承認後にログイン情報をご登録のメールアドレスへお送りします。',
  trainingBadgeEnabled: true,
  trainingBadgeLabel: '研修申込',
  trainingTitleEnabled: true,
  trainingTitle: '研修を申し込む',
  trainingDescriptionEnabled: true,
  trainingDescription: '受付中の研修一覧を確認し、そのまま申込できます。申込後の取消も研修ページから行えます。',
  trainingCtaLabel: '進む',
  memberUpdateMenuEnabled: true,
  memberUpdateBadgeEnabled: true,
  memberUpdateBadgeLabel: '登録情報変更',
  memberUpdateTitleEnabled: true,
  memberUpdateTitle: '会員登録情報を変更する',
  memberUpdateDescriptionEnabled: true,
  memberUpdateDescription: '住所・電話番号・メールアドレスなど、ご登録情報の変更を申し込めます。会員種別ごとに、氏名または事業所名と、番号または電話番号でご本人確認を行います。',
  memberUpdateCtaLabel: '変更手続きへ進む',
  withdrawalMenuEnabled: true,
  withdrawalBadgeEnabled: true,
  withdrawalBadgeLabel: '退会',
  withdrawalTitleEnabled: true,
  withdrawalTitle: '退会を申し込む',
  withdrawalDescriptionEnabled: true,
  withdrawalDescription: '退会申請を行います。年度末退会または即時退会を選択できます。会員種別ごとに、氏名または事業所名と、番号または電話番号でご本人確認を行います。',
  withdrawalCtaLabel: '退会手続きへ進む',
};
// 2026-10-25 docs/313: 上の文面は初期データ（新しく DB を作るとき・移し替え）にだけ使う。読むときに補わない。

// 2026-10-25 docs/313: 案内文（長い文章）は T_画面文テンプレート から選ぶ。設定には選んだ定型文の ID だけを持つ。
// legacyKey は v376.134 までの本文の設定キー。移し替えの元にだけ使い、書き換えない（前の版へ戻したとき、旧いコードが本文として読む）。
// legacyNoticeKey は、旧い本文が空のときの補完に使っていた 1 行目（設定画面には出ていなかった）。
var SCREEN_TEXT_TEMPLATE_PURPOSES_ = [
  { code: 'COMPLETION_GUIDANCE_SENT', label: '今後のご案内（ログイン情報メールを送る設定のとき）',
    settingKey: 'PUBLIC_PORTAL_COMPLETION_GUIDANCE_TEMPLATE_ID_WHEN_CREDENTIAL_SENT',
    requestKey: 'publicPortalCompletionGuidanceTemplateIdWhenCredentialSent',
    bodyField: 'publicPortalCompletionGuidanceBodyWhenCredentialSent', publicField: 'completionGuidanceBodyWhenCredentialSent',
    legacyKey: 'PUBLIC_PORTAL_COMPLETION_GUIDANCE_BODY_WHEN_CREDENTIAL_SENT',
    legacyNoticeKey: 'PUBLIC_PORTAL_COMPLETION_CREDENTIAL_NOTICE', defaultKey: 'completionGuidanceBodyWhenCredentialSent' },
  { code: 'COMPLETION_GUIDANCE_NOT_SENT', label: '今後のご案内（ログイン情報メールを送らない設定のとき）',
    settingKey: 'PUBLIC_PORTAL_COMPLETION_GUIDANCE_TEMPLATE_ID_WHEN_CREDENTIAL_NOT_SENT',
    requestKey: 'publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSent',
    bodyField: 'publicPortalCompletionGuidanceBodyWhenCredentialNotSent', publicField: 'completionGuidanceBodyWhenCredentialNotSent',
    legacyKey: 'PUBLIC_PORTAL_COMPLETION_GUIDANCE_BODY_WHEN_CREDENTIAL_NOT_SENT',
    legacyNoticeKey: 'PUBLIC_PORTAL_COMPLETION_NO_CREDENTIAL_NOTICE', defaultKey: 'completionGuidanceBodyWhenCredentialNotSent' },
  { code: 'COMPLETION_LOGIN_INFO_SENT', label: 'ログイン情報の補足（ログイン情報メールを送る設定のとき）',
    settingKey: 'PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_TEMPLATE_ID_WHEN_CREDENTIAL_SENT',
    requestKey: 'publicPortalCompletionLoginInfoTemplateIdWhenCredentialSent',
    bodyField: 'publicPortalCompletionLoginInfoBodyWhenCredentialSent', publicField: 'completionLoginInfoBodyWhenCredentialSent',
    legacyKey: 'PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_BODY_WHEN_CREDENTIAL_SENT',
    legacyNoticeKey: '', defaultKey: 'completionLoginInfoBodyWhenCredentialSent' },
  { code: 'COMPLETION_LOGIN_INFO_NOT_SENT', label: 'ログイン情報の補足（ログイン情報メールを送らない設定のとき）',
    settingKey: 'PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_TEMPLATE_ID_WHEN_CREDENTIAL_NOT_SENT',
    requestKey: 'publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSent',
    bodyField: 'publicPortalCompletionLoginInfoBodyWhenCredentialNotSent', publicField: 'completionLoginInfoBodyWhenCredentialNotSent',
    legacyKey: 'PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_BODY_WHEN_CREDENTIAL_NOT_SENT',
    legacyNoticeKey: '', defaultKey: 'completionLoginInfoBodyWhenCredentialNotSent' },
];

// 2026-10-25 docs/313: 見出し・説明・ボタン名。空欄では保存できない（読むときに補わない）。
// toggle は「表示する」の切り替えがあるか（トップの見出しとボタン名には無い）。description は設定の行の説明。
var PUBLIC_PORTAL_REQUIRED_TEXTS_ = [
  { key: 'PUBLIC_PORTAL_HERO_BADGE_LABEL', requestKey: 'publicPortalHeroBadgeLabel', defaultKey: 'heroBadgeLabel', label: 'トップの補助ラベル', toggle: true, description: '公開ポータル：トップ補助ラベル文言' },
  { key: 'PUBLIC_PORTAL_HERO_TITLE', requestKey: 'publicPortalHeroTitle', defaultKey: 'heroTitle', label: 'トップの見出し', toggle: false, description: '公開ポータル：トップ見出し' },
  { key: 'PUBLIC_PORTAL_HERO_DESCRIPTION', requestKey: 'publicPortalHeroDescription', defaultKey: 'heroDescription', label: 'トップの説明文', toggle: true, description: '公開ポータル：トップ説明文' },
  { key: 'PUBLIC_PORTAL_MEMBERSHIP_BADGE_LABEL', requestKey: 'publicPortalMembershipBadgeLabel', defaultKey: 'membershipBadgeLabel', label: '入会カードの補助ラベル', toggle: true, description: '公開ポータル：入会カード補助ラベル文言' },
  { key: 'PUBLIC_PORTAL_MEMBERSHIP_TITLE', requestKey: 'publicPortalMembershipTitle', defaultKey: 'membershipTitle', label: '入会カードの見出し', toggle: true, description: '公開ポータル：入会カード見出し' },
  { key: 'PUBLIC_PORTAL_MEMBERSHIP_DESCRIPTION', requestKey: 'publicPortalMembershipDescription', defaultKey: 'membershipDescription', label: '入会カードの説明文', toggle: true, description: '公開ポータル：入会カード説明文' },
  { key: 'PUBLIC_PORTAL_MEMBERSHIP_CTA_LABEL', requestKey: 'publicPortalMembershipCtaLabel', defaultKey: 'membershipCtaLabel', label: '入会カードのボタン名', toggle: false, description: '公開ポータル：入会カードボタン文言' },
  { key: 'PUBLIC_PORTAL_TRAINING_BADGE_LABEL', requestKey: 'publicPortalTrainingBadgeLabel', defaultKey: 'trainingBadgeLabel', label: '研修カードの補助ラベル', toggle: true, description: '公開ポータル：研修カード補助ラベル文言' },
  { key: 'PUBLIC_PORTAL_TRAINING_TITLE', requestKey: 'publicPortalTrainingTitle', defaultKey: 'trainingTitle', label: '研修カードの見出し', toggle: true, description: '公開ポータル：研修カード見出し' },
  { key: 'PUBLIC_PORTAL_TRAINING_DESCRIPTION', requestKey: 'publicPortalTrainingDescription', defaultKey: 'trainingDescription', label: '研修カードの説明文', toggle: true, description: '公開ポータル：研修カード説明文' },
  { key: 'PUBLIC_PORTAL_TRAINING_CTA_LABEL', requestKey: 'publicPortalTrainingCtaLabel', defaultKey: 'trainingCtaLabel', label: '研修カードのボタン名', toggle: false, description: '公開ポータル：研修カードボタン文言' },
  { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_BADGE_LABEL', requestKey: 'publicPortalMemberUpdateBadgeLabel', defaultKey: 'memberUpdateBadgeLabel', label: '登録情報変更カードの補助ラベル', toggle: true, description: '公開ポータル：登録情報変更カード補助ラベル文言' },
  { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_TITLE', requestKey: 'publicPortalMemberUpdateTitle', defaultKey: 'memberUpdateTitle', label: '登録情報変更カードの見出し', toggle: true, description: '公開ポータル：登録情報変更カード見出し' },
  { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_DESCRIPTION', requestKey: 'publicPortalMemberUpdateDescription', defaultKey: 'memberUpdateDescription', label: '登録情報変更カードの説明文', toggle: true, description: '公開ポータル：登録情報変更カード説明文' },
  { key: 'PUBLIC_PORTAL_MEMBER_UPDATE_CTA_LABEL', requestKey: 'publicPortalMemberUpdateCtaLabel', defaultKey: 'memberUpdateCtaLabel', label: '登録情報変更カードのボタン名', toggle: false, description: '公開ポータル：登録情報変更カードボタン文言' },
  { key: 'PUBLIC_PORTAL_WITHDRAWAL_BADGE_LABEL', requestKey: 'publicPortalWithdrawalBadgeLabel', defaultKey: 'withdrawalBadgeLabel', label: '退会カードの補助ラベル', toggle: true, description: '公開ポータル：退会カード補助ラベル文言' },
  { key: 'PUBLIC_PORTAL_WITHDRAWAL_TITLE', requestKey: 'publicPortalWithdrawalTitle', defaultKey: 'withdrawalTitle', label: '退会カードの見出し', toggle: true, description: '公開ポータル：退会カード見出し' },
  { key: 'PUBLIC_PORTAL_WITHDRAWAL_DESCRIPTION', requestKey: 'publicPortalWithdrawalDescription', defaultKey: 'withdrawalDescription', label: '退会カードの説明文', toggle: true, description: '公開ポータル：退会カード説明文' },
  { key: 'PUBLIC_PORTAL_WITHDRAWAL_CTA_LABEL', requestKey: 'publicPortalWithdrawalCtaLabel', defaultKey: 'withdrawalCtaLabel', label: '退会カードのボタン名', toggle: false, description: '公開ポータル：退会カードボタン文言' },
];

// 設定の保存: 送られてきた見出しなどを確かめて、保存する行にする。空欄はまとめて 1 回で知らせる（1 項目ずつ直させない）。


// v376.134 までの読み方そのまま（移し替えの元）。本文が空なら、旧い 1 行目＋2 行の組み立て、または既定の文面。
function legacyScreenTextBody_(map, purpose) {
  var raw = String(map[purpose.legacyKey] || '');
  if (raw.trim()) return raw;
  if (purpose.legacyNoticeKey) {
    var noticeDefault = purpose.code === 'COMPLETION_GUIDANCE_SENT'
      ? PUBLIC_PORTAL_DEFAULTS.completionCredentialNotice : PUBLIC_PORTAL_DEFAULTS.completionNoCredentialNotice;
    var notice = String(map[purpose.legacyNoticeKey] || '').trim() || noticeDefault;
    return [notice, '年会費や振込先などのご案内は、登録メールアドレスをご確認ください。', '追加確認が必要な場合のみ、事務局からご連絡します。'].join('\n');
  }
  return PUBLIC_PORTAL_DEFAULTS[purpose.defaultKey];
}

function screenTextTemplateRowToObject_(row) {
  return {
    id: String(row['テンプレートID'] || ''),
    purpose: String(row['用途コード'] || ''),
    name: String(row['名前'] || ''),
    body: String(row['本文'] || ''),
    sortOrder: Number(row['表示順'] || 0),
    updatedAt: String(row['更新日時'] || ''),
  };
}

function listScreenTextTemplates_(ss) {
  if (!ss.getSheetByName('T_画面文テンプレート')) return [];
  return getRowsAsObjects_(ss, 'T_画面文テンプレート')
    .filter(function(row) { return String(row['テンプレートID'] || '') && !toBoolean_(row['削除フラグ']); })
    .map(screenTextTemplateRowToObject_)
    .sort(function(a, b) { return a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1); });
}

// 設定の ID から本文を引く。見つからなければ空（補わない）。warnings は管理画面に出す。

// スキーマ整備（critical）: 定型文が無い用途に今の表示と同じ文面を 1 件作って選ぶ。見出しの空欄を今の表示で埋める。
// 2 回流しても増えない。
function seedScreenTextTemplates_(ss) {
  var sheet = ss.getSheetByName('T_画面文テンプレート');
  if (!sheet) return;
  var map = getSystemSettingMap_(ss);
  var templates = listScreenTextTemplates_(ss);
  var now = new Date().toISOString();
  var appended = [];
  var updates = [];
  SCREEN_TEXT_TEMPLATE_PURPOSES_.forEach(function(p) {
    var own = templates.filter(function(t) { return t.purpose === p.code; });
    var selected = String(map[p.settingKey] || '');
    if (own.length === 0) {
      var id = 'STT-' + Utilities.getUuid().substring(0, 8);
      appended.push({ 'テンプレートID': id, '用途コード': p.code, '名前': '移行時の文面', '本文': legacyScreenTextBody_(map, p),
        '表示順': 1, '作成日時': now, '更新日時': now, '削除フラグ': false });
      // 定型文が 1 件も無いのに ID が入っているのは、前の版へ戻したとき（旧い整備が定義に無いシートを消す）。
      // その ID はもう無いので、作った 1 件に必ず付け替える（付け替えないと案内文が空になる）。
      updates.push({ key: p.settingKey, value: id, description: '公開ポータル：入会完了画面・' + p.label + 'に使う定型文（T_画面文テンプレート）' });
    } else if (!selected) {
      updates.push({ key: p.settingKey, value: own[0].id, description: '公開ポータル：入会完了画面・' + p.label + 'に使う定型文（T_画面文テンプレート）' });
    }
  });
  PUBLIC_PORTAL_REQUIRED_TEXTS_.forEach(function(item) {
    if (String(map[item.key] || '').trim()) return;
    updates.push({ key: item.key, value: PUBLIC_PORTAL_DEFAULTS[item.defaultKey], description: item.description });
  });
  if (appended.length) appendRowsByHeaders_(ss, 'T_画面文テンプレート', appended);
  if (updates.length) batchUpsertSystemSettings_(ss, updates);
  invalidateSettingsCache_(); // docs/330 §4.2: 書いた後に設定のキャッシュを捨てる
}

// 書く計画に使った表から、書いた後の定型文の一覧を作る（一括書き込みの後に読み直すと古い内容が返る・TRD §3.3 W2）。
// 並びと絞り込みは一覧の読み（listScreenTextTemplates_）と同じ

// 2026-12-20 docs/340 §14: 鍵の中で読む → 確かめる → 1 回の一括書き込み。新規（サーバーが採番して行を足す）は操作ID 必須、
// 編集は 1 行の上書きなので対象外（データ・IF §15.11）。設定のキャッシュの消去は書けた後・鍵の外（W5）

// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須（データ・IF §15.11）。確かめてから書くまでを鍵の中で 1 回の一括書き込み

// 設定の保存で、選んだ定型文の ID を確かめる（存在する・削除済みでない・同じ用途）

// 2026-10-13: 公開ポータルの受付メニュー（研修・入会・登録情報変更・退会）が有効か。
// 以前は設定で「受付停止」にしても画面がメニューを隠すだけで、サーバは受け付け続けていた。
// 既定値は画面の表示（PUBLIC_PORTAL_DEFAULTS / 未設定は表示）と同じ。
// 2026-10-13: 公開の受付（研修申込・入会申込・変更申請）の回数制限。以前は無く、
// ①申込済みかどうかを総当たりで確かめられる ②架空の申込で定員を埋められる
// ③任意の宛先へ受付メールを送らせ、1 日の送信上限を使い切ってシステム全体のメールを止められた。
// GAS では送信元 IP が取れないので、「宛先（メール・会員）ごと」と「全体の 1 時間あたり」の 2 段で抑える。
// kind: 'TRAINING' / 'APPLICATION' / 'CHANGE_REQUEST'。key: メールアドレスや会員ID。


// ─── 公開ポータル API ─────────────────────────────────────────────────────────

// v210: 公開ポータルの表示設定（認証不要・公開API）










var PUBLIC_BOOT_FORMAT_ = 1;



var PUBLIC_THUMBNAIL_BATCH_MAX_COUNT_ = 20;
var PUBLIC_THUMBNAIL_BATCH_MAX_CHARS_ = 4 * 1024 * 1024;


// 研修の申込方法: 'none'（申込URL トグル無効＝閲覧のみ）/ 'external'（URL あり）/ 'internal'（URL 空）。
// 画面の resolveApplyCta（src/shared/trainingOptions.ts）と同じ規則。項目設定JSON が読めなければ既定（有効）。

// 2026-10-18 BR-21: 公開ポータルの研修申込で介護支援専門員番号を尋ねるか。
// 項目設定JSON の askMemberNumber が真偽で入っていればそれに従う。入っていない（この設定より前の研修）ときは
// 費用から決める: 金額が 2 通り以上ある＝会員と非会員で違う研修だけ尋ねる。
// 画面はこの関数の結果（API の askMemberNumber）を受け取るだけで、自分では判定しない。
function resolveTrainingAsksMemberNumber_(trainingRow) {
  try {
    var opts = JSON.parse(String((trainingRow && trainingRow['項目設定JSON']) || '') || '{}');
    if (opts && typeof opts.askMemberNumber === 'boolean') return opts.askMemberNumber;
    // 研修費用を「無効」にした研修は参加費無料として案内している（会員と非会員の違いが無い）
    if (opts && opts.fieldConfig && opts.fieldConfig.fees === false) return false;
  } catch (e) { /* 壊れた JSON は費用から決める */ }
  var fees = [];
  try { fees = JSON.parse(String((trainingRow && trainingRow['費用JSON']) || '') || '[]'); } catch (e2) { fees = []; }
  if (!Array.isArray(fees)) return false;
  var amounts = {};
  fees.forEach(function(f) { if (f && f.amount !== undefined && f.amount !== '') amounts[String(Number(f.amount))] = true; });
  return Object.keys(amounts).length >= 2;
}

// 2026-10-18 BR-21: 公開ポータルの研修申込者が会員かどうかを、氏名と介護支援専門員番号で照合する。
// 対象は在籍中の個人会員と、在籍中の事業所会員の在籍職員。賛助会員は含めない（研修申込の可否が U-16 で未確定）。
// 戻り値の code:
//   MEMBER    … 番号と氏名がそろって 1 人に一致した（memberId / staffId を返す）
//   UNMATCHED … 番号は入力されたが一致しない・2 人以上に一致した（非会員として扱う）
//   NONE      … 番号が空白（非会員として扱う）
// 結果はサーバ内部と管理画面でだけ使う。公開ポータルへは返さない（会員かどうかを外から探れないようにする）。



// 受付中を確かめた後の本体（timing は所要時間の記録）


// 申込者に見せる断りの理由（そのまま画面に出す）。それ以外の例外は想定外として上へ投げる

// 読んだ行（snap: 表名 → 行の配列。行の位置 i はシートの i + 2 行目）から、公開の研修申込を書き込み計画に予約する。
// 確かめるのはすべて予約の前（W1）。DB には書かない（書くのは runRecordedOperation_ の一括書き込み）。
// input: { trainingId, name, kana, email, phone, officeName, declaredCm }
// 戻り値: { applyId, externalId, training, applicants }


// 公開の申込の取消を書き込み計画に予約する（確かめるのはすべて予約の前・W1）。snap は planExternalTrainingApplication_ と同じ

// ── v260/v261: 公開ポータル 会員情報変更・退会申請 ────────────────────────────

// 個人会員: 公開ポータル変更申請（管理者承認後に適用）で変更可能なフィールド allowlist
var PUBLIC_INDIVIDUAL_UPDATE_ALLOWLIST_ = [
  'lastName', 'firstName', 'lastKana', 'firstKana',
  'email', 'mobilePhone',
  // 2026-10-01: 勤務先名を追加した。入会申込では必須で取るのに本人からは変更できず、
  // 転職しても「前職の名前 ＋ 現職の住所・電話」という行しか作れなかった。
  // 郵送先区分が勤務先のとき宛名を決めるのはこの項目（docs/spec/02_RD.md §591）なので、
  // 変えられないままだと郵便が前職へ届く。認証には影響しない
  // （個人会員のログインIDは介護支援専門員番号）。
  'officeName',
  'phone', 'fax',
  'officePostCode', 'officePrefecture', 'officeCity', 'officeAddressLine', 'officeAddressLine2',
  'homePostCode', 'homePrefecture', 'homeCity', 'homeAddressLine', 'homeAddressLine2',
  'mailingPreference', 'preferredMailDestination',
  'careManagerNumber',
];

// 勤務先なしを表す予約語と判定。正本の考え方は docs/spec/02_RD.md §479
// 「勤務先名が空または 勤務なし の場合は勤務先なしとして扱う」。
// フロント側の同一実装は src/shared/officeAffiliation.ts にあり、
// npm run test:office-affiliation が両者の一致を検査する。
var NO_OFFICE_AFFILIATION_LABEL_ = '勤務なし';

function isNoOfficeAffiliation_(officeName) {
  var name = String(officeName == null ? '' : officeName).trim();
  return name === '' || name === NO_OFFICE_AFFILIATION_LABEL_;
}

// 2026-10-02: マスタに実在するコードかを確かめる（docs/294 §2-6）。
// シートの入力規則（入力規則定義）は人が手で入力するときしか効かず、
// Apps Script の setValues は素通りする。コード側で突き合わせないと守れない。
// 主キー列はマスタごとに違う（M_出欠状態 は『コード』、M_役職マスタ は『役職コード』）ので
// マスタ定義の先頭列を使う。
function isKnownMasterCode_(ss, masterName, code) {
  var value = String(code == null ? '' : code).trim();
  if (!value) return false;
  var columns = マスタ定義[masterName];
  if (!columns || !columns.length) return false;
  var sheet = ss.getSheetByName(masterName);
  if (!sheet) return false;
  var found = findRowByColumnValue_(sheet, columns[0], value);
  if (!found) return false;
  if (found.columns['削除フラグ'] != null && toBoolean_(found.row[found.columns['削除フラグ']])) return false;
  if (found.columns['有効フラグ'] != null && !toBoolean_(found.row[found.columns['有効フラグ']])) return false;
  return true;
}

// 事業所会員: 公開ポータル変更申請（管理者承認後に適用）で変更可能なフィールド allowlist
var PUBLIC_BUSINESS_UPDATE_ALLOWLIST_ = [
  'officeName',
  'email', 'phone', 'fax',
  'officePostCode', 'officePrefecture', 'officeCity', 'officeAddressLine', 'officeAddressLine2',
  'officeNumber',
];

// 賛助会員: 個人会員と同じ項目から、介護支援専門員番号だけを外す。
// 賛助会員は CM番号を持たない（入会フォームでも個人会員のときしか出さない）ため、
// 変更対象に残すとログインIDを書き換える経路になってしまう。
var PUBLIC_SUPPORT_UPDATE_ALLOWLIST_ = PUBLIC_INDIVIDUAL_UPDATE_ALLOWLIST_.filter(function(k) {
  return k !== 'careManagerNumber';
});

// 種別 → allowlist。三項演算子で分岐を書くと、種別が増えたときに
// 「INDIVIDUAL 以外＝事業所」と解釈されて賛助会員が事業所扱いになる。実際にそうなった。
var PUBLIC_UPDATE_ALLOWLIST_BY_TYPE_ = {
  INDIVIDUAL: PUBLIC_INDIVIDUAL_UPDATE_ALLOWLIST_,
  BUSINESS: PUBLIC_BUSINESS_UPDATE_ALLOWLIST_,
  SUPPORT: PUBLIC_SUPPORT_UPDATE_ALLOWLIST_,
};

// docs/307 F21（2026-10-25）: 承認画面に今の値を並べるための、変更申請の項目 → 列。
// 会員一覧（mapMembersForApi_）の対応と同じであることを test:change-request-current が確かめる。
var PUBLIC_UPDATE_FIELD_COLUMN_ = {
  lastName: '姓', firstName: '名', lastKana: 'セイ', firstKana: 'メイ',
  email: '代表メールアドレス', mobilePhone: '携帯電話番号', officeName: '勤務先名',
  phone: '勤務先電話番号', fax: '勤務先FAX番号',
  officePostCode: '勤務先郵便番号', officePrefecture: '勤務先都道府県', officeCity: '勤務先市区町村',
  officeAddressLine: '勤務先住所', officeAddressLine2: '勤務先住所2',
  homePostCode: '自宅郵便番号', homePrefecture: '自宅都道府県', homeCity: '自宅市区町村',
  homeAddressLine: '自宅住所', homeAddressLine2: '自宅住所2',
  mailingPreference: '発送方法コード', preferredMailDestination: '郵送先区分コード',
  careManagerNumber: '介護支援専門員番号', officeNumber: '事業所番号',
};
var STAFF_UPDATE_FIELD_COLUMN_ = {
  lastName: '姓', firstName: '名', lastKana: 'セイ', firstKana: 'メイ',
  email: 'メールアドレス', careManagerNumber: '介護支援専門員番号',
};

// 未処理の申請が変えようとしている項目の今の値（会員の項目と、職員情報変更の職員ごと）



// v372.4: 介護支援専門員番号バリデーション + 大文字統一
// 厳格: 8 桁の半角数字（公開ポータルでの基本ルール）
// 緩和: 1〜10 桁の半角英数字（admin 例外運用）— 例: 看護師 HN12345678 / 社会福祉士 HS12345678
var CM_NUMBER_STRICT_RE_ = /^\d{8}$/;
var CM_NUMBER_RELAXED_RE_ = /^[A-Za-z0-9]{1,10}$/;
function isValidCmNumberRelaxed_(v) {
  return CM_NUMBER_RELAXED_RE_.test(String(v || '').trim());
}
// DB 保存時の正規化（trim + 大文字化）。空文字は空のまま返す。
function normalizeCmNumberForStorage_(v) {
  var s = String(v || '').trim();
  if (!s) return '';
  return s.toUpperCase();
}
// adminSession から MASTER/ADMIN 権限を判定（CM 番号緩和許可の単一判定箇所）
function isAllowedRelaxedCmNumber_(adminSession) {
  if (!adminSession) return false;
  var perm = String(adminSession.adminPermissionLevel || '').toUpperCase();
  return perm === 'MASTER' || perm === 'ADMIN';
}



// CM番号で個人会員を検索し OTP をメール送信する。
// セキュリティ: CM番号の有無を応答で露出しない（列挙防止）。

// OTP を検証し、成功時に単一使用アクショントークンを発行する。

// ── v264: OTPなし本人確認フロー + 変更申請キュー ─────────────────────────────

// ステートレストークン（HMAC-SHA256署名）: CacheService非依存。
// キーは Script Properties の PUBLIC_TOKEN_SECRET（未設定時はフォールバック値）。


// 電話番号の照合キー。数字だけを見る（ハイフン・空白・全角の揺れを吸収）。
// 全角数字はそのままだと落ちるため、半角へ寄せてから数字以外を捨てる。

// v376.88: 公開ポータルの本人確認で使える照合項目。
//
// 以前は個人 = CM番号、事業所 = 事業所番号 の 1 本だけで、
//   - 賛助会員は鍵が無く、変更・退会のどちらもできなかった（RD §2 は認めている）
//   - 個人会員も CM番号が空の 20 名（187 名中）が通れなかった
// という取りこぼしがあった。実データの充足率を数えたうえで、
// 「氏名（事業所名）＋ 手元にある番号を 1 つ」へ広げる。
//
// 名義の照合は全種別で必須にする。事業所会員はこれまで番号だけで通っていたので、
// この変更で強くなる。

// 名義の一致を見る。表記の揺れ（前後空白・全角空白・大小文字）は吸収するが、
// 文字そのものは変えない。事業所名は空白の入り方が揺れやすいのでこの正規化が要る。

// 本人確認（OTP不要）: 入力情報でDB照合し、成功時にアクショントークンを発行。
// 列挙防止: 照合失敗・未存在ともに同一エラーを返す。
// contactEmail はDB照合に使わず、確認メール送信先として保存する。

// 2026-10-13 operator 判断: 公開ポータルは登録済みの個人情報を一切返さない。
// 以前は在籍職員の一覧（氏名・フリガナ・メール・介護支援専門員番号）と在籍人数を返していた。
// 職員の変更・除籍は、申請者が入力した「今の氏名と介護支援専門員番号」で職員を特定する。

// 入力された氏名と介護支援専門員番号の 3 つがそろって一致する、その事業所の在籍職員を返す。
// 戻り値はサーバ内部でだけ使う。公開ポータルへは「一致したかどうか」以外を返さない。
// 照合規則は申請受付・照合ボタン・承認時で共通（ここが唯一の定義）。

// 職員の照合回数を数える。照合は「その氏名と番号の職員が在籍しているか」を確かめられてしまうので、
// トークンの有効期間（30 分）に 20 回までとする。照合ボタンと申請受付で同じ枠を使う。

// 事業所会員が入力した氏名と介護支援専門員番号で、在籍職員がちょうど 1 人に特定できるかを返す。
// 返すのは matched（真偽）だけ。職員ID・氏名・連絡先などは返さない。

// 変更申請をT_変更申請に書き込む。DBは変更しない。管理者承認後に適用される。
// gas-src/60_mail.gs — メール（既定の文面・送信・テンプレート・一括メール・Chat 通知）。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

var CREDENTIAL_EMAIL_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】会員登録完了のお知らせ';
var CREDENTIAL_EMAIL_DEFAULT_BODY = '{{氏名}} 様\n\n会員登録が完了しました。\n以下のログイン情報で会員マイページにアクセスできます。\n\nログインID: {{ログインID}}\n初期パスワード: {{パスワード}}\n\n会員マイページURL:\n{{会員マイページURL}}\n\n初回ログイン後、パスワードの変更をお勧めします。\n\n※このメールに心当たりがない場合は、お手数ですが削除してください。\n─────────────────────────────\n枚方市介護支援専門員連絡協議会\n';

// v368: 申込受付メール（公開ポータルから申請送信時に送る短い受付確認メール）
var APPLICATION_RECEIPT_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】{{申請種別}}を受け付けました';
var APPLICATION_RECEIPT_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  '以下の申請を受け付けました。担当者が内容を確認後、ご連絡いたします。',
  '',
  '申請ID: {{申請ID}}',
  '申請種別: {{申請種別}}',
  '受付日時: {{受付日時}}',
  '',
  '内容の確認・ご不明な点は事務局までお問い合わせください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// v368: 承認通知メール（管理者が承認した際に申請者へ送る通知）
var APPROVAL_NOTIFICATION_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】{{申請種別}}が承認されました';
var APPROVAL_NOTIFICATION_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  'お申し込みいただいた内容が承認され、変更が反映されました。',
  '',
  '申請ID: {{申請ID}}',
  '申請種別: {{申請種別}}',
  '処理日時: {{処理日時}}',
  '処理者: {{処理者名}}',
  '',
  '{{変更内容サマリー}}',
  '変更内容の確認は会員マイページをご覧ください。',
  'ご不明な点は事務局までお問い合わせください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// v368: 却下通知メール
var REJECTION_NOTIFICATION_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】{{申請種別}}について';
var REJECTION_NOTIFICATION_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  'お申し込みいただいた内容について、確認の結果、今回はお受けできない結果となりました。',
  '',
  '申請ID: {{申請ID}}',
  '申請種別: {{申請種別}}',
  '処理日時: {{処理日時}}',
  '',
  '理由・備考: {{処理備考}}',
  '',
  'ご不明な点は事務局までお問い合わせください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// v265: 事業所会員 入会時メール（代表者・メンバー別）・職員追加承認時メール デフォルトテンプレート
var BIZ_REP_EMAIL_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】事業所会員登録完了のお知らせ（代表者）';
var BIZ_REP_EMAIL_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  '{{事業所名}}の代表者として、事業所会員登録が完了しました。',
  '以下のログイン情報で会員マイページにアクセスできます。',
  '',
  'ログインID: {{ログインID}}',
  '初期パスワード: {{パスワード}}',
  '',
  '会員マイページURL:',
  '{{会員マイページURL}}',
  '',
  '初回ログイン後、パスワードの変更をお勧めします。',
  '代表者として、事業所のメンバーの情報管理をお願いします。',
  '',
  '※このメールに心当たりがない場合は、お手数ですが削除してください。',
  '─────────────────────────────',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

var BIZ_STAFF_EMAIL_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】事業所会員登録完了のお知らせ';
var BIZ_STAFF_EMAIL_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  '{{事業所名}}のメンバーとして、事業所会員登録が完了しました。',
  '以下のログイン情報で会員マイページにアクセスできます。',
  '',
  'ログインID: {{ログインID}}',
  '初期パスワード: {{パスワード}}',
  '',
  '会員マイページURL:',
  '{{会員マイページURL}}',
  '',
  '初回ログイン後、パスワードの変更をお勧めします。',
  '',
  '※このメールに心当たりがない場合は、お手数ですが削除してください。',
  '─────────────────────────────',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

var STAFF_ADD_STAFF_EMAIL_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】事業所会員メンバー追加のお知らせ';
var STAFF_ADD_STAFF_EMAIL_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  '{{事業所名}}のメンバーとして登録されました。',
  '以下のログイン情報で会員マイページにアクセスできます。',
  '',
  'ログインID: {{ログインID}}',
  '初期パスワード: {{パスワード}}',
  '',
  '会員マイページURL:',
  '{{会員マイページURL}}',
  '',
  '初回ログイン後、パスワードの変更をお勧めします。',
  '',
  '※このメールに心当たりがない場合は、お手数ですが削除してください。',
  '─────────────────────────────',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

var STAFF_ADD_REP_EMAIL_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】新メンバー追加のお知らせ';
var STAFF_ADD_REP_EMAIL_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  '{{事業所名}}に新しいメンバーが追加されました。',
  '',
  '追加されたメンバー: {{追加職員氏名}}',
  '',
  '詳細は会員マイページよりご確認ください。',
  '会員マイページURL:',
  '{{会員マイページURL}}',
  '',
  '─────────────────────────────',
  '枚方市介護支援専門員連絡協議会',
].join('\n');
// v376.43 (Phase B): 従来ハードコードだった6メールの差し込みタグ付きデフォルト。
// 送信実体は renderConfiguredMail_ で <CAT>_SUBJECT/BODY 設定値（無ければ下記既定）を読み、差し込み置換する。
var TRAINING_APPLY_RECEIPT_DEFAULT_SUBJECT = '【研修申込確認】{{研修名}}';
var TRAINING_APPLY_RECEIPT_DEFAULT_BODY = [
  '{{申込者名}} 様',
  '',
  '以下の研修へお申込いただきありがとうございます。',
  '',
  '研修名: {{研修名}}',
  '開催日: {{開催日}}',
  '',
  '申込IDは以下の通りです。このポータルから取り消すときに必要ですので保管してください。',
  '申込ID: {{申込ID}}',
  '',
  '何かご不明な点は、お名前で主催者までお問い合わせください。',
].join('\n');

var TRAINING_REMINDER_DEFAULT_SUBJECT = '【研修リマインド】{{研修名}}';
var TRAINING_REMINDER_DEFAULT_BODY = [
  '会員各位',
  '',
  '平素よりお世話になっております。',
  '枚方市介護支援専門員連絡協議会 事務局です。',
  '',
  'お申し込み済みの研修が近づいていますので、ご案内いたします。',
  '',
  '■研修名',
  '{{研修名}}',
  '',
  '■開催日',
  '{{開催日}}',
  '',
  '■会場',
  '{{会場}}',
  '',
  '当日の案内資料と詳細は、配布済みのご案内をご確認ください。',
  '',
  '何卒よろしくお願いいたします。',
  '',
  '枚方市介護支援専門員連絡協議会 事務局',
].join('\n');

var AUTH_OTP_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】{{用途}} 確認コード';
var AUTH_OTP_DEFAULT_BODY = [
  '{{会員名}} 様',
  '',
  '{{用途}}の認証コードをお送りします。',
  '',
  '認証コード: {{認証コード}}',
  '',
  'このコードは{{有効期限}}有効です。',
  'お心当たりのない場合は事務局までご連絡ください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// 会員情報変更確認メール（個人会員が公開ポータルで自身の登録情報を変更した際の確認）。
// ※事業所登録情報変更・職員追加/除籍に伴う内部通知は別文面（固定）で送られる別サブケース。
var MEMBER_UPDATE_CONFIRM_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】会員登録情報変更のご確認';
var MEMBER_UPDATE_CONFIRM_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  '会員登録情報の変更を受け付けました。',
  '内容にお心当たりのない場合は事務局までご連絡ください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// v376.99: ログインIDが変わったことを伝える通知。
// 以前は公開ポータルの画面に「⚠ 変更するとログインIDも変わります」と書いていたが、
// 会員マイページを展開していない現状では読んでも行き場がなく、矛盾した案内になる。
// 変わった事実を、変わった後にメールで伝える方式へ改めた。
var LOGIN_ID_CHANGED_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】ログインIDの変更のお知らせ';
var LOGIN_ID_CHANGED_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  'ご登録内容の変更にともない、ログインIDが変更されました。',
  '',
  '旧ログインID: {{旧ログインID}}',
  '新ログインID: {{新ログインID}}',
  '',
  'パスワードは変更されていません。',
  'お心当たりのない場合は、お早めに事務局までご連絡ください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// v376.99: 連絡先メールアドレス変更の通知。旧・新の両方へ送る（乗っ取り検知のため）。
// 以前は職員情報変更の承認処理に固定文が直書きされており、管理画面から直せなかった。
var CONTACT_EMAIL_CHANGED_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】登録メールアドレス変更のお知らせ';
var CONTACT_EMAIL_CHANGED_DEFAULT_BODY = [
  '{{氏名}} 様',
  '',
  'ご登録のメールアドレスが変更されました（この案内は{{宛先区分}}宛です）。',
  '',
  '旧アドレス: {{旧メールアドレス}}',
  '新アドレス: {{新メールアドレス}}',
  '',
  '今後のご連絡は新アドレス宛てに送信されます。',
  'お心当たりのない場合は、お早めに事務局までご連絡ください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

var WITHDRAWAL_CONFIRM_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】退会申請受付のご確認';
// v376.99: 「（年度末）」を直書きしていたため、v376.92 で入った即時退会でも
// 年度末と書かれてしまっていた。方式は差し込みタグで出す。
var WITHDRAWAL_CONFIRM_DEFAULT_BODY = [
  '{{会員名}} 様',
  '',
  '退会のお手続きが完了しました。',
  '',
  '退会方式: {{退会方式}}',
  '退会日: {{退会予定日}}',
  '',
  'お心当たりのない場合は事務局までご連絡ください。',
  '',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

var PASSWORD_RESET_DEFAULT_SUBJECT = '【枚方市介護支援専門員連絡協議会】パスワード再設定手続き';
var PASSWORD_RESET_DEFAULT_BODY = [
  '{{ユーザー名}} 様',
  '',
  '会員マイページのパスワード再設定を受け付けました。',
  '以下の確認コードを画面に入力し、新しいパスワードを設定してください。',
  '',
  '確認コード: {{確認コード}}',
  '有効期限: {{有効期限}}',
  '',
  'この手続きに心当たりがない場合は、このメールを破棄してください。',
  '確認コードを他の人に伝えないでください。',
  '',
  '会員マイページURL:',
  '{{会員マイページURL}}',
  '',
  '─────────────────────────────',
  '枚方市介護支援専門員連絡協議会',
].join('\n');

// ── ログイン情報メール送信 ──────────────────────────────────
/**
 * 入会時認証情報メールを送信する。
 * opts.subject / opts.body にマージタグを含むテンプレートを渡す。
 * 利用可能マージタグ: {{氏名}} {{ログインID}} {{パスワード}} {{会員マイページURL}}
 * opts を省略した場合はデフォルトテンプレートを使用する。
 */
// v265: {{変数名}} プレースホルダーを vars オブジェクトで置換するヘルパー
// v376.67: 汎用の差し込みレンダラ。名前が「Biz」だったため事業所専用に見え、
// 他機能が別ルートの置換を書く誘因になっていた（v376.66 の障害の遠因）。
// 実際は事業所メール・研修メール・研修リマインダーが共用する共通実装。
// **メール本文の差し込みは必ずこの関数を通すこと**（渡していないタグは
// deliverMail_ の stripUnresolvedMergeTags_ が送信直前に除去する）。
function renderMergeTags_(template, vars) {
  var result = String(template || '');
  var keys = Object.keys(vars);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    result = result.replace(new RegExp('\\{\\{' + k + '\\}\\}', 'g'), String(vars[k] == null ? '' : vars[k]));
  }
  return result;
}

// T_システム設定の <CAT>_SUBJECT/BODY を読み、差し込み置換して返す。
// 初期文面はスキーマ整備時だけ投入する。保存済みの設定が空・認証コードを欠く場合は送らずに止める。
function renderConfiguredMail_(ss, subjectKey, bodyKey, defaultSubject, defaultBody, vars, requiredValue) {
  var map = {};
  try { map = getSystemSettingMap_(ss); } catch (e) { throw new Error('メール設定を読み込めません。'); }
  var subjTpl = requireConfiguredMailText_(map[subjectKey], 'メールの件名', true);
  var bodyTpl = requireConfiguredMailText_(map[bodyKey], 'メールの本文', false);
  var subject = renderMergeTags_(subjTpl, vars);
  var body = renderMergeTags_(bodyTpl, vars);
  if (requiredValue && body.indexOf(String(requiredValue)) < 0) {
    throw new Error('認証コードを含むメール本文を設定してください。');
  }
  return { subject: subject, body: body };
}




// v368: 申込受付メール送信ヘルパー（公開ポータル申請受付時に使用）
// ── Google Chat: 会員手続き通知 ────────────────────────────────────────────
// Webhook URL は設定テーブルに保存しない。3 split の Script Properties に同じキーを設定する。
var CHAT_MEMBERSHIP_WEBHOOK_URL_PROPERTY = 'CHAT_MEMBERSHIP_WEBHOOK_URL';
var CHAT_MEMBERSHIP_REQUEST_DEFAULT_BODY = '【会員手続き受付】\n手続き: {{手続種別}}\n会員: {{会員名}}\n会員種別: {{会員種別}}\n申請ID: {{申請ID}}\n受付日時: {{日時}}\n{{変更内容}}';
var CHAT_MEMBERSHIP_FINAL_DEFAULT_BODY = '【会員手続き確定】\n手続き: {{手続種別}}\n会員: {{会員名}}\n会員種別: {{会員種別}}\n申請ID: {{申請ID}}\n確定日時: {{日時}}\n{{変更内容}}';
var CHAT_MEMBERSHIP_ANOMALY_DEFAULT_BODY = '【会員手続き 要確認】\n手続き: {{手続種別}}\n会員: {{会員名}}\n会員ID: {{会員ID}}\n申請ID: {{申請ID}}\n日時: {{日時}}\n内容: {{異常内容}}';
var CHAT_MEMBERSHIP_TEMPLATE_TAGS = ['通知種別', '手続種別', '会員種別', '会員名', '会員ID', '申請ID', '日時', '変更内容', '異常内容'];


function getChatMembershipNotificationSettings_(ss) {
  return {
    enabled: String(getSystemSettingValue_(ss, 'CHAT_MEMBERSHIP_NOTIFICATION_ENABLED') || '') === 'true',
    requestEnabled: isSystemSettingEnabled_(ss, 'CHAT_MEMBERSHIP_REQUEST_ENABLED', true),
    finalEnabled: isSystemSettingEnabled_(ss, 'CHAT_MEMBERSHIP_FINAL_ENABLED', true),
    anomalyEnabled: isSystemSettingEnabled_(ss, 'CHAT_MEMBERSHIP_ANOMALY_ENABLED', true),
    requestBody: String(getSystemSettingValue_(ss, 'CHAT_MEMBERSHIP_REQUEST_BODY') || '') || CHAT_MEMBERSHIP_REQUEST_DEFAULT_BODY,
    finalBody: String(getSystemSettingValue_(ss, 'CHAT_MEMBERSHIP_FINAL_BODY') || '') || CHAT_MEMBERSHIP_FINAL_DEFAULT_BODY,
    anomalyBody: String(getSystemSettingValue_(ss, 'CHAT_MEMBERSHIP_ANOMALY_BODY') || '') || CHAT_MEMBERSHIP_ANOMALY_DEFAULT_BODY,
  };
}

function renderChatMembershipTemplate_(template, context) {
  var values = context || {};
  return String(template || '').replace(/{{([^{}]+)}}/g, function(_, rawTag) {
    var tag = String(rawTag || '').trim();
    return Object.prototype.hasOwnProperty.call(values, tag) ? String(values[tag] || '') : '';
  }).replace(/\n{3,}/g, '\n\n').trim();
}

// 同じ申請IDの受付・処理完了を1スレッドへまとめる。申請IDは業務上の主キーであり、
// 個人情報やWebhook応答の識別子をDBへ保存する必要がない。
function buildMembershipChatThreadKey_(context) {
  var requestId = String((context || {})['申請ID'] || '').trim();
  if (!requestId) return '';
  return ('membership-request-' + requestId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 240);
}

function withChatWebhookQueryParameter_(url, key, value) {
  var source = String(url || '');
  var hashIndex = source.indexOf('#');
  var hash = hashIndex >= 0 ? source.slice(hashIndex) : '';
  var withoutHash = hashIndex >= 0 ? source.slice(0, hashIndex) : source;
  var questionIndex = withoutHash.indexOf('?');
  var path = questionIndex >= 0 ? withoutHash.slice(0, questionIndex) : withoutHash;
  var query = questionIndex >= 0 ? withoutHash.slice(questionIndex + 1).split('&') : [];
  var encodedKey = encodeURIComponent(key);
  var filtered = query.filter(function(item) {
    return item && item.split('=')[0] !== encodedKey;
  });
  filtered.push(encodedKey + '=' + encodeURIComponent(value));
  return path + '?' + filtered.join('&') + hash;
}

function getMembershipChatMemberContext_(ss, memberId, fallback) {
  var row = getRowsAsObjects_(ss, 'T_会員').filter(function(item) {
    // 退会（年度途中を含む）直後も確定通知に会員表示名を使う。
    return String(item['会員ID'] || '') === String(memberId || '');
  })[0] || {};
  var memberType = String(row['会員種別コード'] || (fallback && fallback.memberType) || '');
  var memberName = memberType === 'BUSINESS'
    ? String(row['勤務先名'] || (fallback && fallback.memberName) || '').trim()
    : String(row['氏名'] || joinHumanNameParts_(row['姓'], row['名']) || (fallback && fallback.memberName) || '').trim();
  return {
    memberId: String(memberId || (fallback && fallback.memberId) || ''),
    memberName: memberName || '（未設定）',
    memberType: memberTypeLabel_(memberType) || '（未設定）',
  };
}

function notifyMembershipChatSafely_(ss, eventType, context) {
  try {
    var settings = getChatMembershipNotificationSettings_(ss);
    var eventKey = String(eventType || '');
    if (!settings.enabled ||
        (eventKey === 'REQUEST' && !settings.requestEnabled) ||
        (eventKey === 'FINAL' && !settings.finalEnabled) ||
        (eventKey === 'ANOMALY' && !settings.anomalyEnabled)) return { skipped: true };

    var webhookUrl = PropertiesService.getScriptProperties().getProperty(CHAT_MEMBERSHIP_WEBHOOK_URL_PROPERTY);
    if (!webhookUrl) {
      Logger.log('Google Chat membership notification skipped: webhook property is not configured.');
      return { skipped: true };
    }
    var bodyTemplate = eventKey === 'REQUEST' ? settings.requestBody : (eventKey === 'ANOMALY' ? settings.anomalyBody : settings.finalBody);
    var notificationLabels = { REQUEST: '受付', FINAL: '確定', ANOMALY: '要確認' };
    var values = context || {};
    values['通知種別'] = notificationLabels[eventKey] || '通知';
    values['日時'] = values['日時'] || Utilities.formatDate(new Date(), 'Asia/Tokyo', "yyyy-MM-dd HH:mm:ss");
    var text = renderChatMembershipTemplate_(bodyTemplate, values);
    if (!text) return { skipped: true };
    var threadKey = buildMembershipChatThreadKey_(values);
    var payload = { text: text };
    if (threadKey) {
      payload.thread = { threadKey: threadKey };
      webhookUrl = withChatWebhookQueryParameter_(webhookUrl, 'messageReplyOption', 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD');
    }
    var response = UrlFetchApp.fetch(webhookUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });
    var status = response.getResponseCode();
    if (status < 200 || status >= 300) Logger.log('Google Chat membership notification failed: HTTP ' + status);
    return { sent: status >= 200 && status < 300, status: status };
  } catch (e) {
    // 通知障害は会員の受付・確定処理を失敗させない。
    Logger.log('Google Chat membership notification failed.');
    return { sent: false };
  }
}

function notifyMembershipChatForMember_(ss, eventType, memberId, details) {
  var member = getMembershipChatMemberContext_(ss, memberId, details || {});
  var context = details || {};
  context['会員ID'] = member.memberId;
  context['会員名'] = member.memberName;
  context['会員種別'] = member.memberType;
  return notifyMembershipChatSafely_(ss, eventType, context);
}



// v368: 承認通知メール送信ヘルパー

// v368: 却下通知メール送信ヘルパー

// v265: 事業所メール設定をまとめて取得するヘルパー（T_システム設定から）


// ── メールテンプレート管理（v376.42 で全メール種別へ汎用化）─────────────
// T_メールテンプレート テーブルに集約。カテゴリ列で種別を区別する。
// runtime のメール本文は従来どおり T_システム設定 の <CAT>_SUBJECT/BODY を使用し、
// 本テーブルは名前付きスナップショットの保存/読込専用（送信経路の正本にはしない）。
// 上書き保存 = payload.id 一致で update、無ければ新規 insert。

var MAIL_TEMPLATE_CATEGORIES_ = [
  'CREDENTIAL', 'BIZ_REP', 'BIZ_STAFF', 'STAFF_ADD_STAFF', 'STAFF_ADD_REP',
  'APPLICATION_RECEIPT', 'APPROVAL_NOTIFICATION', 'REJECTION_NOTIFICATION',
  'TRAINING_APPLY_RECEIPT', 'TRAINING_REMINDER', 'AUTH_OTP',
  'MEMBER_UPDATE_CONFIRM', 'WITHDRAWAL_CONFIRM', 'PASSWORD_RESET',
  'LOGIN_ID_CHANGED', 'CONTACT_EMAIL_CHANGED'
];



// 汎用一覧取得。payload.category 指定時はそのカテゴリのみ。更新日時の降順。

// 汎用保存。payload.id 一致で上書き update、無ければ新規 insert。
// 2026-12-20（データ・IF §15.10）: 新規は操作ID 必須で、行と操作記録を鍵の中の 1 回の一括書き込みで書く（同じ操作ID の 2 回目は書かない）。
// 変更は差分セルだけを 1 回で書く（記録なし・1 行の上書き）

var MAIL_TEMPLATE_TABLE_ = 'T_メールテンプレート';
var MAIL_TEMPLATE_REQUIRED_COLUMNS_ = ['テンプレートID', 'カテゴリ', '名前', '件名', '本文', '削除フラグ', '更新日時'];


// 汎用削除（soft delete）。操作ID 必須・記録つき（2 回目は「見つかりません」で断らず前の結果を返す）


// 旧 T_システム設定 の CREDENTIAL_EMAIL_TEMPLATES（JSON 配列）を T_メールテンプレート へ移行。
// id 一致で重複スキップするため冪等。旧 JSON キーはロールバック用に削除しない。
function migrateCredentialTemplatesToTable_(ss) {
  var sheet = ss.getSheetByName('T_メールテンプレート');
  if (!sheet) return;
  var raw = getSystemSettingValue_(ss, 'CREDENTIAL_EMAIL_TEMPLATES');
  if (!raw) return;
  var legacy;
  try { legacy = JSON.parse(raw); } catch (e) { return; }
  if (!Array.isArray(legacy) || legacy.length === 0) return;
  var existing = getRowsAsObjects_(ss, 'T_メールテンプレート');
  var existingIds = {};
  for (var i = 0; i < existing.length; i += 1) existingIds[String(existing[i]['テンプレートID'] || '')] = true;
  var toAppend = [];
  for (var j = 0; j < legacy.length; j += 1) {
    var t = legacy[j] || {};
    var id = String(t.id || '');
    if (!id || existingIds[id]) continue;
    var savedAt = String(t.savedAt || new Date().toISOString());
    toAppend.push({
      'テンプレートID': id,
      'カテゴリ': 'CREDENTIAL',
      '名前': String(t.name || ''),
      '件名': String(t.subject || ''),
      '本文': String(t.body || ''),
      '既定フラグ': false,
      '作成日時': savedAt,
      '更新日時': savedAt,
      '削除フラグ': false,
    });
  }
  if (toAppend.length > 0) {
    appendRowsByHeaders_(ss, 'T_メールテンプレート', toAppend);
    Logger.log('[migrateCredentialTemplatesToTable_] migrated ' + toAppend.length + ' credential templates to T_メールテンプレート');
  }
}

// ── 後方互換: 旧 credential 専用 action は汎用関数へ委譲（単一情報源を維持）──



// ── 一括メール テンプレート管理（v224）──────────────────
// T_システム設定 の BULK_MAIL_TEMPLATES キーに JSON 配列で保存
// [{id, name, subject, body, savedAt}, ...]


// 2026-12-20（データ・IF §15.10）: 書くのは T_システム設定 の BULK_MAIL_TEMPLATES の 1 行だけ（設定の表の全行を書き戻さない）。
// 鍵の中で表を読み直し、1 回の一括書き込みで書く。新規・削除は操作ID 必須で記録つき、変更は記録なし。設定のキャッシュは書けた後に捨てる
var BULK_MAIL_TEMPLATES_KEY_ = 'BULK_MAIL_TEMPLATES';

// mutate(templates) は { templates, result } を返す（断るときは例外）。operationId が空なら記録しない







// ── メール配信状態（停止 / 通常送信 / テスト集約）─────────────────────────────
// MAIL_DELIVERY_STATE が正本。旧3キーは既存リリースへ戻す場合だけの互換値であり、
// 新しい画面・新しい実行判定ではこれらを個別に判断しない。
var MAIL_DELIVERY_STATE_STOPPED_ = 'STOPPED';
var MAIL_DELIVERY_STATE_LIVE_ = 'LIVE';
var MAIL_DELIVERY_STATE_REDIRECT_ = 'REDIRECT';


function getMailDeliveryState_(settingsMap) {
  var map = settingsMap || {};
  var explicit = String(map['MAIL_DELIVERY_STATE'] || '').trim().toUpperCase();
  var oldGlobal = String(map['MAIL_GLOBAL_ENABLED'] || '').trim().toLowerCase();
  var oldMode = String(map['MAIL_DELIVERY_MODE'] || MAIL_DELIVERY_STATE_LIVE_).trim().toUpperCase();
  // v376.95 初回版が追加した STOPPED と旧 LIVE/REDIRECT が矛盾する場合だけ、
  // 旧設定を優先して既存運用を維持する。通常の「停止」保存では旧キーも false へ同期される。
  var initialMigrationConflict = explicit === MAIL_DELIVERY_STATE_STOPPED_
    && oldGlobal === 'true'
    && oldMode !== 'SUPPRESS';
  if ([MAIL_DELIVERY_STATE_STOPPED_, MAIL_DELIVERY_STATE_LIVE_, MAIL_DELIVERY_STATE_REDIRECT_].indexOf(explicit) >= 0 && !initialMigrationConflict) {
    return explicit;
  }
  // 初回移行前の保存値を一度だけ読み替える。旧 SUPPRESS は停止へ正規化する。
  if (oldGlobal === 'false') return MAIL_DELIVERY_STATE_STOPPED_;
  if (oldMode === MAIL_DELIVERY_STATE_REDIRECT_) return MAIL_DELIVERY_STATE_REDIRECT_;
  if (oldMode === 'SUPPRESS') return MAIL_DELIVERY_STATE_STOPPED_;
  return MAIL_DELIVERY_STATE_LIVE_;
}


function mailDispatchPolicy_() {
  // E3（TRD §1.8）: 本番でないプロジェクトは、LIVE でも infra error でも送らない（REDIRECT・STOPPED は同じ）。
  var production = isProductionScript_();
  try {
    var ss = getOrCreateDatabase_();
    var state = getMailDeliveryState_(getSystemSettingMap_(ss));
    if (state === MAIL_DELIVERY_STATE_STOPPED_) return { mode: 'SUPPRESS', reason: 'delivery_stopped' };
    if (state === MAIL_DELIVERY_STATE_REDIRECT_) {
      var allowlist = String(getSystemSettingValue_(ss, 'MAIL_REDIRECT_ALLOWLIST') || '')
        .split(',')
        .map(function(s){ return s.trim(); })
        .filter(function(s){ return s.length > 0; });
      if (allowlist.length === 0) return { mode: 'SUPPRESS', reason: 'redirect_no_allowlist' };
      return { mode: 'REDIRECT', allowlist: allowlist };
    }
    if (!production) return { mode: 'SUPPRESS', reason: 'non_production' };
    return { mode: 'LIVE' };
  } catch (e) {
    if (!production) return { mode: 'SUPPRESS', reason: 'non_production' };
    // fail-safe: infra error 時は LIVE で進める（本番運用中の事故防止優先）
    Logger.log('mailDispatchPolicy_ infra error (defaulting LIVE): ' + e.message);
    return { mode: 'LIVE' };
  }
}

// メール送信の中央集約ラッパー
// category: 'BULK_MAIL' / 'TRAINING_REMINDER' 等。null/未指定なら GENERAL 扱いで GLOBAL/MODE のみ判定。
// to/subject/body/options: 既存 sendEmailWithValidatedFrom_ と互換
// 戻り値: { sent: bool, suppressed?: bool, reason?: string, mode?: string }
// v376.66: 未置換の差し込みタグ {{...}} を除去して返す。除去したタグ名だけをログに残す
// （本文・宛先は出さない＝AGENTS §0）。差し込み漏れは「タグがそのまま届く」という
// 目に見える事故になるため、送信直前で必ず落とす。
function stripUnresolvedMergeTags_(text, category, part) {
  var src = String(text == null ? '' : text);
  if (src.indexOf('{{') < 0) return src;
  var found = [];
  var stripped = src.replace(/\{\{\s*([^{}]{1,60}?)\s*\}\}/g, function(_all, name) {
    found.push(String(name));
    return '';
  });
  if (found.length) {
    Logger.log('[mail/unresolved-merge-tag] category=' + (category || 'GENERAL')
      + ' part=' + part + ' tags=' + found.join(',') );
  }
  return stripped;
}

// 2026-09-27: 自動通知の送信記録。以前は T_メール送信ログ に一括メールしか書いておらず、
// 受付確認などの自動通知は成功も失敗も何も残らなかった。だから「公開ポータル発のメールが
// 半年近く 1 通も届いていない」ことに誰も気づけなかった（v376.103）。
//
// 個人情報は載せない。宛先も、差し込み済みの件名・本文も書かない
// （件名には {{氏名}} が入りうる）。残すのは「いつ・どの種別が・どの経路で・どうなったか」だけ。
// 一括メールは自前で明細付きの集計行を書くので、ここでは扱わない（二重記録を作らない）。
function recordAutomatedMailLog_(category, outcome, options, detail) {
  var categoryCode = String(category || 'GENERAL').toUpperCase();
  if (categoryCode === 'BULK_MAIL') return;
  try {
    var from = String((options && options.from) || '').trim();
    appendRowsByHeaders_(getLogSs_(), 'T_メール送信ログ', [{
      'ログID': Utilities.getUuid(),
      '送信日時': new Date().toISOString(),
      // システム設定の送信元。個人の連絡先ではない。
      '送信者メール': from,
      // 差し込み済みの件名は載せない。種別が分かれば十分で、種別なら個人情報を含まない。
      '件名テンプレート': categoryCode,
      '宛先数': 1,
      '成功数': outcome === 'SENT' ? 1 : 0,
      'エラー数': outcome === 'FAILED' ? 1 : 0,
      // SENT / FAILED / SUPPRESSED(理由) の別と、エイリアス送信かどうかを残す。
      '送信種別': 'AUTO_' + outcome + (detail ? ':' + detail : '') + (from ? '/ALIAS' : '/DEFAULT'),
      '研修ID': '',
      '削除フラグ': false,
    }]);
  } catch (logError) {
    // 記録できないことで業務処理を止めない。
    Logger.log('[recordAutomatedMailLog_] ' + categoryCode + ': ' + logError.message);
  }
}

// v376.102: メール送信の失敗を Chat の「要確認」へ流す。
// 宛先・件名・本文は載せない。Chat は外部送信先であり、載せると会員の連絡先が外へ出る。
// 載せるのは「どの種別が」「どの送信経路で」「どんなエラーで」落ちたかだけ。
// 通知自体の失敗で業務処理を止めないため、全体を try で包む。
function notifyMailFailureToChat_(category, options, error) {
  try {
    var ss = getOrCreateDatabase_();
    var from = String((options && options.from) || '').trim();
    // from が実行ユーザー以外だと Gmail API 経路になり、gmail.send の承認と
    // 「名前として送信」の登録が要る。どちらで落ちたかを切り分けられるようにする。
    var route = from ? 'Gmail API（送信元エイリアス指定）' : 'MailApp（実行ユーザー送信）';
    notifyMembershipChatSafely_(ss, 'ANOMALY', {
      '手続種別': 'メール送信',
      '申請ID': '',
      '日時': new Date().toISOString(),
      '変更内容': '',
      '異常内容': [
        'メールを送信できませんでした。',
        'メール種別: ' + String(category || 'GENERAL'),
        '送信経路: ' + route,
        'エラー: ' + String((error && error.message) || error),
      ].join('\n'),
    });
  } catch (notifyError) {
    Logger.log('[notifyMailFailureToChat_] failed: ' + notifyError.message);
  }
}

function deliverMail_(category, to, subject, body, options) {
  // [4] カテゴリ別フラグ
  if (category) {
    try {
      var catKey = String(category).toUpperCase() + '_ENABLED';
      var catRaw = String(getSystemSettingValue_(getOrCreateDatabase_(), catKey) || '').trim();
      var catEnabled = catRaw === '' ? true : catRaw.toLowerCase() !== 'false';
      if (!catEnabled) {
        Logger.log('[mail/category-disabled] category=' + category + ' to=' + to + ' subject=' + subject);
        recordAutomatedMailLog_(category, 'SUPPRESSED', options, 'category_disabled');
        return { sent: false, suppressed: true, reason: 'category_disabled' };
      }
    } catch (e) {
      // カテゴリ判定失敗時は default 通過（GLOBAL/MODE で受け止める）
    }
  }
  // v376.66: 差し込み漏れの {{タグ}} をそのまま会員へ送らない（最後の砦）。
  // v376.66 以前は、送信側が知らないタグを本文に書くと raw の「{{会員種別}}」が届いていた。
  // ここで除去し、どのカテゴリでどのタグが未解決だったかをログに残す（値は出さない）。
  subject = stripUnresolvedMergeTags_(subject, category, 'subject');
  body = stripUnresolvedMergeTags_(body, category, 'body');
  var policy = mailDispatchPolicy_();
  if (policy.mode === 'SUPPRESS') {
    Logger.log('[mail/' + policy.reason + '] suppressed category=' + (category || 'GENERAL') + ' to=' + to + ' subject=' + subject);
    recordAutomatedMailLog_(category, 'SUPPRESSED', options, policy.reason);
    return { sent: false, suppressed: true, reason: policy.reason };
  }
  var finalTo = to;
  var finalSubject = subject;
  var finalBody = body;
  if (policy.mode === 'REDIRECT') {
    var origTo = String(to || '');
    finalTo = policy.allowlist.join(',');
    Logger.log('deliverMail_ REDIRECT category=' + (category || 'GENERAL') + ' originalTo=' + origTo + ' redirectedTo=' + finalTo);
  }
  var finalOptions = options || {};
  if (isAutomatedMailCategory_(category) && !String(finalOptions.from || '').trim()) {
    finalOptions = buildAutomatedMailOptions_(getOrCreateDatabase_(), finalOptions);
  }
  // v376.102: 送信失敗は呼び出し側が Logger.log で握りつぶしており、画面にも DB にも
  // 何も残らなかった。「Chat は届くのにメールだけ来ない」状態に誰も気づけない。
  // 実際に届いている Chat の「要確認」へ流して、気づける状態にする。
  try {
    sendEmailWithValidatedFrom_(finalTo, finalSubject, finalBody, finalOptions);
  } catch (sendError) {
    recordAutomatedMailLog_(category, 'FAILED', finalOptions, '');
    notifyMailFailureToChat_(category, finalOptions, sendError);
    throw sendError;   // 呼び出し側の従来の扱い（握りつぶし or ログ）は変えない
  }
  recordAutomatedMailLog_(category, 'SENT', finalOptions, policy.mode === 'LIVE' ? '' : policy.mode);
  return { sent: true, mode: policy.mode };
}

// 一括メールやLINE通知は操作者が送信元を選ぶため対象外。自動通知だけを共通設定へ集約する。
function isAutomatedMailCategory_(category) {
  var automatic = {
    APPLICATION_RECEIPT: true,
    APPROVAL_NOTIFICATION: true,
    REJECTION_NOTIFICATION: true,
    CREDENTIAL_EMAIL: true,
    BIZ_REP_EMAIL: true,
    BIZ_STAFF_EMAIL: true,
    STAFF_ADD_STAFF_EMAIL: true,
    STAFF_ADD_REP_EMAIL: true,
    TRAINING_APPLY_RECEIPT: true,
    TRAINING_REMINDER: true,
    AUTH_OTP: true,
    LOGIN_ID_CHANGED: true,
    CONTACT_EMAIL_CHANGED: true,
    MEMBER_UPDATE_CONFIRM: true,
    WITHDRAWAL_CONFIRM: true,
    PASSWORD_RESET: true,
  };
  return !!automatic[String(category || '').toUpperCase()];
}

// 既存 CREDENTIAL_EMAIL_FROM を「自動通知の共通送信元」として後方互換で利用する。
// 空欄時は GAS の標準送信元を使う。指定済み alias が使えない場合は Gmail API が例外にし、
// 実行者アドレスへ黙ってフォールバックさせない。
function buildAutomatedMailOptions_(ss, options) {
  var configuredFrom = String(getSystemSettingValue_(ss, 'CREDENTIAL_EMAIL_FROM') || '').trim();
  var merged = {};
  var src = options || {};
  for (var key in src) {
    if (Object.prototype.hasOwnProperty.call(src, key)) merged[key] = src[key];
  }
  if (configuredFrom && !String(merged.from || '').trim()) {
    merged.from = configuredFrom;
    if (!String(merged.replyTo || '').trim()) merged.replyTo = configuredFrom;
  }
  if (!String(merged.name || '').trim()) merged.name = '枚方市介護支援専門員連絡協議会';
  return merged;
}

function sendEmailWithValidatedFrom_(to, subject, body, options) {
  // Session.getEffectiveUser() は userinfo.email スコープが必要。
  // 統合・会員 split では v263 スコープ削減により使用不可のため try-catch で安全に取得する。
  var ownerEmail = '';
  try { ownerEmail = Session.getEffectiveUser().getEmail(); } catch (e) {}

  var from = String((options && options.from) || ownerEmail).trim();
  var replyTo = String((options && options.replyTo) || from || ownerEmail).trim();
  var name = String((options && options.name) || '');
  var attachments = (options && options.attachments) || [];

  var mailOpts = { to: to, subject: subject, body: body, name: name, attachments: attachments };
  if (replyTo) mailOpts.replyTo = replyTo;

  if (!from || from === ownerEmail) {
    // from 未指定 or deploying user → MailApp（userinfo.email スコープ不要）
    MailApp.sendEmail(mailOpts);
    return;
  }

  // v376.103: 送信エイリアス指定 → Gmail REST API。
  //
  // 以前は GmailApp.sendEmail({from}) を使っていたが、GmailApp は送信前に
  // 送信者のエイリアス一覧を照合するため mail.google.com / gmail.settings.basic /
  // gmail.readonly / gmail.modify のいずれかを要求する。公開・会員 split は
  // v263 のスコープ最小化でこれらを持たないため、公開ポータル発のメール
  // （受付確認など）が送信時に落ちていた。失敗は握りつぶされ誰も気づけなかった。
  //
  // REST の users.messages.send は gmail.send だけで呼べる。エイリアスの「管理」には
  // 設定系スコープが要るが、「送信」には要らない。From が送信者の検証済み
  // エイリアスであれば Gmail が受け付ける。3 split とも gmail.send と
  // script.external_request を持っているので、スコープ追加なしで送れる。
  sendMailViaGmailApi_({
    from: from, name: name, to: to, subject: subject,
    body: body, replyTo: replyTo, attachments: attachments,
  });
}

// RFC 2047 の encoded-word。日本語の件名・表示名・添付ファイル名に使う。
function encodeMimeWord_(text) {
  var raw = String(text == null ? '' : text);
  if (!raw) return '';
  // ASCII だけなら素のまま通す（可読性を保つ）
  if (!/[^\x20-\x7E]/.test(raw)) return raw;
  return '=?UTF-8?B?' + Utilities.base64Encode(raw, Utilities.Charset.UTF_8) + '?=';
}

// base64 は 76 桁で折る。折らない実装を受け付けない MTA があるため。
function wrapBase64_(encoded) {
  var out = [];
  for (var i = 0; i < encoded.length; i += 76) out.push(encoded.substring(i, i + 76));
  return out.join('\r\n');
}

// RFC822 形式のメッセージを組み立てる。添付があれば multipart/mixed にする。
function buildRfc822Message_(params) {
  var attachments = params.attachments || [];
  var fromHeader = params.name
    ? encodeMimeWord_(params.name) + ' <' + params.from + '>'
    : params.from;
  var lines = [];
  lines.push('From: ' + fromHeader);
  lines.push('To: ' + params.to);
  if (params.replyTo) lines.push('Reply-To: ' + params.replyTo);
  lines.push('Subject: ' + encodeMimeWord_(params.subject));
  lines.push('MIME-Version: 1.0');

  var bodyB64 = wrapBase64_(Utilities.base64Encode(String(params.body == null ? '' : params.body), Utilities.Charset.UTF_8));

  if (!attachments.length) {
    lines.push('Content-Type: text/plain; charset="UTF-8"');
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(bodyB64);
    return lines.join('\r\n');
  }

  var boundary = 'hcmn_' + Utilities.getUuid().replace(/-/g, '');
  lines.push('Content-Type: multipart/mixed; boundary="' + boundary + '"');
  lines.push('');
  lines.push('--' + boundary);
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  lines.push('Content-Transfer-Encoding: base64');
  lines.push('');
  lines.push(bodyB64);
  for (var i = 0; i < attachments.length; i++) {
    var blob = attachments[i];
    var fileName = encodeMimeWord_(blob.getName() || ('attachment-' + (i + 1)));
    lines.push('');
    lines.push('--' + boundary);
    lines.push('Content-Type: ' + (blob.getContentType() || 'application/octet-stream') + '; name="' + fileName + '"');
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('Content-Disposition: attachment; filename="' + fileName + '"');
    lines.push('');
    lines.push(wrapBase64_(Utilities.base64Encode(blob.getBytes())));
  }
  lines.push('');
  lines.push('--' + boundary + '--');
  return lines.join('\r\n');
}

function sendMailViaGmailApi_(params) {
  var message = buildRfc822Message_(params);
  var response = UrlFetchApp.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ raw: Utilities.base64EncodeWebSafe(Utilities.newBlob(message).getBytes()) }),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code >= 200 && code < 300) return;
  var detail = '';
  try {
    detail = String((((JSON.parse(response.getContentText() || '{}')).error) || {}).message || '').trim();
  } catch (parseError) {}
  // 失敗の切り分けに要るので、HTTP コードと Gmail のメッセージを両方残す。
  // 呼び出し元（deliverMail_）がこれを Chat の「要確認」へ流す。
  throw new Error('Gmail API 送信に失敗しました (HTTP ' + code + ')'
    + (detail ? ': ' + detail : '')
    + '。送信元エイリアスが「名前として送信」に登録済みか、gmail.send の承認が済んでいるか確認してください。');
}

// ── メールの送信の二重送信と時間切れ（2026-12-20・TRD §3.3 W3・データ・IF §15.10・docs/340 §13.3）──────────
// 送る前に「送信を始めた」記録（結果JSON の status: 'SENDING'）を鍵の中の 1 回の一括書き込みで書き、メールは鍵の外で送る。
// 同じ操作ID の 2 回目は送らずに前の結果を返す。処理の開始から MAIL_SEND_TIME_BUDGET_MS_ を過ぎたら残りを送らず
// （GAS の 6 分の時間切れで、誰に送ったか分からなくなるのを避ける）、送り終えたら記録を件数で書き直す。
// 記録には件数だけを入れる（宛先・氏名・件名・本文を入れない）
var MAIL_SEND_TIME_BUDGET_MS_ = 270000;

// 送る前の記録。戻り: runRecordedOperation_ と同じ { result, alreadyApplied, operationId }。書けなければ例外（1 通も送らない）

// items: [{ key, name, email, preError? }]。sendOne(item) は deliverMail_ の戻りを返す（例外は失敗に数える）。
// 戻り: { sent, suppressed, suppressedReason, deliveryMode, failed: [{ item, error }], unsent: [item] }

// 送り終えた件数の要約（記録に書く形）。extra は trainingId・notFound・excluded など

// 送り直しで選び直す宛先のキー: 送れなかったもの（メールアドレスが無いものを除く）と、送っていないもの

// 操作記録の結果JSON を書き直す（送り終えた件数）。同じ実行で一括書き込みの後なので Sheets API で読む（docs/317 P0）。
// 戻り: 'APPLIED' / 'NOT_APPLIED' / 'UNKNOWN' / 'NOT_FOUND'。失敗しても例外にしない（メールは送った後なので）


// v188: Gemini API を GAS サーバー側で呼び出す（APIキーはScriptPropertiesで管理）
// フロントエンドに @google/genai を含めず、APIキーも露出しない設計。

// ============================================================
// v194 Phase 2: 会員一括メール送信
// ============================================================

/**
 * 一括メール宛先一覧を取得する。
 * INDIVIDUAL / SUPPORT: T_会員.代表メールアドレス
 * BUSINESS: T_事業所職員（ENROLLED + メール配信希望コード ≠ 'NO'）
 *
 * payload:
 *   memberTypes?    – 会員種別コードの配列。省略時は M_会員種別 の有効な全種別
 *   memberStatus?   – 'ACTIVE' | 'ALL'  (T_会員.会員状態コード)   デフォルト 'ACTIVE'
 *   staffStatus?    – 'ENROLLED' | 'ALL' (T_事業所職員.職員状態コード) デフォルト 'ENROLLED'
 *   mailingFilter?  – 'OPT_IN' | 'ALL'  (メール配信希望コード)    デフォルト 'OPT_IN'
 *   excludeNoEmail? – true: メール未登録除外（デフォルト true）
 */




// 件数は会員種別コードごと（種別の一覧は M_会員種別。画面はマスタの表示順で並べる）


/**
 * v207/v291: 宛名リスト Excel（.xlsx）出力
 *
 * payload: { filterType: 'KOHOUSHI' | 'KOHOUSHI_ONLY' | 'OSHIRASE', year?: number, targetKeys?: string[] }
 *   KOHOUSHI: 広報誌発送 — ACTIVE + WITHDRAWAL_SCHEDULED の全会員
 *   KOHOUSHI_ONLY: 広報誌のみ発送 — KOHOUSHI のうち OSHIRASE 対象外
 *   OSHIRASE: お知らせ発送 — 事業所会員全員 + 個人/賛助のうち 発送方法コード='POST'
 *
 * targetKeys 指定時は、バックエンドで再計算した発送対象候補との交差だけを出力する。
 */

/**
 * 宛名リスト シート書き込みヘルパー
 * ヘッダー行を太字で書き込み、データ行を追加し、列幅を自動調整する。
 */

/**
 * 会員一括メール送信。
 * payload:
 *   recipientKeys: string[]              – 送信対象の recipientKey リスト
 *   from: string                         – 送信元メールアドレス（エイリアス含む）
 *   subject: string                      – 件名テンプレート（{{氏名}} {{事業所名}} {{会員番号}}）
 *   body: string                         – 本文テンプレート
 *   commonAttachments?: Array<{name, mimeType, base64}>
 *   individualAttachments?: Record<recipientKey, {name, mimeType, base64}>
 *   useAutoAttach?: boolean              – Drive自動添付を使用するか（デフォルト true）
 *   memberTypes?, memberStatus?, staffStatus?, mailingFilter?, excludeNoEmail?
 *     └── バックエンド側でも再フィルタ（セキュリティ担保）
 */

/**
 * メール送信ログ取得。
 * 閲覧権限は T_システム設定.EMAIL_LOG_VIEWER_ROLE で動的チェック。
 * 設定値: 'MASTER' または 'MASTER,ADMIN' のどちらか。
 */
// gas-src/61_line_post.gs — 公式 LINE の投稿依頼。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ─────────────────────────────────────────────────────────────────────────
// v374.1: 公式LINE投稿依頼（管理者ポータル → LINE 担当者への依頼集約）
// ─────────────────────────────────────────────────────────────────────────

var LINE_POST_STATUS_DRAFT = 'DRAFT';
var LINE_POST_STATUS_REQUESTED = 'REQUESTED';
var LINE_POST_STATUS_POSTED = 'POSTED';
var LINE_POST_TARGET_GENERAL = 'GENERAL';
var LINE_POST_TARGET_TRAINING = 'TRAINING';
var LINE_POST_TEXT_MAX = 500;
var LINE_POST_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
var LINE_POST_ATTACHMENT_KIND_IMAGE = 'IMAGE';
var LINE_POST_ATTACHMENT_KIND_PDF = 'PDF';


// 2026-11-29 docs/337 J2: 開けない・未設定なら作らずに止める（研修と同じ fail-closed）。
// 以前は開けないと黙ってマイドライブ直下に「LINE投稿資材」を作り直し、公開ファイルが個人のドライブへ散った（docs/324 §2 と同じ型）。

/**
 * 設定画面の「公開用の共有ドライブに保存先を設定する」（LINE投稿資材）。管理 action setupLinePostAssetsFolder。
 */


// v376.45: LINE投稿「管理」権限（全件閲覧・投稿済みマーク・状態変更）の判定。
// MASTER または allowedMenus に line-post-manage を持つ session のみ true。



// ── 2026-12-19 書き込みの原則（TRD §3.3 W1〜W8・データ・IF §15.5・docs/340 §8 段 3）──────────────
// - 新規・状態の変更・削除は操作ID 必須。本体の行と操作記録を 1 回の一括書き込みで書く（runRecordedOperation_）
// - 下書きの編集は 1 行の上書きで、記録を付けず差分セルだけを 1 回で書く（commitUnrecordedWrite_）
// - 表は 1 回だけ読む。列が欠けている・同じ ID が 2 行・該当なし・削除済みは、1 セルも書かずに止める
// - 通知メールは書き込みが済んでから送る（鍵は使わない・同時編集は後勝ち・W7）。応答は書いた行から作り、読み直さない
var LINE_POST_TABLE_ = 'T_LINE投稿依頼';

// データの異常（列の欠け・ID の重複）は要確認通知に出してから止める（W6）。通常の入力の誤りは通知しない


// 表を 1 回だけ読み、行番号と元の値を持った行の一覧を返す（W8）

// 対象の行を 1 つに決める。見つからない・2 行ある・削除済みなら止める（W1）

// 行の更新を書き込み計画に予約する（差分セルだけ）。書いた後の行（オブジェクト）を返す


// 入力の確認（DB を読む前に済ませられるもの・W1）


// 下書きの編集（作成中の 1 行の上書き・操作記録なし・データ・IF §15.1 の対象外）

// 新規作成（行を足す操作・操作ID 必須）。v376.45: submitRequest=true なら即「投稿依頼中(REQUESTED)」で作成し通知。


// v376.45: 投稿依頼登録の通知メール（saveLinePostRequest_ の submitRequest と transition 'request' で共用）。
// docs/307 S30/31（2026-10-24）: 結果を返す。以前は通知先が未設定・送信抑止でも黙って「依頼済み」になり、
// 依頼者は担当者に伝わったと思い込んだ。呼び出し元は戻り値を画面へ返す（linePostNotifyOutcome_）。


// 状態の変更（依頼・投稿済み・取り下げ）。状態を進める操作なので操作ID 必須（データ・IF §15.5）

// 削除（論理削除）。状態を進める操作なので操作ID 必須（データ・IF §15.5）
// gas-src/62_roster_designer.gs — 名簿出力のテンプレート。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ─── v372: 名簿出力 Visual Template Designer 用 API ───────────────────────────

/**
 * フィールド辞書: 列ビルダー UI で表示する全候補フィールドのメタ情報。
 * フロントエンドはこの辞書からチェックボックスを生成し、出力列に追加可能。
 * 新フィールド追加時はこの辞書のみ更新すればフロント改修不要。
 */

/**
 * Visual Template Designer 用に会員データをフラット化して返す。
 * 辞書の全キーを raw 文字列で含む（v373.7 までは旧 getMembersForRoster_ と並存していたが現在は唯一の経路）。
 * フロントエンドは row[fieldKey] でアクセスできる。
 */

/**
 * ROSTER_TEMPLATE_LIBRARY_V2 の読み込み（T_システム設定 から JSON 取得）。
 */

var ROSTER_TEMPLATE_LIBRARY_KEY_ = 'ROSTER_TEMPLATE_LIBRARY_V2';

// 2026-12-20 docs/340 §14: 書式の一覧は T_システム設定 の 1 セル（JSON）。鍵の中で 1 回読み、変えた一覧を 1 回の一括書き込みで書く。
// 以前は鍵が無く、2 人が別の書式を同時に保存すると、後の保存が前の保存の書式を一覧から消した（読んでから書くまでの間の取りこぼし）。
// changeFn(一覧) は新しい一覧を返す（確かめて断るときは例外）。返すもの: 書いた後の一覧

// 書式の保存。ID は画面が作る（新しい書式も画面が ID を付けて送る）ので、2 回届いても同じ書式を同じ内容にする。操作ID は当てない（データ・IF §15.11）

// 一覧に書式を入れる（同じ ID があれば置き換え、無ければ足す）。既定（isDefault）は 1 つだけ

// 書式の削除。一覧から外すだけで、2 回届いても結果は同じ（無い ID は何もしない）なので操作ID は当てない（データ・IF §15.11）

// 書式の複製。新しい ID をサーバーが作って足すので、2 回届くと 2 つできる。操作ID 必須（データ・IF §15.11）。
// 記録には新しい書式の ID だけを入れる（一覧・書式の中身を入れない）。同じ操作ID の 2 回目は今の一覧を読んで返す
// gas-src/63_admin_misc.gs — 共有メモ・規程・データの書き出し。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ─── v309: 共有メモ（申し送りホワイトボード）────────────────────────────────


// 2026-12-20 docs/340 §14: 版（バージョン）の確かめと書き込みを同じ鍵の中で 1 回の一括書き込みにした（W1・W2）。
// 以前は鍵が無く、2 人が同じ版から同時に保存すると、両方とも確かめを通って後の保存が前の保存を黙って消した。
// 1 行の上書き保存で、同じ内容の送り直しは版の確かめで「競合」として止まる（2 回書かない）ので、操作ID は当てない（データ・IF §15.11）

// ============================================================
// v376.65（案C Phase 1）: 規程・重要事項マスタ
// 本文の正本は T_規程 の 1 箇所。公開ポータルの入会申込画面と管理設定が同じ行を読む。
// ============================================================

var REGULATION_KINDS = ['NOTICE', 'REGULATION'];
// 対象会員種別は 'ALL' か M_会員種別 の有効なコード（getActiveMemberTypeCodes_）
var REGULATION_TARGET_ALL = 'ALL';

// 初期 seed（従来フロントにハードコードされていた文面をそのまま移行する）。
// 既に行があるときは何もしない＝事務局の改定を上書きしない。
var REGULATION_SEED = [
  { kind: 'NOTICE', title: '会費の返還について', body: '納入後の会費は、いかなる理由があっても返還できません。', url: '', urlLabel: '', target: 'ALL', order: 1 },
  { kind: 'NOTICE', title: '個人情報の利用目的', body: '登録情報は、台帳管理、定例会・研修会等の周知、受付確認、広報発送など、協議会運営に必要な範囲でのみ利用します。', url: '', urlLabel: '', target: 'ALL', order: 2 },
  { kind: 'NOTICE', title: '変更・退会の手続き', body: '登録情報の変更や退会は、協議会ホームページからお手続きください。', url: 'https://sites.google.com/view/starhirakata/%E5%85%A5%E4%BC%9A%E9%80%80%E4%BC%9A?authuser=0', urlLabel: '入会・退会案内を開く', target: 'ALL', order: 3 },
  { kind: 'NOTICE', title: '退会の締切', body: '退会は年度切替前の3月末までに完了してください。手続きがない場合は継続扱いとなり、当該年度の会費納入が必要です。', url: '', urlLabel: '', target: 'ALL', order: 4 },
  { kind: 'REGULATION', title: '協議会の定款', body: '入会前に、協議会の基本規程も確認できます。', url: 'https://sites.google.com/view/starhirakata/%E5%AE%9A%E6%AC%BE?authuser=0', urlLabel: '定款を確認する', target: 'ALL', order: 5 }
];










function seedRegulationsIfEmpty_(ss) {
  var sheet = ss.getSheetByName('T_規程');
  if (!sheet) return;
  if (sheet.getLastRow() >= 2) return; // 既存行があれば触らない
  var now = new Date().toISOString();
  var rows = [];
  for (var i = 0; i < REGULATION_SEED.length; i += 1) {
    var seed = REGULATION_SEED[i];
    rows.push({
      '規程ID': 'REG-' + ('000' + (i + 1)).slice(-3),
      '区分コード': seed.kind,
      'タイトル': seed.title,
      '本文': seed.body,
      '外部リンクURL': seed.url,
      '外部リンク文言': seed.urlLabel,
      '対象会員種別': seed.target,
      '版数': 1,
      '施行日': '',
      '表示順': seed.order,
      '公開フラグ': true,
      '更新者メール': '',
      '削除フラグ': false,
      '作成日時': now,
      '更新日時': now
    });
  }
  appendRowsByHeaders_(ss, 'T_規程', rows);
}


// 規程を表示順で返す。publishedOnly=true のときは公開フラグの立った行だけ（公開ポータル用）。


// 規程ID「REG-数字」の数字（それ以外は 0）。新規の採番に使う（正規表現を使わない・build の罠）

var REGULATION_WRITE_COLUMNS_ = ['規程ID', '区分コード', 'タイトル', '本文', '外部リンクURL', '外部リンク文言', '対象会員種別',
  '版数', '施行日', '表示順', '公開フラグ', '更新者メール', '削除フラグ', '作成日時', '更新日時'];

// 規程の変更（changes: [{ op: 'upsert' | 'delete', item }]）を読んだ表に対する書く計画にする（DB に直接書かない）。
// 保存・削除・一括保存の 3 本が共有する。返すもの: 変更ごとの結果


// 新規追加 / 既存更新。本文・タイトル・リンクが変わったときだけ版数を +1 する
// （Phase 2 の同意記録が「どの版に同意したか」を指せるようにするため）。
// 2026-12-20 docs/340 §14: 新規（行を足す）は操作ID 必須、更新は 1 行の上書きで対象外。1 回の一括書き込み（データ・IF §15.11）。
// 対象会員種別は M_会員種別 の有効なコードで確かめる（計画の中）

// v376.86: 規程の一括保存。設定画面の「一括保存」でまとめて反映するための入口。
//
// 以前は 1 件ごとに saveRegulation / deleteRegulation を呼んでいたため、
// 並べ替え 1 回で 3 往復（保存 2 + 再読込 1）＝ 15〜20 秒かかり、操作のたびに待たされた。
// GAS は 1 呼び出しあたり 1.8〜5 秒の固定オーバーヘッドがある（TRD 第1部 §6）ので、
// 往復回数を減らすことがそのまま体感速度になる。
//
// changes: [{ op: 'upsert' | 'delete', item: {...} }] を順に確かめて計画にし、1 回の一括書き込みで書く。
// 2026-12-20 docs/340 §14: 行を足す・削除を含むので操作ID 必須（データ・IF §15.11）。以前は既存の全行の setValues と追加の行を
// 別々に書き、追加で失敗すると変更だけが残った

// soft delete（削除フラグ）。会員に紐づかないため cascade アーカイブの対象外。
// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須。1 回の一括書き込み（以前は表の全行を書き戻していた）


// dryRun 専用: 検証で作った T_規程 の行を物理削除する（通常運用では soft delete のみ）。


// ============================================================
// v376.68: 汎用データエクスポート（CSV）
//
// 背景（docs/261 T-07）: GCP 移行後は事務局がスプレッドシートを直接開けなくなる。
// 現状の代替手段は一括編集 6 項目と名簿系の出力しかなく、
// 「任意のテーブルを Excel で確認・分析する」手段が無い。移行を待たず GAS 側で先に実装する。
//
// 設計方針:
//   - 出力は CSV（UTF-8 BOM 付き）。Excel でそのまま開けること
//   - 権限は menu 単位 RBAC に載せる（menu: data-export）。MASTER は常に可
//   - **T_認証アカウントは常に出力禁止**（パスワードハッシュ・ソルトを含むため）
//   - ログ系と T_システム設定 は **MASTER 限定**（個人情報・運用値を含むため）
//   - 誰が何を出力したかを監査ログへ残す（個人情報の持ち出し記録）
//   - GCP 移植性: シート読み出しと文字列生成のみ。Firestore へ移しても同一ロジックで動く
// ============================================================

// 常に出力を禁止するテーブル（秘密値を含む）
var EXPORT_FORBIDDEN_TABLES_ = ['T_認証アカウント'];

// MASTER のみ出力できるテーブル（個人情報の追跡記録・運用設定）
var EXPORT_MASTER_ONLY_TABLES_ = [
  'T_監査ログ', 'T_ログイン履歴', 'T_メール送信ログ', 'T_メール送信明細',
  'T_削除ログ', 'T_人物統合ログ', 'T_システム設定',
];

// 1 回の出力で扱う最大行数（GAS の実行時間を超えないための安全弁）
var EXPORT_MAX_ROWS_ = 20000;

// テーブル名から `_archive` を外した「元テーブル名」を返す。
// v376.68 修正: 削除アーカイブ（`<テーブル名>_archive`）は元テーブルと同じ列を持つため、
// **元テーブルと同じ制限を適用しなければならない**。
// 実際に `T_認証アカウント_archive` がパスワードハッシュ・ソルトを保持したまま
// 出力対象に混入していた（live 確認で検出）。



// 出力可能なテーブル一覧を返す。権限に応じて masterOnly を落とす。

// CSV の 1 セルをエスケープする（RFC 4180）。
// 先頭が = + - @ の場合は数式として解釈されないよう ' を前置する（CSV インジェクション対策）。

// 出力の事実を T_監査ログ へ残す（列構成はロールの監査ログと同一）。
// 中身は残さず、テーブル名・行数・条件のみ記録する（持ち出し記録が目的）。

// 2026-12-20 operator 判断: 宛名リスト（住所の持ち出し）の出力も T_監査ログ へ残す。
// 誰が・どの条件（発送の区分）で・何件出したかだけ。住所・氏名は残さない。書けなければ false（出力は止めない）

// 指定テーブルを CSV 文字列で返す。
// gas-src/70_officers_claims.gs — 役員・口座・支払い・請求。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ============================================================
// v295: 役員管理 — マスタ管理 / 役員割当て / 口座 / 支払い
// ============================================================

// ---------- 役員マスタデータ一括取得 ----------

function getOfficerMasterData_() {
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var orgs = getRowsAsObjects_(ss, 'M_組織マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var roles = getRowsAsObjects_(ss, 'M_役職マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var paymentTypes = getRowsAsObjects_(ss, 'M_支払い種別マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var workCategories = getRowsAsObjects_(ss, 'M_業務分類').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  return { organizations: orgs, roles: roles, paymentTypes: paymentTypes, workCategories: workCategories };
}

// 2026-11-29（docs/307 B20・RD BR-09）: 入口の振り分け。管理者の経路は従来どおり全列を返す。
// 会員の経路は現役役員だけに、請求フォームが使う列だけを返す（支払い種別は使わないので返さない）。
// 以前は会員側の許可リストにあるだけで、役員でない会員にも 4 マスタを全列返していた。
// 削除されていない行は有効でなくても返す（過去の請求の組織名・業務分類名を表示するため）。
// 管理者かどうかは配信の境界（APP_SECURITY_BOUNDARY）で決める。payload の __adminSession は
// 依頼側が書き込めてしまう（会員 split では上書きされない）ので、判定に使わない。
function getOfficerMasterDataForRequest_(payload) {
  var p = payload || {};
  if (APP_SECURITY_BOUNDARY === 'admin') return getOfficerMasterData_();
  var session = p.__memberSession;
  var memberId = String((session && session.memberId) || '').trim();
  var staffId = String((session && session.staffId) || '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');
  if (!isActiveOfficer_(memberId, staffId, getOrCreateDatabase_())) {
    throw new Error('請求の選択肢は役員のみ取得できます。');
  }
  var all = getOfficerMasterData_();
  function pick(rows, keys) {
    return (rows || []).map(function(r) {
      var out = {};
      for (var i = 0; i < keys.length; i += 1) {
        if (Object.prototype.hasOwnProperty.call(r, keys[i])) out[keys[i]] = r[keys[i]];
      }
      return out;
    });
  }
  return {
    organizations: pick(all.organizations, ['組織コード', '組織名', '表示順', '全役員表示フラグ', '有効フラグ', '削除フラグ']),
    roles: pick(all.roles, ['役職コード', '役職名', '組織コード', '表示順', '有効フラグ', '削除フラグ']),
    paymentTypes: [],
    workCategories: pick(all.workCategories, ['業務分類コード', '業務分類名', '組織コード', '単価', '表示順', '有効フラグ', '削除フラグ']),
  };
}

// ---------- マスタの書き込み（2026-12-20・TRD §3.3 W1〜W8・データ・IF §15.9・docs/340 §12）----------
// 保存は操作ID の対象外（データ・IF §15.1 のマスタ）。鍵の中でコードの行を探し、無ければ行を足し、あれば変わったセルだけを書く。
// 鍵の中で探すので、2 回届いても 2 回目は同じ値の上書きになり、行は 1 つ。1 回の一括書き込み（記録なし）。
// 削除は操作ID 必須（状態を進める・D4）。使われていないかの確認と削除フラグを、鍵の中・1 回の一括書き込みで。
// マスタのキャッシュの消去は書けた後・鍵の外（W5）。
var OFFICER_MASTER_ANOMALY_LABEL_ = '役員のマスタ';

// コードの行（削除済みも含む）。同じコードが 2 行あればデータの異常で止める（W6）

// 保存（記録なし）。checkFn(ss) は鍵の中で参照先（組織）を確かめる。戻り値は「行を足したか」

// 削除（記録つき）。checkFn(ss) は鍵の中で使われていないかを確かめる

// 参照先の組織（削除されていないもの）があるか

// ---------- M_組織マスタ CRUD ----------



// ---------- M_役職マスタ CRUD ----------



// ---------- M_支払い種別マスタ CRUD ----------



// ---------- M_業務分類 CRUD ----------



// ---------- 役員ステータス確認ヘルパー ----------

// 役員まわりで人物（会員ID か 職員ID）を参照する表。紐づけ変更・人物の統合はこの 4 表をまとめて付け替える。
var OFFICER_PERSON_TABLES_ = ['T_役員', 'T_振込口座', 'T_請求', 'T_支払い'];

// 2026-10-25: 役員まわり（T_役員・T_振込口座・T_請求・T_支払い）の人物の参照を 1 か所で決める。
// 個人・賛助会員は会員ID、事業所職員は職員ID だけで人を指す（XOR）。事業所職員のセッションは会員ID に
// 事業所の会員ID も持つが、人を決めるのは職員ID。以前は約 20 の関数がこの判定を個別に書き、
// 支払いだけ職員を扱えなかった（docs/307 F31）。判定はここを通す（test:officer-person が直書きを落とす）。
function officerPersonRef_(memberId, staffId) {
  var sid = String(staffId || '').trim();
  if (sid) return { memberId: '', staffId: sid };
  return { memberId: String(memberId || '').trim(), staffId: '' };
}

function officerPersonKey_(memberId, staffId) {
  var ref = officerPersonRef_(memberId, staffId);
  if (ref.staffId) return 'staff:' + ref.staffId;
  return ref.memberId ? 'member:' + ref.memberId : '';
}

// 行（会員ID・職員ID 列を持つ）がこの人物のものか
function rowBelongsToOfficerPerson_(row, memberId, staffId) {
  var key = officerPersonKey_(memberId, staffId);
  return !!key && officerPersonKey_(row['会員ID'], row['職員ID']) === key;
}

// 人物の表示名と所属（会員・職員の行から引く）

// v297: memberId（個人/賛助）または staffId（事業所職員）のいずれかでチェック
// officerRows（任意）: 同じリクエストで読んだ T_役員 の行（読み直さない・TRD §3.3 W8）
function isActiveOfficer_(memberId, staffId, ss, officerRows) {
  var officers = (officerRows || getRowsAsObjects_(ss, 'T_役員')).filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    if (r['退任日'] && String(r['退任日'] || '') !== '') return false;
    return rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  return officers.length > 0;
}

// ---------- T_役員 管理 ----------


// 役員の書き込み（2026-12-20・docs/340 §12）。割当て・退任は操作ID 必須、役員情報の編集は対象外（1 行の上書き）。
// どれも鍵の中で、読む → 確かめる → 1 回の一括書き込み。キャッシュの消去は書けた後・鍵の外。
var OFFICER_ANOMALY_LABEL_ = '役員';

// 役員ID の行（削除されていないもの）。同じ役員ID が 2 行あればデータの異常で止める




// ---------- T_振込口座 管理 ----------

function getBankAccount_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var rows = getRowsAsObjects_(ss, 'T_振込口座').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  return rows.length > 0 ? rows[0] : null;
}

// ── 振込口座・活動報告と経費請求の書き込み（2026-12-20・TRD §3.3 W1〜W8・データ・IF §15.7・docs/340 §10）────
// 会員の口座・請求・添付と、管理の口座・承認・却下・削除の 10 本が共有する。
// - 操作ID 必須。鍵の中で、読む → 確かめる → 計画 → 本体の行と操作記録を 1 回の一括書き込み（runRecordedOperation_）
// - 状態の確認は計画の中（同じ操作ID の 2 回目は確かめずに前の結果を返す）。入力の形は鍵を取る前に確かめる
// - キャッシュの消去・Drive の操作は書けた後・鍵の外（W5）。結果の要約に口座番号・名義・金額・内容・ファイル名を入れない
// - initializeSchemaIfNeeded_ は鍵を取る前に呼ぶ（中で同じスクリプトの鍵を取って手放すため）
// ※ build pruner の罠を避けるため、正規表現リテラルと引数名 action を使わない（gas-admin-tool §4）
var CLAIM_TABLE_ = 'T_請求';
var BANK_ACCOUNT_TABLE_ = 'T_振込口座';
var CLAIM_BASE_COLUMNS_ = ['請求ID', '会員ID', '職員ID', '請求状態', '削除フラグ', '更新日時'];
var CLAIM_CONTENT_COLUMNS_ = ['役職コード', '組織コード', '種別コード', '請求金額', '活動日', '活動内容', '添付ファイルURL'];
var CLAIM_DECISION_COLUMNS_ = ['承認者メール', '承認日時', '却下理由'];
var BANK_ACCOUNT_COLUMNS_ = ['口座ID', '会員ID', '職員ID', '金融機関名', '金融機関コード', '支店名', '支店コード', '口座種別', '口座番号', '口座名義カナ', '備考', '削除フラグ', '作成日時', '更新日時'];
// runRecordedOperation_ が「一括書き込みが拒否された（何も書いていない）」ときに返す文面の一部。
// 添付のアップロードで、作ったファイルを片付けてよいか（行が指していないと言えるか）の判定にだけ使う
var OFFICER_MONEY_NOT_APPLIED_TEXT_ = 'データは変わっていません';

// 鍵の中で、記録つきの 1 操作を実行する。planFn(tx, ss) は確かめてから計画に積み、結果の要約（個人情報なし）を返す
function runOfficerMoneyWrite_(payload, actionName, planFn) {
  var operationId = normalizeOperationId_(payload && payload.operationId);
  var actorId = operationActorOf_(payload);
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    return runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: actionName, boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) { return planFn(tx, ss); });
  } finally {
    lock.releaseLock();
  }
}

// 応答: 結果の要約 + 書けた後の作用の結果 + operationId・alreadyApplied（データ・IF §15.7）
function officerMoneyAnswer_(outcome, extra) {
  return Object.assign({}, outcome.result, extra || {}, { operationId: outcome.operationId, alreadyApplied: outcome.alreadyApplied });
}

// データの異常（列の欠け・ID の重複）は要確認通知に出してから止める（W6）。通常の入力の誤りは通知しない
// label（任意）: 要確認通知の「手続種別」（年会費・役員・マスタでも使う）
function failOfficerMoneyAnomaly_(ss, message, label) {
  notifyMembershipChatSafely_(ss, 'ANOMALY', {
    '手続種別': label || '役員の振込口座・請求',
    '異常内容': message + ' 管理者がデータ構造を確認してください。',
  });
  throw new Error(message + ' 管理者に連絡してください（データは変わっていません）。');
}

function assertOfficerMoneyColumns_(ss, tableName, headers, names, label) {
  var missing = [];
  for (var i = 0; i < names.length; i += 1) if (headers.indexOf(names[i]) < 0) missing.push(names[i]);
  if (missing.length) failOfficerMoneyAnomaly_(ss, '表「' + tableName + '」に列「' + missing.join('」「') + '」がありません。', label);
}

// 読んだ行（found: { index, row }。行の位置 index はシートの index + 2 行目）の列を変える計画を積む（差分セルだけ）。
// changes の列が表に無ければ書かない（必須の列は呼ぶ側が assertOfficerMoneyColumns_ で確かめる）
function txUpdateOfficerMoneyRow_(tx, tableName, found, changes) {
  var headers = txHeaders_(tx, tableName);
  var orig = headers.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  var next = orig.slice();
  Object.keys(changes).forEach(function(key) {
    var c = headers.indexOf(key);
    if (c >= 0) next[c] = changes[key];
  });
  txUpdateRow_(tx, tableName, found.index + 2, orig, next);
}

// 数字だけで minLen〜maxLen 文字か（正規表現を使わない）
function isDigitsOfLength_(s, minLen, maxLen) {
  if (s.length < minLen || s.length > maxLen) return false;
  for (var i = 0; i < s.length; i += 1) {
    var ch = s.charCodeAt(i);
    if (ch < 48 || ch > 57) return false;
  }
  return true;
}

// 口座の入力を整えて確かめる。画面（OfficerManagement・OfficerStatusCard）と同じ形を確かめる。画面の検査だけを防御にしない（AGENTS §6）
function bankAccountFieldsFromPayload_(payload) {
  var f = {
    bankName: String(payload.bankName || '').trim(),
    bankCode: String(payload.bankCode || '').trim(),
    branchName: String(payload.branchName || '').trim(),
    branchCode: String(payload.branchCode || '').trim(),
    accountType: String(payload.accountType || '普通').trim(),
    accountNumber: String(payload.accountNumber || '').trim(),
    accountHolderKana: String(payload.accountHolderKana || '').trim(),
    note: String(payload.note || '').trim(),
  };
  if (!isDigitsOfLength_(f.bankCode, 4, 4)) throw new Error('金融機関コードは4桁の数字で入力してください。');
  if (!isDigitsOfLength_(f.branchCode, 3, 3)) throw new Error('支店コードは3桁の数字で入力してください。');
  if (!isDigitsOfLength_(f.accountNumber, 1, 7)) throw new Error('口座番号は1〜7桁の数字で入力してください。');
  return f;
}

// その人の削除されていない口座（最初の 1 行・今どおり）。{ index, row } か null
function findActiveBankAccount_(ss, person) {
  var rows = getRowsAsObjects_(ss, BANK_ACCOUNT_TABLE_);
  for (var i = 0; i < rows.length; i += 1) {
    if (toBoolean_(rows[i]['削除フラグ'])) continue;
    if (rowBelongsToOfficerPerson_(rows[i], person.memberId, person.staffId)) return { index: i, row: rows[i] };
  }
  return null;
}

// 口座の保存を計画に積む（無ければ行を足し、あれば差分セル）。person は officerPersonRef_ 済み
function planBankAccountSave_(tx, ss, person, fields) {
  assertOfficerMoneyColumns_(ss, BANK_ACCOUNT_TABLE_, txHeaders_(tx, BANK_ACCOUNT_TABLE_), BANK_ACCOUNT_COLUMNS_);
  var found = findActiveBankAccount_(ss, person);
  var nowIso = new Date().toISOString();
  var values = {
    '会員ID': person.memberId, '職員ID': person.staffId,
    '金融機関名': fields.bankName, '金融機関コード': fields.bankCode,
    '支店名': fields.branchName, '支店コード': fields.branchCode,
    '口座種別': fields.accountType, '口座番号': fields.accountNumber,
    '口座名義カナ': fields.accountHolderKana, '備考': fields.note,
    '削除フラグ': false, '更新日時': nowIso,
  };
  if (found) {
    if (!found.row['作成日時']) values['作成日時'] = nowIso;
    txUpdateOfficerMoneyRow_(tx, BANK_ACCOUNT_TABLE_, found, values);
    return { accountId: String(found.row['口座ID'] || ''), created: false };
  }
  var accountId = Utilities.getUuid();
  txAppend_(tx, BANK_ACCOUNT_TABLE_, Object.assign({ '口座ID': accountId, '作成日時': nowIso }, values));
  return { accountId: accountId, created: true };
}

// 管理画面の口座の保存（saveAdminBankAccount・対象の人は payload の memberId / staffId）

// 管理画面の口座の削除（deleteAdminBankAccount・削除フラグ）

// 会員自身の役員ステータス + 口座取得（会員ポータル用）
// processApiRequest で sessionToken 検証済み → memberId・staffId が確定済み
function getMemberOfficerStatus_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var isOfficer  = isActiveOfficer_(memberId, staffId, ss);
  var activeRoles = [];

  if (isOfficer) {
    var officers = getRowsAsObjects_(ss, 'T_役員').filter(function(r) {
      if (toBoolean_(r['削除フラグ'])) return false;
      if (r['退任日'] && String(r['退任日'] || '') !== '') return false;
      return rowBelongsToOfficerPerson_(r, memberId, staffId);
    });
    var roleMap = {};
    getRowsAsObjects_(ss, 'M_役職マスタ').forEach(function(r) { roleMap[String(r['役職コード'] || '')] = r; });
    var orgMap = {};
    getRowsAsObjects_(ss, 'M_組織マスタ').forEach(function(o) { orgMap[String(o['組織コード'] || '')] = o; });

    activeRoles = officers.map(function(o) {
      var role = roleMap[String(o['役職コード'] || '')] || {};
      var org  = orgMap[String(o['組織コード']  || '')] || {};
      return {
        officerId:        o['役員ID'],
        roleCode:         o['役職コード'],
        roleName:         String(role['役職名'] || ''),
        organizationCode: o['組織コード'],
        organizationName: String(org['組織名']  || ''),
        appointedDate:    o['就任日'],
      };
    });
  }

  var bankAccount = isOfficer ? getBankAccount_(officerPersonRef_(memberId, staffId)) : null;
  return { isOfficer: isOfficer, activeRoles: activeRoles, bankAccount: bankAccount };
}

function getOfficerSelectableOrganizationCodes_(memberId, staffId, ss, officerRows) {
  var codes = {};
  (officerRows || getRowsAsObjects_(ss, 'T_役員')).forEach(function(r) {
    if (toBoolean_(r['削除フラグ'])) return;
    if (r['退任日'] && String(r['退任日'] || '') !== '') return;
    if (rowBelongsToOfficerPerson_(r, memberId, staffId) && r['組織コード']) codes[String(r['組織コード'])] = true;
  });
  getRowsAsObjects_(ss, 'M_組織マスタ').forEach(function(o) {
    if (toBoolean_(o['削除フラグ']) || !toBoolean_(o['有効フラグ'])) return;
    if (toBoolean_(o['全役員表示フラグ'])) codes[String(o['組織コード'])] = true;
  });
  return codes;
}

function normalizeClaimRecord_(record) {
  var out = Object.assign({}, record);
  if (!String(out['請求種別'] || '').trim()) out['請求種別'] = 'EXPENSE_CLAIM';
  if (!String(out['数量'] || '').trim()) out['数量'] = 1;
  if (!String(out['単価'] || '').trim()) out['単価'] = Number(out['請求金額'] || 0);
  if (!String(out['業務分類コード'] || '').trim()) out['業務分類コード'] = '';
  // 活動日はシートで日付の値になる（文字列の日付も日付として書くため）。そのまま返すと
  // 画面に UTC の時刻（東京の前日の 15 時）が出る。東京の日付の文字列にして返す。
  if (Object.prototype.toString.call(out['活動日']) === '[object Date]') {
    out['活動日'] = Utilities.formatDate(out['活動日'], 'Asia/Tokyo', 'yyyy-MM-dd');
  }
  return out;
}

function saveMemberBankAccount_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');
  var fields = bankAccountFieldsFromPayload_(payload);
  var person = officerPersonRef_(memberId, staffId);
  // 役員かどうかは計画の中で確かめる（同じ操作ID の 2 回目は確かめずに前の結果を返す・docs/340 §10）
  var outcome = runOfficerMoneyWrite_(payload, 'saveMyBankAccount', function(tx, ss) {
    if (!isActiveOfficer_(memberId, staffId, ss)) throw new Error('役員のみ口座情報を登録できます。');
    return planBankAccountSave_(tx, ss, person, fields);
  });
  return officerMoneyAnswer_(outcome);
}

// ---------- T_支払い / T_支払い明細 / T_請求 管理 ----------


// 支払いの書き込み（2026-12-20・docs/340 §12・データ・IF §15.9）。登録・削除とも操作ID 必須。
// 鍵の中で、読む → 確かめる → 支払い・明細・請求の状態・操作記録を 1 回の一括書き込み。
// 結果の要約に金額・口座・備考を入れない。キャッシュの消去は書けた後・鍵の外。
var PAYMENT_TABLE_ = 'T_支払い';
var PAYMENT_LINE_TABLE_ = 'T_支払い明細';
var PAYMENT_ANOMALY_LABEL_ = '役員への支払い';

// 請求ID の行（削除されていないもの）。同じ請求ID が 2 行あればデータの異常で止める



// ============================================================
// v296: 請求管理 — Drive フォルダ / 請求 CRUD / ファイル管理
// ============================================================

var CLAIM_ALLOWED_MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
var CLAIM_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// ---------- Drive フォルダ ----------

function getOrCreateClaimAttachmentFolder_(ss) {
  var storedId = ss ? getSystemSettingValue_(ss, 'CLAIM_ATTACHMENT_FOLDER_ID') : '';
  if (storedId && String(storedId).trim()) {
    var opened = null;
    try { opened = DriveApp.getFolderById(String(storedId).trim()); } catch (e) {
      Logger.log('getOrCreateClaimAttachmentFolder_: stored ID invalid, recreating. ' + e.message);
    }
    // 2026-11-29 docs/337 §3.6: 個人情報を含むので、公開用の共有ドライブを指していたら止める（確かめられないときも止める）
    if (opened) {
      assertFolderNotInPublicDrive_(opened.getId(), '請求添付ファイル');
      return opened;
    }
  }
  var newFolder = DriveApp.getRootFolder().createFolder('請求添付ファイル');
  newFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  var newFolderId = newFolder.getId();
  PropertiesService.getScriptProperties().setProperty('CLAIM_ATTACHMENT_FOLDER_ID', newFolderId);
  try {
    batchUpsertSystemSettings_(ss, [{ key: 'CLAIM_ATTACHMENT_FOLDER_ID', value: newFolderId, description: '請求添付ファイル保存先 Google Drive フォルダ ID' }]);
  } catch (e) { Logger.log('getOrCreateClaimAttachmentFolder_: batchUpsert failed: ' + e.message); }
  Logger.log('getOrCreateClaimAttachmentFolder_: created ' + newFolderId);
  return newFolder;
}

// ---------- 請求 CRUD ----------

// 会員マイページの本人（セッションから決める。payload の申告は信じない）
function claimSessionPerson_(payload) {
  var ms = (payload && payload.__memberSession) || {};
  return { memberId: String(ms.memberId || '').trim(), staffId: String(ms.staffId || '').trim() };
}

// 請求の行を探す。同じ請求ID が 2 行ならデータの異常で止める。無い・削除済みは「見つかりません」
function findClaimForWrite_(tx, ss, claimId) {
  assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), CLAIM_BASE_COLUMNS_);
  var rows = getRowsAsObjects_(ss, CLAIM_TABLE_);
  var found = null;
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i]['請求ID'] || '') !== claimId) continue;
    if (found) failOfficerMoneyAnomaly_(ss, '表「' + CLAIM_TABLE_ + '」に同じ請求IDの行が 2 行あります。');
    found = { index: i, row: rows[i] };
  }
  if (!found || toBoolean_(found.row['削除フラグ'])) throw new Error('請求が見つかりません。');
  return found;
}

function parseClaimAttachments_(json) {
  var text = String(json || '');
  if (!text) return [];
  try {
    var parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

// 請求の提出・申請中の編集（submitClaim・docs/340 §10・データ・IF §15.7）
function saveClaim_(payload) {
  var person = claimSessionPerson_(payload);
  if (!person.memberId && !person.staffId) throw new Error('セッション情報が無効です。');

  var claimId  = String(payload.claimId  || '').trim();
  var claimType = String(payload.claimType || payload['請求種別'] || 'EXPENSE_CLAIM').trim();
  if (claimType !== 'ACTIVITY_REPORT' && claimType !== 'EXPENSE_CLAIM') claimType = 'EXPENSE_CLAIM';
  var roleCode = String(payload.roleCode || '').trim();
  var orgCode  = String(payload.organizationCode || '').trim();
  var typeCode = String(payload.typeCode || '').trim();
  var categoryCode = String(payload.workCategoryCode || payload.categoryCode || '').trim();
  var amount   = Number(payload.amount   || 0);
  var quantity = 1;
  var actDate  = String(payload.activityDate        || '').trim();
  var actDesc  = String(payload.activityDescription || '').trim();
  var declared = (payload.attachmentsJson && Array.isArray(payload.attachmentsJson)) ? payload.attachmentsJson : [];

  if (!orgCode)              throw new Error('活動部（組織）は必須です。');
  if (!actDate)              throw new Error('活動日は必須です。');
  if (claimType === 'EXPENSE_CLAIM') {
    if (amount <= 0) throw new Error('請求金額は1円以上を入力してください。');
    if (!actDesc || actDesc.length < 5) throw new Error('請求内容は5文字以上入力してください。');
    if (declared.length <= 0) throw new Error('経費請求には領収書等の添付ファイルが必要です。');
  }
  if (claimType === 'ACTIVITY_REPORT' && !categoryCode) throw new Error('業務分類は必須です。');

  var outcome = runOfficerMoneyWrite_(payload, 'submitClaim', function(tx, ss) {
    // 役員チェック（T_役員 は 1 回だけ読む・W8）
    var officerRows = getRowsAsObjects_(ss, 'T_役員');
    if (!isActiveOfficer_(person.memberId, person.staffId, ss, officerRows)) throw new Error('役員のみ請求を提出できます。');
    var selectableOrgs = getOfficerSelectableOrganizationCodes_(person.memberId, person.staffId, ss, officerRows);
    if (!selectableOrgs[orgCode]) throw new Error('選択できない活動部です。');

    // 2026-10-02: 役職コードを payload のまま T_請求 へ書いていた（docs/294 §2-6）。
    if (roleCode && !isKnownMasterCode_(ss, 'M_役職マスタ', roleCode)) {
      throw new Error('指定された役職が見つかりません。');
    }

    var attachmentsJson = '';
    var unitPrice = amount;
    var rowTypeCode = typeCode;
    var rowCategoryCode = categoryCode;
    var rowAmount = amount;
    var rowDesc = actDesc;
    if (claimType === 'EXPENSE_CLAIM') {
      // 2026-10-02: 添付は件数しか見ておらず、アップロード済みのファイルに対応しているか
      // 確かめていなかった（docs/294 §2-5）。BR-09 は「保存時にサーバー側でも添付の有無を
      // 検証する」と定めており、件数だけでは成立しない。実体を引けるかどうかで判定する。
      // 2026-10-13: 存在するかだけでなく、請求の添付フォルダにあるファイルかを確かめる。
      // 以前は画面から送られた任意の fileId（他人の領収書・無関係なファイル）を付けられた。
      var claimFolderId = getOrCreateClaimAttachmentFolder_(ss).getId();
      var verifiedAttachments = [];
      for (var ai = 0; ai < declared.length; ai += 1) {
        var fileId = String((declared[ai] && declared[ai].fileId) || '').trim();
        if (!fileId) throw new Error('添付ファイルの情報が不正です。アップロードし直してください。');
        var inClaimFolder = false;
        var claimFile = null;
        try {
          claimFile = DriveApp.getFileById(fileId);
          var parents = claimFile.getParents();
          while (parents.hasNext()) { if (parents.next().getId() === claimFolderId) { inClaimFolder = true; break; } }
        } catch (attachErr) {
          throw new Error('添付ファイルが見つかりません。アップロードし直してください。');
        }
        if (!inClaimFolder) throw new Error('添付ファイルが見つかりません。アップロードし直してください。');
        // URL・形式は画面の値ではなく Drive の実体から取る（任意の URL を保存させない）
        verifiedAttachments.push({
          name: String(declared[ai].name || claimFile.getName()),
          url: claimFile.getUrl(),
          fileId: fileId,
          mimeType: claimFile.getMimeType(),
          uploadedAt: String(declared[ai].uploadedAt || ''),
        });
      }
      attachmentsJson = verifiedAttachments.length > 0 ? JSON.stringify(verifiedAttachments) : '';
      rowCategoryCode = '';
    } else {
      var category = findRowByColumnValue_(ss.getSheetByName('M_業務分類'), '業務分類コード', categoryCode);
      if (!category || toBoolean_(category.row[category.columns['削除フラグ']]) || !toBoolean_(category.row[category.columns['有効フラグ']])) {
        throw new Error('指定された業務分類が見つかりません。');
      }
      var categoryOrg = String(category.row[category.columns['組織コード']] || '');
      if (categoryOrg !== orgCode) throw new Error('活動部と業務分類の組み合わせが正しくありません。');
      unitPrice = Number(category.row[category.columns['単価']] || 0);
      rowAmount = unitPrice;
      rowTypeCode = '';
      rowDesc = String(category.row[category.columns['業務分類名']] || '');
    }

    assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), CLAIM_BASE_COLUMNS_.concat(CLAIM_CONTENT_COLUMNS_));
    var nowIso = new Date().toISOString();
    // 請求種別・業務分類コード・単価・数量は列があるときだけ書く（今どおり・古い表を止めない）
    var content = {
      '役職コード': roleCode, '組織コード': orgCode, '種別コード': rowTypeCode,
      '請求種別': claimType, '業務分類コード': rowCategoryCode, '単価': unitPrice, '数量': quantity,
      '請求金額': rowAmount, '活動日': actDate, '活動内容': rowDesc, '更新日時': nowIso,
    };
    if (claimId) {
      // 更新（申請中のみ可・本人の請求だけ）
      var found = findClaimForWrite_(tx, ss, claimId);
      if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求は編集できません。');
      if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中以外の請求は編集できません。');
      if (attachmentsJson) content['添付ファイルURL'] = attachmentsJson;
      txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, content);
      return { claimId: claimId, created: false };
    }
    var newClaimId = Utilities.getUuid();
    var ref = officerPersonRef_(person.memberId, person.staffId);
    txAppend_(tx, CLAIM_TABLE_, Object.assign({
      '請求ID': newClaimId, '会員ID': ref.memberId, '職員ID': ref.staffId,
      '添付ファイルURL': attachmentsJson, '請求状態': '申請中', '却下理由': '', '承認者メール': '', '承認日時': '',
      '削除フラグ': false, '作成日時': nowIso,
    }, content));
    return { claimId: newClaimId, created: true };
  });
  if (!outcome.alreadyApplied) clearAllDataCache_();
  return officerMoneyAnswer_(outcome);
}

function getMyClaims_(payload) {
  var memberId = String((payload.__memberSession && payload.__memberSession.memberId) ? payload.__memberSession.memberId : '').trim();
  var staffId  = String((payload.__memberSession && payload.__memberSession.staffId)  ? payload.__memberSession.staffId  : '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var claims = getRowsAsObjects_(ss, 'T_請求').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  return claims.map(normalizeClaimRecord_).sort(function(a, b) { return (b['作成日時'] || '').localeCompare(a['作成日時'] || ''); });
}


// 管理画面の請求の承認・却下・削除（approveClaim・rejectClaim・adminDeleteClaim）が共有する。
// changesFn(found, nowIso) は確かめてから変える列を返す



// 会員の取下げ（deleteMyClaim・本人の申請中の請求だけ）
function deleteMyClaim_(payload) {
  var person = claimSessionPerson_(payload);
  var claimId  = String(payload.claimId || '').trim();
  if (!person.memberId && !person.staffId) throw new Error('セッション情報が無効です。');
  if (!claimId)  throw new Error('請求IDは必須です。');
  var outcome = runOfficerMoneyWrite_(payload, 'deleteMyClaim', function(tx, ss) {
    var found = findClaimForWrite_(tx, ss, claimId);
    if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求は削除できません。');
    if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中の請求のみ取り下げできます。');
    txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, { '削除フラグ': true, '更新日時': new Date().toISOString() });
    return { deleted: true, claimId: claimId };
  });
  if (!outcome.alreadyApplied) clearAllDataCache_();
  return officerMoneyAnswer_(outcome);
}


// ---------- 添付ファイル管理 ----------

// data URL の先頭（data:…;base64,）を外す（正規表現を使わない）
function stripDataUrlPrefix_(s) {
  if (s.indexOf('data:') !== 0) return s;
  var marker = s.indexOf(';base64,');
  return marker >= 0 ? s.slice(marker + 8) : s;
}

// 添付のアップロード（uploadClaimAttachment・docs/340 §10.3）。
// Drive のファイルは一括書き込みに入らないので、失敗しても行は残らず、残るのは高々非公開のファイル 1 つになる順にする:
//   確かめる → ファイルを非公開で作る → 請求の行の添付の列（保存前の請求は操作記録だけ）を 1 回で書く → 鍵の外で公開
function uploadClaimAttachment_(payload) {
  var person = claimSessionPerson_(payload);
  var claimId  = String(payload.claimId  || '').trim();
  var base64   = stripDataUrlPrefix_(String(payload.base64 || ''));
  var filename = String(payload.filename || 'attachment');
  var mimeType = String(payload.mimeType || 'application/octet-stream');

  // MIMEタイプ検証
  if (CLAIM_ALLOWED_MIMES.indexOf(mimeType) === -1) {
    throw new Error('許可されていないファイル形式です。PDF・JPG・PNG のみアップロードできます。');
  }
  // サイズ検証
  var bytes = Utilities.base64Decode(base64);
  if (bytes.length > CLAIM_MAX_BYTES) {
    throw new Error('ファイルサイズが 10MB を超えています。');
  }
  // 2026-10-13: 役員かどうか・請求の所有者かどうかを、ファイルを作る前に確かめる。
  if (!person.memberId && !person.staffId) throw new Error('ログインが必要です。');

  var created = null;  // このリクエストで作ったファイル
  var planned = false; // 計画を積み終えた（この後の失敗は一括書き込みの失敗）
  var outcome;
  try {
    outcome = runOfficerMoneyWrite_(payload, 'uploadClaimAttachment', function(tx, ss) {
      if (!isActiveOfficer_(person.memberId, person.staffId, ss)) throw new Error('役員のみ添付ファイルをアップロードできます。');
      var found = null;
      if (claimId) {
        found = findClaimForWrite_(tx, ss, claimId);
        assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), ['添付ファイルURL']);
        if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求にはファイルを追加できません。');
        if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中以外の請求にはファイルを追加できません。');
      }
      // 保存先は非公開のフォルダ。公開（リンクを知っている全員）は書けた後に鍵の外で行う
      created = getOrCreateClaimAttachmentFolder_(ss).createFile(Utilities.newBlob(bytes, mimeType, filename));
      var uploadedAt = new Date().toISOString();
      if (found) {
        var attachments = parseClaimAttachments_(found.row['添付ファイルURL']);
        attachments.push({ name: filename, url: created.getUrl(), fileId: created.getId(), mimeType: mimeType, uploadedAt: uploadedAt });
        txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, { '添付ファイルURL': JSON.stringify(attachments), '更新日時': uploadedAt });
      }
      planned = true;
      // 結果の要約にファイル名・URL を入れない（データ・IF §15.7）
      return { fileId: created.getId(), mimeType: mimeType, uploadedAt: uploadedAt, claimId: claimId };
    });
  } catch (e) {
    if (created) settleUnwrittenClaimAttachment_(created, planned, e, String(payload.operationId || ''));
    throw e;
  }

  // 書けた（または同じ操作ID の 2 回目）。公開の設定は冪等なので 2 回目でも確かめ直す
  var file = created;
  if (!file) {
    try { file = DriveApp.getFileById(String(outcome.result.fileId || '')); } catch (openErr) { file = null; }
  }
  var extra = { name: file ? String(file.getName() || filename) : filename, url: file ? file.getUrl() : '' };
  try {
    if (!file) throw new Error('添付ファイルを開けませんでした。');
    if (!file.isTrashed()) file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {
    console.error('[uploadClaimAttachment] 添付ファイルを公開にできませんでした（ファイルID ' + String(outcome.result.fileId || '') + '）');
    extra.sharingFailed = true;
  }
  return officerMoneyAnswer_(outcome, extra);
}

// 書けなかった（または書けたか分からない）ときに、作ったファイルを片付けるか知らせる（docs/340 §10.3）
function settleUnwrittenClaimAttachment_(file, planned, err, operationId) {
  var fileId = String(file.getId() || '');
  var notApplied = !planned || String((err && err.message) || '').indexOf(OFFICER_MONEY_NOT_APPLIED_TEXT_) >= 0;
  if (notApplied) {
    // 行は書かれていない（計画の途中で止まった・一括書き込みが拒否された）。どこからも指されないので消す
    try {
      file.setTrashed(true);
      return;
    } catch (trashErr) {
      console.error('[uploadClaimAttachment] 書けなかった添付ファイルをゴミ箱へ移せませんでした（ファイルID ' + fileId + '）');
    }
  } else {
    // 結果が不明。行が指しているかもしれないので消さない（非公開のまま）
    console.error('[uploadClaimAttachment] 書けたか分からない添付ファイルを残しました（操作ID ' + operationId + '・ファイルID ' + fileId + '）');
  }
  notifyMembershipChatSafely_(getOrCreateDatabase_(), 'ANOMALY', {
    '手続種別': '役員の請求の添付ファイル',
    '異常内容': (notApplied ? '保存できなかった添付ファイルをゴミ箱へ移せず、非公開のまま残っています'
      : '添付ファイルを保存できたか確かめられず、非公開のファイルが残っています')
      + '（操作ID ' + operationId + '・ファイルID ' + fileId + '）。どの請求の添付にも無ければ Drive から削除してください。',
  });
}

// 添付の削除（removeClaimAttachment）。行から外して書けた後・鍵の外でゴミ箱へ移す（以前は書く前に移していた）
function removeClaimAttachment_(payload) {
  var person = claimSessionPerson_(payload);
  var claimId  = String(payload.claimId  || '').trim();
  var fileId   = String(payload.fileId   || '').trim();
  if (!claimId || !fileId) throw new Error('claimId と fileId は必須です。');
  // 2026-10-13: 会員セッションが無いときに所有確認を飛ばしていた。セッションが無ければ拒否する。
  if (!person.memberId && !person.staffId) throw new Error('ログインが必要です。');

  var outcome = runOfficerMoneyWrite_(payload, 'removeClaimAttachment', function(tx, ss) {
    var found = findClaimForWrite_(tx, ss, claimId);
    assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), ['添付ファイルURL']);
    if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求からはファイルを削除できません。');
    if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中以外の請求からはファイルを削除できません。');
    // 2026-10-13: この請求の添付一覧にある fileId だけを消す（会員側はデプロイした人の権限で動くため、任意のファイルを消させない）
    var attachments = parseClaimAttachments_(found.row['添付ファイルURL']);
    var rest = attachments.filter(function(a) { return !(a && a.fileId === fileId); });
    if (rest.length === attachments.length) throw new Error('この請求の添付ファイルではありません。');
    txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, {
      '添付ファイルURL': rest.length > 0 ? JSON.stringify(rest) : '',
      '更新日時': new Date().toISOString(),
    });
    return { removed: true, fileId: fileId };
  });

  var extra = {};
  if (!outcome.alreadyApplied) {
    try {
      DriveApp.getFileById(fileId).setTrashed(true);
    } catch (e) {
      // 行からは外れた（どの請求も指さない）が、ファイルは残った。知らせて片付けてもらう
      console.error('[removeClaimAttachment] 添付ファイルをゴミ箱へ移せませんでした（ファイルID ' + fileId + '）');
      extra.fileTrashFailed = true;
      notifyMembershipChatSafely_(getOrCreateDatabase_(), 'ANOMALY', {
        '手続種別': '役員の請求の添付ファイル',
        '異常内容': '請求から外した添付ファイルをゴミ箱へ移せませんでした（ファイルID ' + fileId + '）。Drive から削除してください。',
      });
    }
  }
  return officerMoneyAnswer_(outcome, extra);
}

// ============================================================
// v297: 役員紐づけ変更 / 退職自動退任
// ============================================================

/**
 * 役員の紐づけを変更する（個人会員↔事業所職員の双方向対応）。
 * 2026-10-25: 人単位で、役員まわり 4 表（役職・振込口座・請求・支払い）をまとめて付け替える。
 * 以前は T_請求 を元の紐づけのまま残していたが、それでは本人のマイページに過去の請求が出ず、
 * 古い会員を削除すると請求も一緒にアーカイブへ移った。人物の統合（migratePersonOwnedReferences_）と同じ扱いにする。
 */

/**
 * 職員が退職（LEFT）になった時に現職の役員レコードを自動退任させる。
 * updateStaff_ から呼び出される。
 */
// 2026-12-20（docs/340 §11）: planTx（書き込み計画）を渡すと、その場で書かずに差分セルを計画に積む（管理画面の職員の保存が 1 回の一括書き込みで書く）
// gas-src/80_data_lifecycle.gs — 削除・アーカイブ・ログのスプレッドシート。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。













// ══ v376.52: 会員系削除 cascade アーカイブ（docs/249・a1 単一化）═══════════════
// 削除対象の会員/職員に紐づく行を live から除去し <table>_archive へ「移動」する。
// - 退避行にはサロゲート3列（アーカイブID/削除バッチID/アーカイブ日時）を付与
// - 削除バッチID = T_削除ログ.ログID。復元は同一バッチの全行を戻す（会員単位アトミック）
// - T_ログイン履歴 は archive せず物理 purge（高volume・PII 最小化）
// - 退会フロー（withdrawMember 系）はこの cascade を呼ばない（履歴保持・docs/249 §4.4）

// テーブル → 「live 行が削除対象会員系に属するか」の一致条件（cascade と診断の共通定義）

// シートから matchFn に一致する行を取り除き、取り除いた行（オブジェクト）を返す。
// beforeRemove(taken) は行を取り除く前に呼ぶ（アーカイブへの書き込みなど。失敗すれば何も消さない）。
// 残す行を詰め直したあと、空いた末尾の行はシートから削除する。中身だけ消すと空行が残り、
// シートの容量が減らない（2026-10-11 まではそうだった）。

// 共通ムーバ: matchFn に一致する行を live から除去し <table>_archive へ append する。
// archive シートのヘッダー欠落（列数0）は自己修復する。戻り値は移動件数。

// 削除対象認証IDのログイン履歴を log スプレッドシートから物理削除する（docs/249: purge 確定）

// cascade オーケストレータ: 支払いID/認証ID を移動前に解決 → 13テーブル移動 → ログイン履歴 purge

// 復元: 各 archive から 削除バッチID 一致行を live へ戻す（サロゲート3列は落とす）

// operator 実行（▶ 引数なし）: 直近の削除バッチ（T_削除ログ 最終行）を復元する

// operator 実行（▶ 引数なし）: archive 内の削除バッチ一覧（バッチID別件数 + 削除ログ情報）

// operator 実行（▶ 引数なし・read-only）: 現 DB の削除負債を診断する（docs/249 §7）。
// 旧削除実装（in-place soft delete）で live に残った削除済み会員/職員と、
// それらを参照して取り残された子テーブル行（孤児候補）を計測する。非破壊。




// executeDeleteMember_ の鍵の中の本体（対象の確かめ・削除前の記録・行の移動）


// ============================================================
// v259: ログSS分離・アーカイブ関連
// ============================================================

/**
 * ログスプレッドシートをセットアップする（初回1回だけ実行）。
 * 新規スプレッドシートを作成し、Script Properties に LOG_SPREADSHEET_ID を保存。
 * その後 rebuildLogDatabaseSchema() でシートを作成してから
 * migrateLogsToLogSpreadsheet() で既存ログを移行する。
 */

/**
 * ログSSのスキーマを再構築する（既存ログSSのシートが壊れた場合など）。
 */


/**
 * メインSSのログデータをログSSに移行する（一回実行専用）。
 * 実行前に setupLogSpreadsheet() でログSSを作成済みであること。
 */

/**
 * 退会済み会員（指定年数以上前）をアーカイブシートに移動する（定期実行用）。
 * デフォルトは退会から3年以上経過した会員をアーカイブ対象とする。
 * 実行前に rebuildDatabaseSchema() でアーカイブシートが作成済みであること。
 */

// v376.36: 退会済み行を archive へ「移動」（追記 + ソースから物理削除）。
//   - keyCol（会員ID/職員ID）で冪等化: 既に archive 済みの key は二重追記せずソースから除去（自己修復）
//   - archive 行は dst ヘッダー順にマップして構築し、surrogate `アーカイブID` と `アーカイブ日時` を付与
//   - dst スキーマを実行時に normalizeTableColumns_ で最新化（アーカイブ列を保証）

/**
 * LOG_SPREADSHEET_ID をこのプロジェクトのスクリプトプロパティに設定する。
 * admin/member split に同じログSSIDを適用するために使用する。
 */
// gas-src/81_scheduled_jobs.gs — 定期ジョブ。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ── 定期ジョブの登録簿・心拍・死活 ──────────────────────────────────────
//
// 2026-09-27: 定期ジョブのハンドラが build の pruning で 3 split すべての生成物から
// 消えており、登録済みのトリガーが「存在しない関数」を叩き続けていた。
// 退会予定→退会確定の昇格が動いていなかったが、誰も気づけなかった。
// 失敗が見えない状態を作らないため、(1) ジョブを登録簿で持ち、
// (2) 成功のたびに心拍を残し、(3) 遅れと失敗を Chat の「要確認」へ流す。
//
// ジョブは **管理者 split にだけ**置く。公開プロジェクトは匿名アクセスで、
// トップレベル関数は google.script.run から誰でも呼べてしまう
// （scripts/gas-boundary-utils.mjs の assertAllowedTopLevelFunctions が守っている境界）。
var SCHEDULED_JOB_HEARTBEAT_PREFIX_ = 'JOB_HEARTBEAT_';
var SCHEDULED_JOB_ALERT_PREFIX_ = 'JOB_ALERTED_';

// ここが定期ジョブの正本。トリガーを足したら必ずここにも足す
// （scripts/test-scheduled-jobs.mts が登録簿とトリガー宣言の食い違いで落ちる）。
var SCHEDULED_JOBS_ = [
  {
    name: 'dailyWithdrawalPolicyTrigger',
    label: '退会ポリシーの日次適用（退会予定→退会確定の昇格を含む）',
    maxAgeMinutes: 26 * 60,
  },
  {
    name: 'processPendingThumbnails',
    label: '研修案内 PDF のサムネイル生成',
    maxAgeMinutes: 60,
  },
  {
    name: 'refreshSnapshotsJob',
    label: '画面の完成品の作り直し（コールドスタートでも速く出すため・docs/332）',
    maxAgeMinutes: 60,
  },
];



// 定期ジョブの共通ラッパー。成功したら心拍を残し、落ちたら Chat へ流す。
// メール送信の失敗通知（v376.102）と同じ考え方で、例外は握りつぶさない。


// 遅れているジョブを返す。心拍が無いものは「一度も成功していない」として遅れ扱いにする。
// トリガーが作り直されていない状態を、黙って正常に見せないため。

// 管理画面を開いたときに評価する。**トリガーで見張らない**のが肝で、
// 見張り役をトリガーにすると、それ自身が死んだときに誰も気づけない。
// 人が管理画面を開く経路なら、トリガーが全滅していても届く。
// 同じジョブについては 1 日 1 回までしか流さない。

// 2026-12-02（TRD §3）: DB の時刻帯が日本時間かを、管理画面を開いたときに 1 日 1 回だけ確かめる。
// 定期ジョブの見張りと同じく人が開く経路に載せる。止めはせず、Chat の要確認通知で知らせる。
// 確かめた日をプロパティに残し、管理画面を開くたびに Spreadsheet を呼ばない（呼び出しの回数が時間を決める）。

// operator が editor から引数なしで実行して状態を見る入口。

// v150: 日次トリガーで退会削除ポリシーを実行（ホットパスから除外）

// トリガー一括セットアップ（editor から手動で 1 回実行）。
//
// 2026-09-27: warmUp（5 分間隔のキャッシュ暖機）は廃止した。暖める CacheService は
// プロジェクトごとに別で、公開プロジェクトに置かないと意味がない。しかしそこへ置くと
// 匿名の利用者が google.script.run から重い DB 全読みを叩けてしまう。
// 実際 pruning で消えたまま長期間動いておらず、体感の悪化も報告されていない。
// 旧 warmUp トリガーが残っていればここで消す。
//
// runThumbnailGeneration も同様に片付ける。これは processPendingThumbnails
// （v351 のサムネイル pipeline）に置き換わった旧世代で、作成元の
// setupThumbnailGenerationTrigger_ はスキーマ再構築（管理者の保守ツール）からしか呼ばれず、
// その保守ツールはどの生成物にも入っていない（＝もう作られない）。
// ※ 公開生成物に保守ツールの関数名を出さない（security:public-boundary）ので、ここでは名前を書かない。
// 過去に作られたトリガーだけが、存在しない関数を叩き続けて残りうる。

/**
 * v350: 10 分ごとに時間ベーストリガーから呼ばれる pending backfill。
 * thumbnailUrl 空の T_研修 行を最大 5 件処理する（Apps Script 6 分制限を考慮）。
 * Drive が 5 分以上かけて生成する大きい PDF も時間経過で hasThumbnail=true に
 * なるため、繰り返し trigger で最終的に救済される。
 */
// 管理プロジェクトの完成品（マスタ・設定・ダッシュボード・管理者認証）を作り直す。時間トリガー refreshSnapshotsJob と
// 保守ツール rebuildAllSnapshots_APPLY が共有する（TRD §3.2.1）。force=false は必要なものだけ（無い・形式が違う・別の DB・
// 古い印・DB の最終更新日時が新しい・上限超え）、force=true は鮮度を見ずに全部。1 つが失敗しても他は続ける。

// 2026-11-12 docs/332 S1: 画面の完成品を裏で作り直す（10 分ごと）。冷えた状態で開いても、完成品は必ずある。
// 無い・形式が違う・古い印・DB の最終更新日時が新しい・経過時間の上限を超えたものだけ作り直す（何も変わっていなければ書かない）。
// 1 つが失敗しても他は続ける。全部うまくいったときだけ死活の記録を残す。
// gas-src/90_ops_maintenance.gs — 保守ツール（_LOG / _APPLY）・修復・計測・Drive の整理・ステージング。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

/**
 * DriveApp 権限診断。
 *
 * 実行方法: Apps Script エディタでこの関数を選択して「実行」する。
 * 目的: DriveApp の read / createFolder / createFile / trash がどの段階で失敗するかを切り分ける。
 * 影響: 診断用の一時フォルダと一時ファイルを作成し、成功時は即座にゴミ箱へ移動する。
 */

/**
 * スプレッドシートDBを作成し、マスタ/テーブルを初期化する。
 * 不要シート（定義外シート）もあわせて削除する。
 * clasp run setupDatabase から実行想定。
 */

/**
 * T_会員 に 勤務先住所2 / 自宅住所2 列を追加するマイグレーション。
 * 既にカラムが存在する場合はスキップする（冪等）。
 * 実行後は rebuildDatabaseSchema() のヘッダー保護を再適用することを推奨。
 */

/**
 * DBスキーマを再構築する。
 * 既存の定義外シートは削除し、定義シートのヘッダー/入力規則/保護を再適用する。
 */




/**
 * 既存ホワイトリストの権限コードをマイグレーションする。
 * k.noguchi@uguisunosato.or.jp → MASTER、他 → ADMIN。
 * 使い方: npx clasp run migrateAdminPermissions
 */

/**
 * ホワイトリストのデータ列ズレを修復する（v118 スキーマ移行用）。
 * writeSheetHeaders_ がヘッダーだけ上書きしデータ行を移動しなかったため、
 * 旧列位置のデータを新列位置にリマップする。
 * 使い方: npx clasp run repairWhitelistData
 */

/**
 * 定義外シートのみを削除する。
 */

/**
 * 定義済みの範囲のみを構築する。
 * 未定義の初期業務データ（例: 認証アカウント実データ）は作成しない。
 */

// スコープ不要の疎通確認用。Execution API経路の切り分けに使う。

/**
 * v209: T_システム設定 に認証情報メール設定キーを追加する（ワンタイム実行）
 * 実行: npx clasp run insertSystemSettingKeysForV209
 */

/**
 * v210: T_システム設定 に公開ポータルメニュー表示設定キーを追加する（ワンタイム実行）
 * 実行: npx clasp run insertSystemSettingKeysForV210
 */

/**
 * v194 Phase 1: T_システム設定 に3新設定キーを追加する（ワンタイム実行）
 * 実行: npx clasp run insertSystemSettingKeysForV194
 */

/**
 * v194 Phase 1: T_メール送信ログ シートを DB に新設する（ワンタイム実行）
 * 実行: npx clasp run createEmailLogSheet
 */

/**
 * Web App公開状態の確認用。
 * 404復旧時の一次切り分け（URL誤り / 未公開 / 権限設定ミス）に使う。
 */


/**
 * 研修の問い合わせ窓口（担当者/連絡先）欠損を監査する。
 */

/**
 * 研修の問い合わせ窓口（担当者/連絡先）未設定データをテスト用既定値で補完する。
 */




/** DBスプレッドシートのタイムゾーンをAsia/Tokyoに設定する（一度だけ実行）*/


/**
 * 負荷試験用の会員・事業所・職員・認証・会費・研修申込データを追加する。
 * - 既存データは保持する
 * - 以前生成した LT 系データのみ削除して再生成する
 * - 会員/職員/認証/年会費/申込/申込者数の整合を同一処理で保つ
 */










/**
 * v376.30 hotfix: DB_SCHEMA_INITIALIZED_VERSION を現在の DB_SCHEMA_VERSION に強制マークする。
 *
 * 用途: initializeSchemaIfNeeded_ が初期化途中の例外で markSchemaInitialized_ に到達できず、
 * スキーマ自体は既に正しい状態だが Properties が古いままで毎回再初期化が走る状況の救済。
 * diagnoseSchemaStateV376_30 でスキーマが期待値に一致していることを確認した上で実行すること。
 *
 * 書込み: PropertiesService の 2 キーのみ。シートは触らない（破壊なし）。
 */

// 2026-10-19 docs/307 S18: スキーマ整備（initializeSchema_）を本番 DB の「コピー」で通しで流し、
// 全シートの全セルを前後で突き合わせる。本番 DB には書き込まない（コピーを作って最後にゴミ箱へ移す）。
// スキーマの版を上げるリリースの前に実行し、巻き添えが 0 であることを確かめる。
// 出力にセルの値は出さない（型と件数だけ。個人情報を実行ログやチャットへ出さない）。



// 値を型付きの文字列にする。'0123'（文字列）と 123（数値）、日付と同じ見た目の文字列を区別する
function rehearsalCellKey_(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return 'date:' + v.getTime();
  return typeof v + ':' + String(v);
}

// 前後のスナップショットを列名で突き合わせる。issues は「あってはならない変化」だけ。

// 2026-10-19: DB が守らない ID 参照（docs/294 §3.2 の 24 本＋BR-21 の 2 本）。[子テーブル, 列, 親テーブル]。親の主キーは親の先頭列。
// docs/er-metadata.json の関係と一致することを test:db-state が確かめる（増減したら両方を直す）。
var DB_STATE_ID_REFERENCES_ = [
  ['T_事業所職員', '会員ID', 'T_会員'],
  ['T_認証アカウント', '会員ID', 'T_会員'],
  ['T_認証アカウント', '職員ID', 'T_事業所職員'],
  ['T_管理者Googleホワイトリスト', '紐付け認証ID', 'T_認証アカウント'],
  ['T_管理者Googleホワイトリスト', '紐付け会員ID', 'T_会員'],
  ['T_研修申込', '研修ID', 'T_研修'],
  ['T_研修申込', '会員ID', 'T_会員'],
  ['T_研修申込', '職員ID', 'T_事業所職員'],
  ['T_研修申込', '外部申込者ID', 'T_外部申込者'],
  ['T_研修申込', '照合会員ID', 'T_会員'],
  ['T_研修申込', '照合職員ID', 'T_事業所職員'],
  ['T_メール送信明細', 'ログID', 'T_メール送信ログ'],
  ['T_メール送信明細', '研修ID', 'T_研修'],
  ['T_年会費納入履歴', '会員ID', 'T_会員'],
  ['T_年会費更新履歴', '年会費履歴ID', 'T_年会費納入履歴'],
  ['T_年会費更新履歴', '会員ID', 'T_会員'],
  ['T_役員', '会員ID', 'T_会員'],
  ['T_役員', '職員ID', 'T_事業所職員'],
  ['T_振込口座', '会員ID', 'T_会員'],
  ['T_振込口座', '職員ID', 'T_事業所職員'],
  ['T_支払い', '会員ID', 'T_会員'],
  ['T_支払い', '職員ID', 'T_事業所職員'],
  ['T_支払い明細', '支払いID', 'T_支払い'],
  ['T_支払い明細', '請求ID', 'T_請求'],
  ['T_請求', '会員ID', 'T_会員'],
  ['T_請求', '職員ID', 'T_事業所職員'],
  ['T_ログイン履歴', '認証ID', 'T_認証アカウント'],
  ['T_変更申請', '会員ID', 'T_会員'],
  ['T_管理者Googleホワイトリスト', 'ロールID', 'T_権限ロール'],
  ['T_メール送信ログ', '研修ID', 'T_研修'],
];

// ログ系はログ用スプレッドシートにある（getLogSs_ の書き込み先）
var DB_STATE_LOG_TABLES_ = ['T_監査ログ', 'T_ログイン履歴', 'T_メール送信ログ', 'T_メール送信明細'];

// ── 2026-10-31 docs/317 P: Sheets API batchUpdate の実地確認 ─────────────────────────────
// 会員移行を「全部か無しか」で書く方式の採否を決めるため、一時スプレッドシートだけを使って
// 原子性・列単位更新・行追加・型・書式・入力規則・数式・規模・権限を確かめる。
// 本番 DB は開かない。データは合成（★・@example.invalid）だけ。最後に一時ファイルをゴミ箱へ移す。
// 出力は判定と型・件数・時間だけ（セルの値は合成データでも出さない）。
var SHEETS_PROBE_FILE_PREFIX_ = '★E2E移行検証_';



// 1 セルだけを書く（列単位更新。書式・入力規則には触れない）

// シートの見出し順で 1 行を足す。書式なしテキストの列（TEXT_FORMAT_COLUMNS_）は追加行にもテキスト書式を付ける

// 見出し名からセル位置（1 始まり）を引く

// 前後のスナップショットで、変わった既存セル（"シート|見出し|行"）と増えた行数を返す



// Sheets API で表を読む（includeGridData）。値・書式・入力規則・数式を、SpreadsheetApp を通さずに得る。
// 2026-10-31 実測: API で書いた直後に同じ実行の SpreadsheetApp で読むと、古い内容が返った（P0）。
// 書いた結果の確認は API から読む。

// セルを型付きの文字列にする（rehearsalCellKey_ と同じ表記: '0123' と 123、日付と日付に見える文字列を区別する）

// API から全シートのスナップショット。rows は見出しを除き、末尾の空行は落とす。
// meta[行][列] は { text: 書式なしテキストか, rule: 入力規則があるか, formula: 数式か }

// スナップショットで、列 idHeader が id の行の番号（0 始まり・見出しを除く）


// 2026-10-19: DB の今の状態を数えるだけの診断（読むだけ・書き込みなし・監査ログにも書かない）。
// シートごとの行数・削除済み・定義との差（planTableColumnNormalization_ の方針）と、ID 参照の孤児の件数。
// セルの値は返さない（件数と列名だけ）。

// 2026-12-21 TRD §3.2.1: 管理プロジェクトの完成品と期限つきのキャッシュを、鮮度を見ずに捨てて今の DB から作り直す。
// 使うとき: DB の ID を替えた・画面の件数やマスタがおかしい・写しが別の DB で作られた疑いがある（2026-12-21 本番障害）。
// 書くのは写し（スクリプトプロパティ・CacheService）だけ。正本（DB）には書かない。
// 公開・会員プロジェクトの完成品はそれぞれのプロジェクトにあり、DB の ID が違えば次の読みで作り直される。



// 削除済みの会員・職員に結び付いたまま、削除されていない認証アカウント。有効なものはログインできる

// 2026-11-01: 先頭の 0 が消えて 8 桁未満になった会員ID（docs/317 §9.3 E7b-2）。件数だけ返す。
// - loginIsZeroPadded: 認証アカウントのログインIDが 0 を補った 8 桁のまま（ログインIDの列は文字列）＝会員IDと食い違う
// - references: 会員ID を持つ表で、0 を補った 8 桁の文字列で持っている行（数値の会員IDと一致しない）

// _CREDENTIALS_TEMP（2026-03 移行時の認証情報台帳）に平文の初期パスワードが残っているか。
// 値は読むが返さない。台帳の日時より後にパスワードが変わっていない有効なアカウントを「まだ使えうる」と数える


// 整備後のコピーで、定義の全列を持つ行を 1 行書いて読み戻す（列のずれ・書けない列を見つける）。
// 書くのはコピーだけ。値は列名から作るので、どの列に入ったかが読み戻しで分かる。

// ── 研修申込の会員ID/職員ID/申込者IDを移行する ──
// 照合会員ID・照合職員ID（外部申込を会員と突き合わせた結果）は申込時点の記録なので付け替えない
// （2026-10-31 operator 決定・docs/316 B）。移行後に削除済みの職員IDを指していても誤りではない。
// 申込者IDは常に会員IDと一致させる（getTrainingApplicationIntegrityIssues_ の不変条件）。
// 更新対象: 削除フラグ=false のレコードのみ。
// tx（省略可）: 渡せば予約だけ（会員移行の一括更新）。戻り値は付け替えた行数

// ── 事業所職員の重複在籍レコード修復 (MASTER専用) ──────────────────
// 同一介護支援専門員番号 × 同一事業所で ENROLLED 件数 > 1 の場合、
// 作成日時が古いレコードを LEFT + 削除フラグ = true に設定する。

// ── 会員CM番号重複（同一CM番号の複数アクティブ個人/賛助会員）を修復する (MASTER専用) ──
// 同一CM番号に ACTIVE/WITHDRAWAL_SCHEDULED の個人・賛助会員が複数存在する場合、
// 入会日が最も新しい1件を残し、残りを TRANSFERRED + 移行日=本日 に更新する。
// 削除フラグ=true のレコードは一切触れない。

// ── T_研修申込の申込者ID不整合を修復する (MASTER専用) ──────────────
// 申込者区分コード=MEMBER かつ 申込者ID ≠ 会員ID のレコードを対象に、
// 申込者ID を 会員ID に揃える（不変条件の回復）。
// 安全条件: 会員ID が T_会員 に存在するレコードのみ更新。削除フラグ=true は触らない。











// ─── テストデータの物理削除（2026-10-11・docs/303） ─────────────────────────
// 印（★＋@example.invalid）の付いた会員・職員・外部申込者と、それに結び付く行を物理削除する。
// 論理削除やアーカイブ移動と違い、本番の表・*_archive・ログ用スプレッドシートから行ごと消える。
// 手順（エディタの ▶・MASTER のみ）:
//   1. previewTestDataPurge_LOG   対象と表ごとの件数を確認する。確認した内容を 30 分間記録する
//   2. executeTestDataPurge_APPLY 確認時と同じ内容のときだけ消す（データが変わっていたら止まる）
var TEST_DATA_PURGE_PLAN_KEY = 'TEST_DATA_PURGE_PLAN_V1';
var TEST_DATA_PURGE_PLAN_TTL_MS = 30 * 60 * 1000;



// 会員・職員の連動（getCascadeMatchers_）に、テストデータだけが持つ結び付きを足したもの。

// ログ系の表（T_削除ログ はメイン DB、ほかはログ用スプレッドシート）の消す条件。

// 請求の添付（[{ fileId, url, ... }] の JSON）からファイルIDを取り出す。






// ─── テスト研修の物理削除（2026-11-03・docs/319 §7） ─────────────────────────
// 会員用（previewTestDataPurge_LOG / executeTestDataPurge_APPLY）とは分けた研修専用の操作（2026-11-02 operator 決定）。
// 手順・照合は会員用と同じ 2 段（確認 _LOG → 30 分以内に同じ人が実行 _APPLY。データが変わっていたら止まる・2026-11-03 operator 決定）。
//   previewTrainingTestDataPurge_LOG / executeTrainingTestDataPurge_APPLY
//     印（研修名の先頭の★＋問い合わせメールが @example.invalid）の両方を確認できた研修だけ。
//   既存のデモ研修を消した一度きりの previewDemoTrainingPurge_LOG / executeDemoTrainingPurge_APPLY は、
//   2026-11-08 に本番で実行（研修 5・申込 8 行）したので撤去した（docs/319 §7.1）。
// 消すもの: 研修・その申込（_archive を含む）・印のある外部申込者のうち、ほかの申込から参照されていない人と、その人の送信明細。
// 残すもの: 会員・事業所・職員・認証・マスタ（触らない）、印の無い外部申込者（本人データ）、送信ログ・監査ログ（記録）、
//   LINE 投稿依頼、Drive の案内状・サムネイル（共有されうる）。残る件数は確認の画面に出す。
var TRAINING_PURGE_PLAN_KEY = 'TRAINING_PURGE_PLAN_V1';

// 研修のテストの印。研修名の先頭の★と、問い合わせメール（項目設定JSON・旧形式は parseTrainingOptions_ が読み替える）。


// 消す順: 申込 → 外部申込者 → 研修（途中で止まっても、研修が残って申込だけ無い形にとどめる）







// ─── 2026-11-12: 読み込みの遅さの内訳を計る（一度きり・docs/325 手順 0） ──────────────────────
// 管理 API は応答の大きさに関係なく 1 回 4.5 秒（うち Apps Script の固定費 1.5 秒）。残り約 3 秒が
// どの部品で使われているかを、部品ごとに本番で計る。完成品（画面用 JSON）の置き場を
// プロパティ・キャッシュ・Drive のどれにするかの判断材料も取る。
// profileLoadCost_LOG は読むだけ（キャッシュが空なら通常の読み取りと同じくダッシュボードのキャッシュを作る）。
// 値は出さない: プロパティは件数と合計の大きさだけ（PASSWORD_HASH_PEPPER_V1 などを含むため・AGENTS L0.1）。


// 書く速さ（プロパティ・キャッシュ）を、使い捨てのキーで計り、すぐ消す。DB と Drive には書かない。
// operator 承認 2026-11-12（docs/325 手順 0）。キーは __profile_tmp_ で始まり、最後に必ず消す。

// ─── 2026-11-15 docs/334 D1: Drive の整理の棚卸し（読むだけ） ───────────────────────────────────
// 共有ドライブのフォルダへ移す前に、各資産の場所・持ち主・共有設定と、移動先の共有ドライブの制限を一覧にする。
// 出すのはファイル名・ID・件数だけ（フォルダの中のファイル名は出さない＝個人情報を出さない）。
var DRIVE_REORG_TARGET_FOLDER_ID_ = '1BKBwQF9dFIwdnEqnpGaeM1iCypSFuPgr';
var DRIVE_REORG_SCAN_LIMIT_ = 2000;

// 共有ドライブの制限で「リンクを知っている全員」の公開ができるか。組織外・メンバー外を禁じていればできない

// 棚卸しの対象。ID が無いものも「未設定」として並べる（見落としを出さない）

// Drive REST の部品 driveRestGet_ / driveRestSend_ は gas-src/05_core_drive.gs（2026-11-29 docs/337・通常の管理 API と共有）

// q に当たるファイル数（上限で打ち切り）。マイドライブ・共有ドライブの両方を数える


// ─── 2026-11-15 docs/334 §9: D2 構成と D3 移動（記録 → 移動 → 戻し）────────────────────────────
// 機密（外部共有禁止）と公開（公開リンク可）の 2 つの共有ドライブに、「システム → 本番/ステージング → 用途」でそろえる。
// 移す前に元の親と共有設定を記録し、記録から戻せるようにする（operator 指示「元に戻す方法を必ず準備」）。
// 公開用の共有ドライブの ID とフォルダの MIME は gas-src/05_core_drive.gs（PUBLIC_ASSET_DRIVE_ID_・DRIVE_FOLDER_MIME_）が正本

// 作るフォルダ（親を子より先に）。既存のフォルダを移す先（公開 本番/LINE投稿資材）は作らない（入れ子にしない）

// 今回移すもの（docs/334 §9.2）。移し先に既にあるもの・未設定は入れない


// 確認（preview）から 30 分以内・同じ実行者・同じ計画のときだけ実行できる

// 戻す操作の一覧。移したもの（status moved）だけを、記録した元の親へ

// フォルダを確かめる（apply なら無いものを作る）。同名が 2 つ以上あれば止める（どちらへ入れるか決められない）




// 1 件移す。移った先を読み直して確かめる

// 1 件戻す。元の親へ戻し、共有設定を記録どおりにする






// ─── 2026-11-15 ステージングの DB とログの用意（docs/334 §10.4・TRD §1.8） ─────────────────────────
// ステージングの管理プロジェクトのエディタ ▶ で動かす。DB がまだ無いので管理者リスト（assertMasterOperator_）では
// 確かめられない。代わりに、本番のスクリプトでは止め、実行者がデプロイした人（＝プロジェクトの持ち主）と同じときだけ通す。
// web app（USER_DEPLOYING）から google.script.run で呼ばれたときは、実行者が閲覧者・デプロイした人が持ち主で一致しない。
var STAGING_DB_NAME_ = '【ステージング】協議会基幹システム_DB';
var STAGING_LOG_NAME_ = '【ステージング】協議会基幹システム_ログDB';


// DB とログのスプレッドシートを共有ドライブの「ステージング/DB」「ステージング/ログ」に作り、自分のプロジェクトの
// プロパティにだけ ID を書く。2 回目以降は作らない（設定済みの ID を使う）。DB のスキーマは画面を開いたときの整備で作られ、
// テストデータは別の段（docs/334 §10.4）。公開・会員のプロジェクトのプロパティは、ここでは書けない（ログに出す値を画面で入れる）。

// ステージングの DB に確認用のテストデータを入れる（docs/334 §10.8）。古い seedDemoData は実在のアドレスを使い、
// 表を消してから入れるので使わない。ここでは何も消さない: 会員の表に入れた覚えのない行が 1 行でもあれば止める。
// 入れるもの: 実行者（ステージングの持ち主）を MASTER の管理者として登録する 1 組（会員・認証・管理者リスト）と、
// ★＋@example.invalid の会員（個人 1・事業所 1＋職員 1）。研修は管理画面から作って確かめる。2 回目は何もしない。
var STAGING_SEED_MEMBER_IDS_ = ['99000001', '99000002', '99000003'];



// ─── 2026-11-12: doGet の内訳を計る（読むだけ・一度きり・docs/332 S0） ───────────────────────────
// 冷えた状態で画面の枠が出るまで 3.4〜3.8 秒のうち、doGet のサーバー処理が約 2 秒。どの手順に使われているかを 3 回ずつ計る。
// 返すのは手順名と ms だけ（HTML の中身・設定の値は出さない）。

// ─── 2026-11-12: Drive の最終更新日時の反映遅れを計る（一度きり・docs/328 §8・計画 P1） ───────────
// 管理者認証の完成品は「DB の最終更新日時が新しければ作り直す」。書き込みから最終更新日時が変わるまでの遅れが
// 反映までの時間の約束を決めるので、実測する。個人情報の無い一時スプレッドシートだけを作り、
// SpreadsheetApp と Sheets REST で 1 セルずつ書いて、DriveApp と Drive REST の値が変わるまでを 2 秒ごとに最大 120 秒計る。
// 終わったら一時スプレッドシートをゴミ箱へ。本番 DB には触れない。Drive に書くので _APPLY（実行は operator 承認）。

// 2026-11-12 第 2 版: 1 回目は同じファイルへ続けて書いたため、2 つ目の変化がどちらの書き込みによるものか区別できなかった。
// 書き方ごとに別の一時スプレッドシートを用意し、作成直後の変化が落ち着くまで 60 秒待ってから同時に書き、両方を最大 240 秒見る。

// ─── 2026-10-25: 先頭の 0 が消えた電話番号を戻す（docs/311 §5.5） ─────────────────────
// 列が書式なしテキストになる前（v376.132 より前）に数値として保存され、0 が落ちた値を直す。
// 日本の電話番号は 0 で始まる。数字だけで 9 桁（固定電話・0120 の 0 抜け）か、10 桁で 50 / 70 / 80 / 90 から始まる
// （050 / 070 / 080 / 090 の 0 抜け）値だけに 0 を足す。ハイフン付き・0 始まり・それ以外の桁数には触れない。
// セル単位で書き、行の他の列（更新日時を含む）には触れない。確認 → 実行の 2 段（テストデータの物理削除と同じ照合）。
var PHONE_ZERO_REPAIR_COLUMNS_ = {
  'T_会員': ['携帯電話番号', '勤務先電話番号', '勤務先FAX番号'],
  'T_外部申込者': ['電話番号'],
};
var PHONE_ZERO_REPAIR_ID_COLUMNS_ = { 'T_会員': '会員ID', 'T_外部申込者': '外部申込者ID' };
var PHONE_ZERO_REPAIR_PLAN_KEY = 'PHONE_ZERO_REPAIR_PLAN_V1';

// 0 を足した値。直す対象でなければ ''

// 画面・ログに出すときは真ん中を伏せる（例: 072****34）





// ─── v309: T_共有メモ シート追加（ワンタイム移行） ─────────────────────────────

/**
 * v309 移行: T_共有メモ シートをDBスプレッドシートに作成する。
 * Apps Script エディタ（admin split）から手動で1回だけ実行すること。
 * saveSharedMemo_ も初回書き込み時に自動作成するため、
 * 本関数は事前に確実にシートを用意したい場合の補助として使用する。
 */
// ─── v370.1: PENDING 入会申込の partial データ診断とクリーンアップ ────────────
// v368 で導入したバグ（srcMemberId reference error）により、事業所入会申込承認時に
// 事業所会員 + 代表者 1 名のみが部分登録され、残職員と申請ステータス更新が中断された。
// 以下は (1) 安全な read-only 診断と (2) 確認後の soft-delete クリーンアップ関数。








/**
 * T_研修申込 の既存行を 2-FK 化:
 *  - 申込者区分=EXTERNAL かつ 外部申込者ID が空の行: 申込者ID を 外部申込者ID へ複写
 *  - 既存 申込者ID / 申込者区分コード は維持（v361 以降で物理削除予定）
 */

/**
 * 既存 T_研修申込 行の 出欠状態コード を UNRECORDED で backfill。
 */
// gas-src/91_ops_e2e.gs — dryRun・E2E のシナリオ。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ── 2026-10-31 docs/317 E: 会員・職員移行の隔離 E2E ─────────────────────────────────
// 一時スプレッドシートに合成データ（★・@example.invalid）だけを入れ、本物の移行（convertMemberTypeOn_）と
// 本物の一括更新を通す。前後の全表を API で読み（P0: 同じ実行の SpreadsheetApp は古い内容を返す）、
// 変わったセルと追加行が、シナリオごとの期待差分と完全に一致するかで判定する。本番 DB・ログ用 DB は開かない。
//
// 2 回に分けて実行する（同じ関数をもう一度 ▶）。
//   1 回目: E1〜E6・E8〜E11 と、往復（E7）の行き・応答喪失（E10）の 1 回目
//   2 回目: 往復の戻りと、E10 と同じ操作IDの再送
// 同じ実行の中では API で書いた内容が SpreadsheetApp に見えないので、画面の操作と同じく別の実行で確かめる。
// 1 回目と 2 回目の間は、往復用の一時ファイルの ID だけをスクリプトプロパティに置く（2 回目の最初に消す）。
// 出力は判定・件数・型・時間と合成データの ID だけ。
var MEMBER_CONVERSION_E2E_TABLES_ = ['T_会員', 'T_事業所職員', 'T_認証アカウント', 'T_管理者Googleホワイトリスト', 'T_研修申込',
  'T_役員', 'T_振込口座', 'T_請求', 'T_支払い', 'T_変更申請', 'T_人物統合ログ'];
var MEMBER_CONVERSION_E2E_PENDING_KEY_ = 'E2E_MEMBER_CONVERSION_PENDING';
// 人物の参照を持つ表の主キー列
var MEMBER_CONVERSION_E2E_REF_ID_HEADERS_ = { T_役員: '役員ID', T_振込口座: '口座ID', T_請求: '請求ID', T_支払い: '支払いID' };



// 合成データの ID（1 回目と 2 回目で同じ値を使う）

// 人物（会員・職員）。auth: 認証ID、apps: 研修申込ID、refs: 役員まわり 4 表の行ID、whitelist: ホワイトリストID

// 合成データを既存の書き方（appendRowsByHeaders_ = setValues）だけで入れる。本番と同じ型になる
// （8 桁の会員ID は数値、yyyy-MM-dd は日付、書式なしテキスト列は文字列）。



// 1 回目の実行で作った一時ファイルを開く（2 回目。別の実行なので 1 回目の書込みが見える）







// 1 シナリオ: 一時ファイル（spec.target か、source/base の複製）で移行を 1 回実行し、前後を API で読んで判定する

// 期待差分の 1 セル: m は { any } 変わっていればよい / { key } 型付きの値 / { id } ID（文字列か、数字だけなら数値）/ { today } 今日の日付

// 8 桁の会員ID は既存の書き方（setValues）で数値になる。文字列と数値のどちらでも同じ ID とみなす（型の一致は別に確かめる）



// 前後のスナップショットと期待差分を突き合わせる。
// - 変わったセル（probeChangedCells_）が「変わるべきセル」と完全に一致する（それ以外は 1 つも変わらない）
// - 期待値が前の値と同じセルは「変わってはならないセル」になる
// - 追加行の数と値、書いた値の型が既存の行（既存の書き方で入れた行）と同じ、同じ ID の型が表によって違わない



// 個人→職員の期待差分。opts.reuseStaff: 使い直す職員（無ければ新しい職員行を 1 行足す）

// 職員→個人の期待差分。opts.reuseMember: 使い直す個人会員（無ければ新しい会員行を 1 行足す）
// opts.successorId: 後任の代表者 / opts.officeWithdrawnId: 最後の 1 名で退会になる事業所

// ── dryRun E2E（operator 実行・実DB・自己完結: 投入→cascade→検証→復元→検証→掃除）──
var DRYRUN_CASCADE_TAG = 'DRYRUN_CASCADE';


// dryRun fixture 行のカウント（liveOnly=false で live 側 / true で archive 側）


// いずれかのセルが prefix で始まる行を物理削除する（dryRun sweep 用）

// ============================================================================
// DRYRUN APPLICATION SCENARIOS (2026-05-17)
//
// 本番 DB に DRYRUN_ プレフィックス付きで投入し、申込→承認→転籍経路を end-to-end
// 検証する synthetic transaction フレームワーク。
//
// 設計原則:
//   - テストデータの印: 全フィクスチャの名前に `★DRYRUN_`、メールは `@example.invalid`
//   - 後片付け: previewTestDataPurge_LOG → executeTestDataPurge_APPLY で物理削除する
//     （2026-10-11 までの manifest + 論理削除の方式は取りこぼしがあり廃止）
//   - AAA pattern: Arrange (payload 作成) → Act (関数呼出) → Assert (DB 副作用検証)
//   - Email isolation: CREDENTIAL_EMAIL_ENABLED を一時 false 化 + @example.invalid
//   - Independence: 各シナリオ独立、任意順序で実行可
//   - Idempotency: cleanup は同 runId に対し冪等
//
// 呼び出し:
//   1. dryRunApplicationScenarios()    — 全シナリオ実行（MASTER のみ）
//   2. previewTestDataPurge_LOG()        — 削除対象と件数を確認する
//   3. executeTestDataPurge_APPLY()      — 物理削除する
// ============================================================================

// 名前の先頭に★、メールアドレスは @example.invalid（テストデータの印・isTestMemberRow_ ほか）。
// 作ったデータは executeTestDataPurge_APPLY で物理削除する。
var DRYRUN_PREFIX = TEST_DATA_NAME_PREFIX + 'DRYRUN_';
var DRYRUN_EMAIL_DOMAIN = TEST_DATA_EMAIL_DOMAIN;
// 2026-10-11 に廃止した後片付けの記録。残っていれば executeTestDataPurge_APPLY が消す。
var DRYRUN_MANIFEST_KEY = 'DRYRUN_APPLICATION_MANIFEST_V1';
















// ── シナリオ実装 ─────────────────────────────────────────────────────────







// ── メインエントリ ───────────────────────────────────────────────────────
// gas-src/92_migration_roster.gs — 名簿移行（v128）とその修復。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ============================================================
// 名簿移行関数群 (v128)
// ソース: ★会員名簿 スプレッドシート → 2025年度シート
// ============================================================

var ROSTER_SOURCE_SPREADSHEET_ID = '1aNKUc-lsJbc-whDY2SWRQW6I_npYnPloTurnyoQxGPQ';
var ROSTER_SOURCE_SHEET_NAME = '2025年度';
var ROSTER_SOUKAI_DATE_2024 = '2024-05-24';
var ROSTER_SOUKAI_DATE_2025 = '2025-05-23';
var MIGRATION_TARGET_TABLES = ['T_会員', 'T_事業所職員', 'T_認証アカウント', 'T_年会費納入履歴', 'T_年会費更新履歴', 'T_ログイン履歴'];
var MIGRATION_REPORT_SHEETS = {
  summary: '_MIGRATION_SUMMARY',
  map: '_MIGRATION_MAP',
  skipped: '_MIGRATION_SKIPPED',
};
var MIGRATION_STATUS_KEY = 'MIGRATION_RUN_STATUS';
var MIGRATION_RUN_ID_KEY = 'MIGRATION_LAST_RUN_ID';
var MIGRATION_RUN_STARTED_AT_KEY = 'MIGRATION_LAST_RUN_STARTED_AT';
var MIGRATION_RUN_FINISHED_AT_KEY = 'MIGRATION_LAST_RUN_FINISHED_AT';
var MIGRATION_RUN_MODE_KEY = 'MIGRATION_LAST_RUN_MODE';
var MIGRATION_RUN_ERROR_KEY = 'MIGRATION_LAST_RUN_ERROR';
var MIGRATION_LOCK_WAIT_MS = 30000;

/**
 * Phase 1: 移行前バックアップ
 * 対象テーブルの全データを _BAK_yyyyMMdd シートに退避し、
 * 同じスナップショットを別スプレッドシートにも保存する。
 */












/**
 * デモアカウントを追加する（append-only, 本番データを削除しない）。
 * 既に存在する場合はスキップする。
 * 名前には [デモ] プレフィックスを付け、本番データと区別できるようにする。
 */













/**
 * Phase 2: 移行対象テーブルのデータ行を削除（ヘッダー保持）
 */

/**
 * ロールバック: バックアップシートからデータを復元する
 */

























































/**
 * WL-001 の Googleメール を k.noguchi@hcm-n.org に更新する（ワンタイム実行）。
 * 紐付け認証ID / 紐付け会員ID / MASTER 権限はそのまま維持する。
 * 実行: npx clasp run updateWL001EmailToHcmN
 */


// ── ソース読み取りとパース ──

/**
 * ソーススプレッドシートから名簿データを読み取る（読み取り専用）
 */

/**
 * フリガナが漢字かどうかを判定する
 * カタカナ・ひらがな・半角英数・スペース・記号以外が含まれていれば漢字と判定
 */

/**
 * 住所から都道府県を抽出する
 */

/**
 * 氏名を姓と名に分割する（全角・半角スペース対応）
 */
function splitName_(fullName) {
  var s = String(fullName || '').trim();
  if (!s) return { last: '', first: '' };
  var parts = s.split(/[\s\u3000]+/);
  if (parts.length >= 2) {
    return { last: parts[0], first: parts.slice(1).join(' ') };
  }
  return { last: s, first: '' };
}

function joinHumanNameParts_(lastName, firstName) {
  var last = String(lastName || '').trim();
  var first = String(firstName || '').trim();
  if (last && first) return last + ' ' + first;
  return last || first;
}

// v376: フリガナ列の保存用正規化（src/utils/kanaNormalize.ts と同一ロジック）。
//   入力が半角カナ / ひらがな / 全角カナの混在でも保存形式は「全角カタカナ + 長音 + 全角スペース + 中点」に揃える。
//   順序: trim → NFKC → ひらがな→カタカナ → 半角スペース→全角スペース → NFC
function normalizeKana_(value) {
  var raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  return raw
    .normalize('NFKC')
    .replace(/[ぁ-ゖ]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) + 0x60);
    })
    .replace(/ /g, '　')
    .normalize('NFC');
}

// v376: 正規化済み文字列が「全角カタカナ ァ-ヶ + 長音 ー + 全角スペース + 中点 ・」のみで構成されるか判定。
//   空文字は valid（必須チェックは呼び出し側で）。
function isValidFullwidthKatakana_(normalized) {
  var s = String(normalized == null ? '' : normalized);
  if (!s) return true;
  return /^[ァ-ヶー　・]+$/.test(s);
}

// v376: 正規化 + バリデーション + エラー throw を一括で行うヘルパー。
//   fieldLabel: エラーメッセージに含める表示名（例: '個人会員のセイ'）
//   options.required: true なら空文字でエラー
function normalizeAndValidateKana_(value, fieldLabel, options) {
  var opts = options || {};
  var normalized = normalizeKana_(value);
  if (!normalized) {
    if (opts.required) {
      throw new Error(fieldLabel + 'は必須です。');
    }
    return '';
  }
  if (!isValidFullwidthKatakana_(normalized)) {
    throw new Error(fieldLabel + 'はカタカナ・ひらがな・半角カナのみで入力してください（漢字・英数字・記号は使用できません）。');
  }
  return normalized;
}

function normalizeStaffNameFields_(rowLike) {
  var lastName = String((rowLike && rowLike['姓']) || '').trim();
  var firstName = String((rowLike && rowLike['名']) || '').trim();
  // v376: kana 列は normalizeKana_ で全角カタカナに正規化し、不正文字は throw
  var lastKana = normalizeAndValidateKana_((rowLike && rowLike['セイ']) || '', '職員のセイ');
  var firstKana = normalizeAndValidateKana_((rowLike && rowLike['メイ']) || '', '職員のメイ');
  var fullName = String((rowLike && rowLike['氏名']) || '').trim();
  var fullKana = normalizeAndValidateKana_((rowLike && rowLike['フリガナ']) || '', '職員のフリガナ');

  if (!lastName && !firstName && fullName) {
    var nameParts = splitName_(fullName);
    lastName = nameParts.last;
    firstName = nameParts.first;
  }
  if (!lastKana && !firstKana && fullKana) {
    var kanaParts = splitName_(fullKana);
    lastKana = kanaParts.last;
    firstKana = kanaParts.first;
  }

  if (lastName || firstName) {
    fullName = joinHumanNameParts_(lastName, firstName);
  } else if (fullName) {
    var fallbackNameParts = splitName_(fullName);
    lastName = fallbackNameParts.last;
    firstName = fallbackNameParts.first;
    fullName = joinHumanNameParts_(lastName, firstName);
  }

  if (lastKana || firstKana) {
    fullKana = joinHumanNameParts_(lastKana, firstKana);
  } else if (fullKana) {
    var fallbackKanaParts = splitName_(fullKana);
    lastKana = fallbackKanaParts.last;
    firstKana = fallbackKanaParts.first;
    fullKana = joinHumanNameParts_(lastKana, firstKana);
  }
  // v376: joinHumanNameParts_ は半角スペースで連結するため、全角スペースに再正規化
  fullKana = normalizeKana_(fullKana);

  return {
    lastName: lastName,
    firstName: firstName,
    lastKana: lastKana,
    firstKana: firstKana,
    name: fullName,
    kana: fullKana,
  };
}

// v376: 既存 DB のフリガナ列を全角カタカナへ一括正規化する migration 関数。
//   対象: T_会員 (セイ/メイ) / T_事業所職員 (セイ/メイ/フリガナ) / T_外部申込者 (フリガナ)
//   実行: admin editor から手動 Run。最初に dryRun=true で件数確認、ユーザー承認後 dryRun=false で本実行。
//   Plan A: T_変更申請 の pending レコードは正規化対象外（承認時に approveAdminChangeRequest_ → 各 save 関数で正規化される）。
// v376.2: editor 1-click 本実行用ラッパー（dryRun:false 固定）。引数指定が editor から面倒なため。


function backfillBusinessStaffNameColumns_(ss) {
  var targetSs = ss || getOrCreateDatabase_();
  var sheet = targetSs.getSheetByName('T_事業所職員');
  if (!sheet || sheet.getLastRow() < 2) {
    return { scanned: 0, updated: 0 };
  }

  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var cols = {};
  for (var i = 0; i < headers.length; i += 1) cols[headers[i]] = i;
  requireColumns_(cols, ['氏名', 'フリガナ', '更新日時']);

  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  var updated = 0;
  var nowIso = new Date().toISOString();
  var nextLastNames = [];
  var nextFirstNames = [];
  var nextLastKanas = [];
  var nextFirstKanas = [];
  var nextNames = [];
  var nextKanas = [];
  var nextUpdatedAt = [];

  for (var r = 0; r < data.length; r += 1) {
    var row = data[r];
    var normalized = normalizeStaffNameFields_({
      姓: cols['姓'] != null ? row[cols['姓']] : '',
      名: cols['名'] != null ? row[cols['名']] : '',
      セイ: cols['セイ'] != null ? row[cols['セイ']] : '',
      メイ: cols['メイ'] != null ? row[cols['メイ']] : '',
      氏名: row[cols['氏名']],
      フリガナ: row[cols['フリガナ']],
    });
    nextLastNames.push([normalized.lastName]);
    nextFirstNames.push([normalized.firstName]);
    nextLastKanas.push([normalized.lastKana]);
    nextFirstKanas.push([normalized.firstKana]);
    nextNames.push([normalized.name]);
    nextKanas.push([normalized.kana]);
    var changed = false;
    function wouldChange(name, value) {
      var idx = cols[name];
      if (idx == null) return false;
      return String(row[idx] || '') !== String(value || '');
    }
    if (wouldChange('姓', normalized.lastName)) changed = true;
    if (wouldChange('名', normalized.firstName)) changed = true;
    if (wouldChange('セイ', normalized.lastKana)) changed = true;
    if (wouldChange('メイ', normalized.firstKana)) changed = true;
    if (wouldChange('氏名', normalized.name)) changed = true;
    if (wouldChange('フリガナ', normalized.kana)) changed = true;
    nextUpdatedAt.push([changed ? nowIso : String(row[cols['更新日時']] || '')]);
    if (changed) {
      updated += 1;
    }
  }

  if (updated > 0) {
    if (cols['姓'] != null) sheet.getRange(2, cols['姓'] + 1, data.length, 1).setValues(nextLastNames);
    if (cols['名'] != null) sheet.getRange(2, cols['名'] + 1, data.length, 1).setValues(nextFirstNames);
    if (cols['セイ'] != null) sheet.getRange(2, cols['セイ'] + 1, data.length, 1).setValues(nextLastKanas);
    if (cols['メイ'] != null) sheet.getRange(2, cols['メイ'] + 1, data.length, 1).setValues(nextFirstKanas);
    sheet.getRange(2, cols['氏名'] + 1, data.length, 1).setValues(nextNames);
    sheet.getRange(2, cols['フリガナ'] + 1, data.length, 1).setValues(nextKanas);
    sheet.getRange(2, cols['更新日時'] + 1, data.length, 1).setValues(nextUpdatedAt);
  }
  return { scanned: data.length, updated: updated };
}


/**
 * 日付セル値を YYYY-MM-DD に正規化する
 */

/**
 * 退会処理日から退会日（年度末）を算出する
 * 4月〜3月を1年度とし、処理日が属する年度の3/31を返す
 */

/**
 * ランダムパスワードを生成する（PASSWORD_GENERATED_LENGTH 文字、英数字のみ）
 */

/**
 * CM番号がない場合の9桁ログインID自動生成（先頭9 + 8桁ランダム）
 */



// ── メイン移行関数 ──

/**
 * 名簿移行メイン関数
 * @param {Object} options - { dryRun: true/false }
 * @returns {Object} 移行結果
 */







































/**
 * Phase 5: 移行結果の検証
 */

// ── CLI エントリポイント（clasp run 用） ──



// ── v131 補正関数 ──

/**
 * ソース V列の入会日を _MIGRATION_MAP 経由で T_会員.入会日 に補正する（dry-run 対応）
 * 呼び出し: clasp run repairJoinedDateFromSourceJson
 */



/**
 * 入会日が不明な会員のリストを返す
 */

/**
 * T_事業所職員の介護支援専門員番号をソース M列から補正する（dry-run）
 * マッチ方式: K列(勤務先) = T_会員.勤務先名 AND 職員の姓がL列/N列(氏名)に含まれる
 * 呼び出し: clasp run repairStaffCareManagerNumberFromSourceJson
 */

/**
 * v133: 既存の T_事業所職員 の メール配信希望コード が空のレコードを 'YES' で埋める。
 * 呼び出し: clasp run backfillStaffMailingPreferenceJson
 */



/**
 * T_事業所職員の入会日をソース V列から補正する（dry-run）
 * マッチ方式: ソースK列(勤務先) = T_会員.勤務先名 AND 職員の姓がソースL列(氏名)に含まれる
 * 呼び出し: clasp run repairStaffJoinedDateFromSourceJson
 */



/**
 * 事業所会員の個人属性フィールドをブランクに補正する（dry-run 対応）
 * 対象: 姓/名/セイ/メイ/介護支援専門員番号/発送方法コード/郵送先区分コード
 * 呼び出し: clasp run repairBusinessMemberFieldsJson
 */


