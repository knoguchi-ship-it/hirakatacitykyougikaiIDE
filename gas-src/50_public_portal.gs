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
function collectRequiredPublicPortalTexts_(request) {
  var updates = [];
  var blank = [];
  PUBLIC_PORTAL_REQUIRED_TEXTS_.forEach(function(item) {
    if (request[item.requestKey] == null) return;
    var text = String(request[item.requestKey]).trim();
    if (!text) { blank.push(item); return; }
    updates.push({ key: item.key, value: text, description: item.description });
  });
  if (blank.length) {
    var message = '次の項目は空欄にできません: ' + blank.map(function(item) { return '「' + item.label + '」'; }).join('、') + '。';
    // 「表示する」をオフにしても文言は要る（オンに戻したときに出す文言になる）
    if (blank.some(function(item) { return item.toggle; })) {
      message += '\n表示したくない項目は、文言を残したまま「表示する」のチェックを外してください。';
    }
    throw new Error(message);
  }
  return updates;
}

function findScreenTextTemplatePurpose_(code) {
  for (var i = 0; i < SCREEN_TEXT_TEMPLATE_PURPOSES_.length; i += 1) {
    if (SCREEN_TEXT_TEMPLATE_PURPOSES_[i].code === String(code || '')) return SCREEN_TEXT_TEMPLATE_PURPOSES_[i];
  }
  return null;
}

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
function resolveScreenTextTemplates_(ss, map) {
  var templates = listScreenTextTemplates_(ss);
  var byId = {};
  templates.forEach(function(t) { byId[t.id] = t; });
  var out = { templates: templates, ids: {}, bodies: {}, warnings: [] };
  SCREEN_TEXT_TEMPLATE_PURPOSES_.forEach(function(p) {
    var id = String(map[p.settingKey] || '');
    var t = byId[id];
    out.ids[p.code] = id;
    if (t && t.purpose === p.code) {
      out.bodies[p.code] = t.body;
    } else {
      out.bodies[p.code] = '';
      out.warnings.push('「' + p.label + '」の定型文が選ばれていないか、見つかりません。公開ポータルではこの枠を表示していません。');
    }
  });
  return out;
}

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
function screenTextTemplatesFromTable_(table) {
  return table.rows.map(function(found) { return found.row; })
    .filter(function(row) { return String(row['テンプレートID'] || '') && !toBoolean_(row['削除フラグ']); })
    .map(screenTextTemplateRowToObject_)
    .sort(function(a, b) { return a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1); });
}

// 2026-12-20 docs/340 §14: 鍵の中で読む → 確かめる → 1 回の一括書き込み。新規（サーバーが採番して行を足す）は操作ID 必須、
// 編集は 1 行の上書きなので対象外（データ・IF §15.11）。設定のキャッシュの消去は書けた後・鍵の外（W5）
function saveScreenTextTemplate_(payload) {
  payload = payload || {};
  var purpose = findScreenTextTemplatePurpose_(payload.purpose);
  if (!purpose) throw new Error('定型文の用途が正しくありません。');
  var name = String(payload.name == null ? '' : payload.name).trim();
  var body = String(payload.body == null ? '' : payload.body);
  if (!name) throw new Error('定型文の名前を入力してください。');
  if (name.length > 100) throw new Error('定型文の名前は 100 文字以内で入力してください。');
  if (!body.trim()) throw new Error('定型文の本文が空です。空の定型文は保存できません。');
  if (body.length > 2000) throw new Error('定型文の本文は 2000 文字以内で入力してください。');
  var sortOrder = Number(payload.sortOrder || 0);
  if (!isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) sortOrder = 0;
  var id = String(payload.id || '').trim();

  var templates = null;
  // 2026-10-26: 削除・設定の保存と食い違わないよう、確かめてから書くまでをロックの中で行う
  var outcome = runSettingsWrite_(payload, 'saveScreenTextTemplate', !id, function(tx, ss) {
    if (!ss.getSheetByName('T_画面文テンプレート')) throw new Error('T_画面文テンプレート が初期化されていません。');
    var table = readSettingsTableForTx_(tx, 'T_画面文テンプレート');
    assertSettingsColumns_(ss, table, ['テンプレートID', '用途コード', '名前', '本文', '表示順', '更新日時', '削除フラグ']);
    var now = new Date().toISOString();
    // 選ぶときに見分けられるよう、同じ用途の中で同じ名前は付けない
    var sameName = screenTextTemplatesFromTable_(table).some(function(t) { return t.purpose === purpose.code && t.id !== id && t.name.trim() === name; });
    if (sameName) throw new Error('この用途には「' + name + '」という名前の定型文がすでにあります。別の名前にしてください。');
    if (!id) {
      var newId = 'STT-' + Utilities.getUuid().substring(0, 8);
      txAppendSettingsRow_(tx, table, { 'テンプレートID': newId, '用途コード': purpose.code, '名前': name, '本文': body,
        '表示順': sortOrder, '作成日時': now, '更新日時': now, '削除フラグ': false });
      templates = screenTextTemplatesFromTable_(table);
      return { id: newId, created: true }; // 記録に名前・本文を入れない
    }
    var found = null;
    for (var f = 0; f < table.rows.length; f += 1) {
      if (String(table.rows[f].row['テンプレートID'] || '') === id) { found = table.rows[f]; break; }
    }
    if (!found || toBoolean_(found.row['削除フラグ'])) throw new Error('対象の定型文が見つかりません。');
    if (String(found.row['用途コード'] || '') !== purpose.code) throw new Error('定型文の用途は変えられません。');
    txUpdateSettingsRow_(tx, table, found, { '名前': name, '本文': body, '表示順': sortOrder, '更新日時': now });
    templates = screenTextTemplatesFromTable_(table);
    return { id: id, updated: true };
  });
  // 同じ操作ID の 2 回目はこの実行で書いていないので、一覧はそのまま読める
  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome, { templates: listScreenTextTemplates_(getOrCreateDatabase_()) });
  invalidateSettingsCache_(); // docs/330 §4.2: 書いた後に設定のキャッシュを捨てる（鍵の外）
  return settingsWriteAnswer_(outcome, { templates: templates });
}

// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須（データ・IF §15.11）。確かめてから書くまでを鍵の中で 1 回の一括書き込み
function deleteScreenTextTemplate_(payload) {
  var id = String((payload && payload.id) || '').trim();
  if (!id) throw new Error('定型文の ID が空です。');
  var templates = null;
  // 2026-10-26: 2 人が同じ用途の別の定型文を同時に消して 0 件になる・設定の保存と同時に選ばれた定型文を消す、を防ぐ
  var outcome = runSettingsWrite_(payload, 'deleteScreenTextTemplate', true, function(tx, ss) {
    if (!ss.getSheetByName('T_画面文テンプレート')) throw new Error('T_画面文テンプレート が初期化されていません。');
    var table = readSettingsTableForTx_(tx, 'T_画面文テンプレート');
    assertSettingsColumns_(ss, table, ['テンプレートID', '用途コード', '更新日時', '削除フラグ']);
    var found = null;
    for (var f = 0; f < table.rows.length; f += 1) {
      if (String(table.rows[f].row['テンプレートID'] || '') === id) { found = table.rows[f]; break; }
    }
    if (!found || toBoolean_(found.row['削除フラグ'])) throw new Error('対象の定型文が見つかりません。');
    var purpose = findScreenTextTemplatePurpose_(found.row['用途コード']);
    var map = getSystemSettingMap_(ss);
    // 書き込む前に止める: 選ばれている定型文・その用途の最後の 1 件
    for (var i = 0; i < SCREEN_TEXT_TEMPLATE_PURPOSES_.length; i += 1) {
      if (String(map[SCREEN_TEXT_TEMPLATE_PURPOSES_[i].settingKey] || '') === id) {
        throw new Error('この定型文は「' + SCREEN_TEXT_TEMPLATE_PURPOSES_[i].label + '」で使われています。先に別の定型文を選んで保存してください。');
      }
    }
    var sameKind = screenTextTemplatesFromTable_(table).filter(function(t) { return purpose && t.purpose === purpose.code; });
    if (sameKind.length <= 1) throw new Error('この用途の定型文は最後の 1 件なので削除できません。');
    txUpdateSettingsRow_(tx, table, found, { '削除フラグ': true, '更新日時': new Date().toISOString() });
    templates = screenTextTemplatesFromTable_(table);
    return { id: id, deleted: true };
  });
  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome, { templates: listScreenTextTemplates_(getOrCreateDatabase_()) });
  invalidateSettingsCache_(); // docs/330 §4.2: 書いた後に設定のキャッシュを捨てる（鍵の外）
  return settingsWriteAnswer_(outcome, { templates: templates });
}

// 設定の保存で、選んだ定型文の ID を確かめる（存在する・削除済みでない・同じ用途）
function validateScreenTextTemplateSelection_(ss, purpose, id) {
  var value = String(id == null ? '' : id).trim();
  if (!value) throw new Error('「' + purpose.label + '」に使う定型文を選んでください。');
  var templates = listScreenTextTemplates_(ss);
  for (var i = 0; i < templates.length; i += 1) {
    if (templates[i].id !== value) continue;
    if (templates[i].purpose !== purpose.code) throw new Error('「' + purpose.label + '」には、この用途の定型文を選んでください。');
    return value;
  }
  throw new Error('「' + purpose.label + '」に選んだ定型文が見つかりません（削除された可能性があります）。');
}

// 2026-10-13: 公開ポータルの受付メニュー（研修・入会・登録情報変更・退会）が有効か。
// 以前は設定で「受付停止」にしても画面がメニューを隠すだけで、サーバは受け付け続けていた。
// 既定値は画面の表示（PUBLIC_PORTAL_DEFAULTS / 未設定は表示）と同じ。
// 2026-10-13: 公開の受付（研修申込・入会申込・変更申請）の回数制限。以前は無く、
// ①申込済みかどうかを総当たりで確かめられる ②架空の申込で定員を埋められる
// ③任意の宛先へ受付メールを送らせ、1 日の送信上限を使い切ってシステム全体のメールを止められた。
// GAS では送信元 IP が取れないので、「宛先（メール・会員）ごと」と「全体の 1 時間あたり」の 2 段で抑える。
// kind: 'TRAINING' / 'APPLICATION' / 'CHANGE_REQUEST'。key: メールアドレスや会員ID。
function consumePublicSubmissionQuota_(kind, key) {
  var limits = {
    TRAINING: { perKey: 10, perKeySeconds: 3600 },
    APPLICATION: { perKey: 5, perKeySeconds: 3600 },
    CHANGE_REQUEST: { perKey: 5, perKeySeconds: 1800 },
  };
  var limit = limits[kind];
  var cache = CacheService.getScriptCache();
  var keyName = 'pub_submit_' + kind + '_' + String(key || '').toLowerCase().slice(0, 200);
  var used = Number(cache.get(keyName) || 0) || 0;
  if (used >= limit.perKey) throw new Error('短時間に多くの申込がありました。しばらくしてからもう一度お試しください。');
  // 全体: 1 時間あたり 300 件（受付メールの送信上限を守る）。時間帯ごとの箱で数える。
  var hourKey = 'pub_submit_all_' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMddHH');
  var allUsed = Number(cache.get(hourKey) || 0) || 0;
  if (allUsed >= 300) throw new Error('現在、申込が集中しています。しばらくしてからもう一度お試しください。');
  cache.put(keyName, String(used + 1), limit.perKeySeconds);
  cache.put(hourKey, String(allUsed + 1), 3600);
}

function assertPublicPortalIntakeOpen_(ss, kind) {
  // 対応表は関数の中に置く（build の未使用除去が最上位の var を消す罠を避ける）
  var keys = {
    TRAINING: 'PUBLIC_PORTAL_TRAINING_MENU_ENABLED',
    MEMBERSHIP: 'PUBLIC_PORTAL_MEMBERSHIP_MENU_ENABLED',
    MEMBER_UPDATE: 'PUBLIC_PORTAL_MEMBER_UPDATE_MENU_ENABLED',
    WITHDRAWAL: 'PUBLIC_PORTAL_WITHDRAWAL_MENU_ENABLED',
  };
  var raw = getSystemSettingValue_(ss, keys[kind]);
  var enabled = (raw === '' || raw === null || raw === undefined) ? true : String(raw) !== 'false';
  if (!enabled) throw new Error('現在、この受付は停止しています。');
}

// ─── 公開ポータル API ─────────────────────────────────────────────────────────

// v210: 公開ポータルの表示設定（認証不要・公開API）
function getPublicPortalSettings_() {
  return JSON.stringify({ success: true, data: buildPublicPortalSettingsData_(SpreadsheetApp.openById(DB_SPREADSHEET_ID_FIXED)) });
}

function buildPublicPortalSettingsData_(db) {
  // 公開ポータルの設定の組み立ては、この 1 つだけ（API・完成品 publicSettings・doGet の埋め込みが同じものを使う・docs/332 §14）。
  // 規程は listRegulations_(db, true)（公開フラグの行だけ・updatedBy を消す）、マスタは許可した表だけを通す。
  var map = getSystemSettingMap_(db);
  apiProfileMark_('publicSettings.map');
  var trainingMenuEnabledRaw = map['PUBLIC_PORTAL_TRAINING_MENU_ENABLED'];
  var publicPortalTrainingMenuEnabled = trainingMenuEnabledRaw === undefined || trainingMenuEnabledRaw === ''
    ? true
    : String(trainingMenuEnabledRaw) !== 'false';
  var membershipMenuEnabledRaw = map['PUBLIC_PORTAL_MEMBERSHIP_MENU_ENABLED'];
  var publicPortalMembershipMenuEnabled = membershipMenuEnabledRaw === undefined || membershipMenuEnabledRaw === ''
    ? true
    : String(membershipMenuEnabledRaw) !== 'false';
  var heroBadgeEnabledRaw = map['PUBLIC_PORTAL_HERO_BADGE_ENABLED'];
  var publicPortalHeroBadgeEnabled = heroBadgeEnabledRaw === undefined || heroBadgeEnabledRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.heroBadgeEnabled
    : String(heroBadgeEnabledRaw) !== 'false';
  var publicPortalHeroBadgeLabel = String(map['PUBLIC_PORTAL_HERO_BADGE_LABEL'] || '');
  var publicPortalPrivacyPolicyUrl = String(map['PUBLIC_PORTAL_PRIVACY_POLICY_URL'] || '');
  var publicPortalHeroTitle = String(map['PUBLIC_PORTAL_HERO_TITLE'] || '');
  var heroDescriptionEnabledRaw = map['PUBLIC_PORTAL_HERO_DESCRIPTION_ENABLED'];
  var publicPortalHeroDescriptionEnabled = heroDescriptionEnabledRaw === undefined || heroDescriptionEnabledRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.heroDescriptionEnabled
    : String(heroDescriptionEnabledRaw) !== 'false';
  var publicPortalHeroDescription = String(map['PUBLIC_PORTAL_HERO_DESCRIPTION'] || '');
  var membershipBadgeEnabledRaw = map['PUBLIC_PORTAL_MEMBERSHIP_BADGE_ENABLED'];
  var publicPortalMembershipBadgeEnabled = membershipBadgeEnabledRaw === undefined || membershipBadgeEnabledRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.membershipBadgeEnabled
    : String(membershipBadgeEnabledRaw) !== 'false';
  var publicPortalMembershipBadgeLabel = String(map['PUBLIC_PORTAL_MEMBERSHIP_BADGE_LABEL'] || '');
  var membershipTitleEnabledRaw = map['PUBLIC_PORTAL_MEMBERSHIP_TITLE_ENABLED'];
  var publicPortalMembershipTitleEnabled = membershipTitleEnabledRaw === undefined || membershipTitleEnabledRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.membershipTitleEnabled
    : String(membershipTitleEnabledRaw) !== 'false';
  var publicPortalMembershipTitle = String(map['PUBLIC_PORTAL_MEMBERSHIP_TITLE'] || '');
  var membershipDescriptionEnabledRaw = map['PUBLIC_PORTAL_MEMBERSHIP_DESCRIPTION_ENABLED'];
  var publicPortalMembershipDescriptionEnabled = membershipDescriptionEnabledRaw === undefined || membershipDescriptionEnabledRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.membershipDescriptionEnabled
    : String(membershipDescriptionEnabledRaw) !== 'false';
  var publicPortalMembershipDescription = String(map['PUBLIC_PORTAL_MEMBERSHIP_DESCRIPTION'] || '');
  var publicPortalMembershipCtaLabel = String(map['PUBLIC_PORTAL_MEMBERSHIP_CTA_LABEL'] || '');
  var completionGuidanceVisibleRaw = map['PUBLIC_PORTAL_COMPLETION_GUIDANCE_VISIBLE'];
  var publicPortalCompletionGuidanceVisible = completionGuidanceVisibleRaw === undefined || completionGuidanceVisibleRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.completionGuidanceVisible
    : String(completionGuidanceVisibleRaw) !== 'false';
  var completionLoginInfoVisibleRaw = map['PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_VISIBLE'];
  var publicPortalCompletionLoginInfoVisible = completionLoginInfoVisibleRaw === undefined || completionLoginInfoVisibleRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.completionLoginInfoVisible
    : String(completionLoginInfoVisibleRaw) !== 'false';
  var completionLoginInfoBlockVisibleRaw = map['PUBLIC_PORTAL_COMPLETION_LOGIN_INFO_BLOCK_VISIBLE'];
  var publicPortalCompletionLoginInfoBlockVisible = completionLoginInfoBlockVisibleRaw === undefined || completionLoginInfoBlockVisibleRaw === ''
    ? PUBLIC_PORTAL_DEFAULTS.completionLoginInfoBlockVisible
    : String(completionLoginInfoBlockVisibleRaw) !== 'false';
  // 2026-10-25 docs/313: 案内文は選んだ定型文（T_画面文テンプレート）の本文。見つからなければ空（補わない）
  var screenText = resolveScreenTextTemplates_(db, map);
  apiProfileMark_('publicSettings.screenText');
  var publicPortalCompletionGuidanceBodyWhenCredentialSent = screenText.bodies.COMPLETION_GUIDANCE_SENT;
  var publicPortalCompletionGuidanceBodyWhenCredentialNotSent = screenText.bodies.COMPLETION_GUIDANCE_NOT_SENT;
  var publicPortalCompletionLoginInfoBodyWhenCredentialSent = screenText.bodies.COMPLETION_LOGIN_INFO_SENT;
  var publicPortalCompletionLoginInfoBodyWhenCredentialNotSent = screenText.bodies.COMPLETION_LOGIN_INFO_NOT_SENT;
  var credentialEmailEnabledRaw = map['CREDENTIAL_EMAIL_ENABLED'];
  var credentialEmailEnabled = credentialEmailEnabledRaw === '' || credentialEmailEnabledRaw === null
    ? true
    : String(credentialEmailEnabledRaw) !== 'false';
  var ppTrainingBadgeEnabledRaw = map['PUBLIC_PORTAL_TRAINING_BADGE_ENABLED'];
  var ppTrainingBadgeEnabled = ppTrainingBadgeEnabledRaw === undefined || ppTrainingBadgeEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.trainingBadgeEnabled : String(ppTrainingBadgeEnabledRaw) !== 'false';
  var ppTrainingBadgeLabel = String(map['PUBLIC_PORTAL_TRAINING_BADGE_LABEL'] || '');
  var ppTrainingTitleEnabledRaw = map['PUBLIC_PORTAL_TRAINING_TITLE_ENABLED'];
  var ppTrainingTitleEnabled = ppTrainingTitleEnabledRaw === undefined || ppTrainingTitleEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.trainingTitleEnabled : String(ppTrainingTitleEnabledRaw) !== 'false';
  var ppTrainingTitle = String(map['PUBLIC_PORTAL_TRAINING_TITLE'] || '');
  var ppTrainingDescriptionEnabledRaw = map['PUBLIC_PORTAL_TRAINING_DESCRIPTION_ENABLED'];
  var ppTrainingDescriptionEnabled = ppTrainingDescriptionEnabledRaw === undefined || ppTrainingDescriptionEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.trainingDescriptionEnabled : String(ppTrainingDescriptionEnabledRaw) !== 'false';
  var ppTrainingDescription = String(map['PUBLIC_PORTAL_TRAINING_DESCRIPTION'] || '');
  var ppTrainingCtaLabel = String(map['PUBLIC_PORTAL_TRAINING_CTA_LABEL'] || '');
  var ppMemberUpdateMenuEnabledRaw = map['PUBLIC_PORTAL_MEMBER_UPDATE_MENU_ENABLED'];
  var ppMemberUpdateMenuEnabled = ppMemberUpdateMenuEnabledRaw === undefined || ppMemberUpdateMenuEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.memberUpdateMenuEnabled : String(ppMemberUpdateMenuEnabledRaw) !== 'false';
  var ppMemberUpdateBadgeEnabledRaw = map['PUBLIC_PORTAL_MEMBER_UPDATE_BADGE_ENABLED'];
  var ppMemberUpdateBadgeEnabled = ppMemberUpdateBadgeEnabledRaw === undefined || ppMemberUpdateBadgeEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.memberUpdateBadgeEnabled : String(ppMemberUpdateBadgeEnabledRaw) !== 'false';
  var ppMemberUpdateBadgeLabel = String(map['PUBLIC_PORTAL_MEMBER_UPDATE_BADGE_LABEL'] || '');
  var ppMemberUpdateTitleEnabledRaw = map['PUBLIC_PORTAL_MEMBER_UPDATE_TITLE_ENABLED'];
  var ppMemberUpdateTitleEnabled = ppMemberUpdateTitleEnabledRaw === undefined || ppMemberUpdateTitleEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.memberUpdateTitleEnabled : String(ppMemberUpdateTitleEnabledRaw) !== 'false';
  var ppMemberUpdateTitle = String(map['PUBLIC_PORTAL_MEMBER_UPDATE_TITLE'] || '');
  var ppMemberUpdateDescriptionEnabledRaw = map['PUBLIC_PORTAL_MEMBER_UPDATE_DESCRIPTION_ENABLED'];
  var ppMemberUpdateDescriptionEnabled = ppMemberUpdateDescriptionEnabledRaw === undefined || ppMemberUpdateDescriptionEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.memberUpdateDescriptionEnabled : String(ppMemberUpdateDescriptionEnabledRaw) !== 'false';
  var ppMemberUpdateDescription = String(map['PUBLIC_PORTAL_MEMBER_UPDATE_DESCRIPTION'] || '');
  var ppMemberUpdateCtaLabel = String(map['PUBLIC_PORTAL_MEMBER_UPDATE_CTA_LABEL'] || '');
  var ppWithdrawalMenuEnabledRaw = map['PUBLIC_PORTAL_WITHDRAWAL_MENU_ENABLED'];
  var ppWithdrawalMenuEnabled = ppWithdrawalMenuEnabledRaw === undefined || ppWithdrawalMenuEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.withdrawalMenuEnabled : String(ppWithdrawalMenuEnabledRaw) !== 'false';
  var ppWithdrawalBadgeEnabledRaw = map['PUBLIC_PORTAL_WITHDRAWAL_BADGE_ENABLED'];
  var ppWithdrawalBadgeEnabled = ppWithdrawalBadgeEnabledRaw === undefined || ppWithdrawalBadgeEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.withdrawalBadgeEnabled : String(ppWithdrawalBadgeEnabledRaw) !== 'false';
  var ppWithdrawalBadgeLabel = String(map['PUBLIC_PORTAL_WITHDRAWAL_BADGE_LABEL'] || '');
  var ppWithdrawalTitleEnabledRaw = map['PUBLIC_PORTAL_WITHDRAWAL_TITLE_ENABLED'];
  var ppWithdrawalTitleEnabled = ppWithdrawalTitleEnabledRaw === undefined || ppWithdrawalTitleEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.withdrawalTitleEnabled : String(ppWithdrawalTitleEnabledRaw) !== 'false';
  var ppWithdrawalTitle = String(map['PUBLIC_PORTAL_WITHDRAWAL_TITLE'] || '');
  var ppWithdrawalDescriptionEnabledRaw = map['PUBLIC_PORTAL_WITHDRAWAL_DESCRIPTION_ENABLED'];
  var ppWithdrawalDescriptionEnabled = ppWithdrawalDescriptionEnabledRaw === undefined || ppWithdrawalDescriptionEnabledRaw === '' ? PUBLIC_PORTAL_DEFAULTS.withdrawalDescriptionEnabled : String(ppWithdrawalDescriptionEnabledRaw) !== 'false';
  var ppWithdrawalDescription = String(map['PUBLIC_PORTAL_WITHDRAWAL_DESCRIPTION'] || '');
  var ppWithdrawalCtaLabel = String(map['PUBLIC_PORTAL_WITHDRAWAL_CTA_LABEL'] || '');
  var ppWithdrawalConfirmationItems = parseWithdrawalConfirmationItems_(map['PUBLIC_PORTAL_WITHDRAWAL_CONFIRMATION_ITEMS']);
  // v376.65（案C Phase 1）: 入会申込画面に出す規程・重要事項（公開フラグの立った行のみ）
  var ppRegulations = listRegulations_(db, true);
  apiProfileMark_('publicSettings.regulations');
  // v376.64: 入会申込の会員種別カードに表示する年会費（正本は M_会員種別.年会費金額）
  // 種別ごとの年会費は memberTypes[].annualFee に乗る（入会フォームの種別カードはこの一覧から描く）
  var ppMemberTypes = readMemberTypeMaster_(db);
  apiProfileMark_('publicSettings.memberTypes');
  var ppMembershipFeeVisibleRaw = map['MEMBERSHIP_FEE_PUBLIC_VISIBLE'];
  var ppMembershipFeeVisible = ppMembershipFeeVisibleRaw === undefined || ppMembershipFeeVisibleRaw === ''
    ? MEMBERSHIP_FEE_DEFAULTS.publicVisible
    : String(ppMembershipFeeVisibleRaw) !== 'false';
  var ppMembershipFeeNote = map['MEMBERSHIP_FEE_NOTE'] == null ? MEMBERSHIP_FEE_DEFAULTS.note : String(map['MEMBERSHIP_FEE_NOTE']);
  return {
      regulations: ppRegulations,
      memberTypes: ppMemberTypes,
      masters: masterOptionsForClient_(db, 'PUBLIC'),
      membershipFeeVisible: ppMembershipFeeVisible,
      membershipFeeNote: ppMembershipFeeNote,
      trainingMenuEnabled: publicPortalTrainingMenuEnabled,
      membershipMenuEnabled: publicPortalMembershipMenuEnabled,
      privacyPolicyUrl: publicPortalPrivacyPolicyUrl,
      heroBadgeEnabled: publicPortalHeroBadgeEnabled,
      heroBadgeLabel: publicPortalHeroBadgeLabel,
      heroTitle: publicPortalHeroTitle,
      heroDescriptionEnabled: publicPortalHeroDescriptionEnabled,
      heroDescription: publicPortalHeroDescription,
      membershipBadgeEnabled: publicPortalMembershipBadgeEnabled,
      membershipBadgeLabel: publicPortalMembershipBadgeLabel,
      membershipTitleEnabled: publicPortalMembershipTitleEnabled,
      membershipTitle: publicPortalMembershipTitle,
      membershipDescriptionEnabled: publicPortalMembershipDescriptionEnabled,
      membershipDescription: publicPortalMembershipDescription,
      membershipCtaLabel: publicPortalMembershipCtaLabel,
      completionGuidanceVisible: publicPortalCompletionGuidanceVisible,
      completionGuidanceBodyWhenCredentialSent: publicPortalCompletionGuidanceBodyWhenCredentialSent,
      completionGuidanceBodyWhenCredentialNotSent: publicPortalCompletionGuidanceBodyWhenCredentialNotSent,
      completionLoginInfoBlockVisible: publicPortalCompletionLoginInfoBlockVisible,
      completionLoginInfoVisible: publicPortalCompletionLoginInfoVisible,
      completionLoginInfoBodyWhenCredentialSent: publicPortalCompletionLoginInfoBodyWhenCredentialSent,
      completionLoginInfoBodyWhenCredentialNotSent: publicPortalCompletionLoginInfoBodyWhenCredentialNotSent,
      credentialEmailEnabled: credentialEmailEnabled,
      trainingBadgeEnabled: ppTrainingBadgeEnabled,
      trainingBadgeLabel: ppTrainingBadgeLabel,
      trainingTitleEnabled: ppTrainingTitleEnabled,
      trainingTitle: ppTrainingTitle,
      trainingDescriptionEnabled: ppTrainingDescriptionEnabled,
      trainingDescription: ppTrainingDescription,
      trainingCtaLabel: ppTrainingCtaLabel,
      memberUpdateMenuEnabled: ppMemberUpdateMenuEnabled,
      memberUpdateBadgeEnabled: ppMemberUpdateBadgeEnabled,
      memberUpdateBadgeLabel: ppMemberUpdateBadgeLabel,
      memberUpdateTitleEnabled: ppMemberUpdateTitleEnabled,
      memberUpdateTitle: ppMemberUpdateTitle,
      memberUpdateDescriptionEnabled: ppMemberUpdateDescriptionEnabled,
      memberUpdateDescription: ppMemberUpdateDescription,
      memberUpdateCtaLabel: ppMemberUpdateCtaLabel,
      withdrawalMenuEnabled: ppWithdrawalMenuEnabled,
      withdrawalBadgeEnabled: ppWithdrawalBadgeEnabled,
      withdrawalBadgeLabel: ppWithdrawalBadgeLabel,
      withdrawalTitleEnabled: ppWithdrawalTitleEnabled,
      withdrawalTitle: ppWithdrawalTitle,
      withdrawalDescriptionEnabled: ppWithdrawalDescriptionEnabled,
      withdrawalDescription: ppWithdrawalDescription,
      withdrawalCtaLabel: ppWithdrawalCtaLabel,
      withdrawalConfirmationItems: ppWithdrawalConfirmationItems,
  };
}

function getPublicTrainings_() {
  var db = SpreadsheetApp.openById(DB_SPREADSHEET_ID_FIXED);
  var sheet = db.getSheetByName('T_研修');
  var rows = getRowsAsObjectsFromSheet_(sheet);
  var result = rows.filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && computeTrainingAvailability_(r).isApplicationOpen;
  }).map(function(r) { return publicTrainingFromRow_(r); });
  // 2026-12-01（docs/332 §14.12）: 埋め込みが無いときの経路でも、読んだ T_研修 から研修の完成品を置く。
  // 取り直しは埋め込みがあるときしか呼ばれないので、ここで置かないと埋め込みが始まらない。公開 split だけ。
  // 書けなくても応答は変えない（完成品は次の訪問で置く）。
  if (APP_SECURITY_BOUNDARY === 'public') {
    try {
      syncPublicTrainingsSnapshot_(rows, new Date(), PropertiesService.getScriptProperties().getProperties(), Date.now());
    } catch (e) {
      console.warn('公開の研修の完成品を置けませんでした（応答は返します）: ' + (e && e.message ? e.message : e));
    }
  }
  return JSON.stringify({ success: true, data: result });
}

function syncPublicTrainingsSnapshot_(rows, now, all, startedAt) {
  // 完成品 publicTrainings を正本の行と比べ、無い・中身が違うときだけ書く（docs/332 §14.3・§14.12）。
  // 表示の後の取り直しと、埋め込みが無いときの getPublicTrainings が共有する唯一の書き口。
  // （このコメントは管理の生成物にも残るので、公開専用の action 名を書かない・security:admin-boundary）
  var candidates = buildPublicTrainingCandidates_(rows, now);
  var prev = readSnapshot_('publicTrainings', all);
  var changed = !prev || JSON.stringify(prev.data) !== JSON.stringify(candidates);
  if (changed) writeSnapshot_('publicTrainings', candidates, { dbModifiedAtMs: -1, buildStartedAtMs: startedAt });
  return { candidates: candidates, changed: changed };
}

function publicTrainingFromRow_(r) {
  // 公開ポータルへ出す研修 1 件の形（API・完成品 publicTrainings・doGet の埋め込みが同じものを使う・docs/332 §14）。
  // 2026-10-13: 項目設定で「無効」にした項目は返さない。以前は画面が隠すだけで、講師名・内容・
  // 使っていない方の問合せ先（電話・メール）まで応答に入っていた。項目設定JSON も丸ごと返していた。
  // 申込者数・研修状態コードは出さない（受付中かはサーバーが判定済み）。
  var opts = {};
  try { opts = JSON.parse(String(r['項目設定JSON'] || '') || '{}') || {}; } catch (e) { opts = {}; }
  var fc = (opts.fieldConfig && typeof opts.fieldConfig === 'object') ? opts.fieldConfig : {};
  var on = function(key) { return fc[key] !== false; };
  var publicOptions = {
    fieldConfig: fc,
    inquiryPerson: String(opts.inquiryPerson || ''),
    inquiryContactType: String(opts.inquiryContactType || ''),
    inquiryContactValue: String(opts.inquiryContactValue || ''),
  };
  return {
    id: String(r['研修ID'] || ''),
    name: String(r['研修名'] || ''),
    date: formatDateForApi_(r['開催日']),
    endTime: formatTimeOnly_(r['開催終了時刻']),
    capacity: Number(r['定員'] || 0),
    location: String(r['開催場所'] || ''),
    summary: String(r['研修概要'] || ''),
    content: on('description') ? String(r['研修内容'] || '') : '',
    cost: on('fees') ? String(r['費用JSON'] || '') : '',
    startDate: on('applicationOpenDate') ? formatDateForApi_(r['申込開始日']) : '',
    endDate: on('applicationCloseDate') ? formatDateForApi_(r['申込締切日']) : '',
    instructor: on('instructor') ? String(r['講師'] || '') : '',
    fileUrl: on('guidePdfUrl') ? String(r['案内状URL'] || '') : '',
    thumbnailUrl: on('guidePdfUrl') ? String(r['案内状サムネイルURL'] || '') : '',
    applicationUrl: on('applicationUrl') ? String(r['申込URL'] || '') : '', // v376.30: 外部申込フォーム URL
    organizer: String(r['主催者'] || ''),
    fieldConfig: JSON.stringify(publicOptions),
    // BR-21: 申込フォームに介護支援専門員番号の欄を出すか
    askMemberNumber: resolveTrainingAsksMemberNumber_(r),
  };
}

function publicTrainingRuleFromRow_(r) {
  // 受付中かを出すときに判定するための列（computeTrainingAvailability_ が読むものだけ）。完成品の中だけに置き、画面へは出さない。
  // 日付は日本時間の yyyy-MM-dd にする（JSON に Date を置けないため）。読めない値はそのまま残す（判定で「確かめられない」＝受け付けない）。
  var day = function(v) {
    var ymd = toJstYmd_(v);
    if (ymd) return ymd;
    return hasTrainingDateValue_(v) ? String(v) : '';
  };
  return {
    '研修状態コード': String(r['研修状態コード'] || ''),
    '申込開始日': day(r['申込開始日']),
    '申込締切日': day(r['申込締切日']),
    '開催日': day(r['開催日']),
    '定員': Number(r['定員'] || 0),
    '申込者数': Number(r['申込者数'] || 0),
  };
}

function buildPublicTrainingCandidates_(rows, now) {
  // 完成品 publicTrainings の中身（docs/332 §14.3）。削除でなく、その時点で受付中か申込開始日前の研修だけを候補にする
  // （時刻で受付中になりうるもの）。締切・開催日の経過・定員到達・下書きは時刻が進んでも戻らないので入れない
  // （申込の取消で定員が空くなどは、取り直しが毎回正本を読むので拾える）。
  var out = [];
  (rows || []).forEach(function(r) {
    if (toBoolean_(r['削除フラグ'])) return;
    var status = computeTrainingAvailability_(r, { now: now }).applicationStatus;
    if (status !== 'OPEN' && status !== 'NOT_STARTED') return;
    out.push({ t: publicTrainingFromRow_(r), rule: publicTrainingRuleFromRow_(r) });
  });
  return out;
}

function selectOpenPublicTrainings_(candidates, now) {
  // 出すときの時刻で受付中だけに絞り、応答の形（getPublicTrainings と同じ）だけを返す
  var out = [];
  (candidates || []).forEach(function(c) {
    if (!c || !c.t || !c.rule) return;
    if (computeTrainingAvailability_(c.rule, { now: now }).isApplicationOpen) out.push(c.t);
  });
  return out;
}

function publicTrainingsVersion_(trainings) {
  // 出す研修一覧の要約値（SHA-256 の先頭 16 字）。同じ一覧なら同じ版になり、画面が持つ版と同じなら送らない
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(trainings || []), Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < 8; i += 1) {
    var b = (bytes[i] + 256) % 256;
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

function sanitizePublicBootVersion_(v) {
  // 匿名の画面から届く版。64 字以内・英数と : - だけ。それ以外は「知らない版」（空）として扱う（正規表現リテラルは使わない）
  if (typeof v !== 'string' || !v || v.length > 64) return '';
  var allowed = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789:-';
  for (var i = 0; i < v.length; i += 1) {
    if (allowed.indexOf(v.charAt(i)) === -1) return '';
  }
  return v;
}

var PUBLIC_BOOT_FORMAT_ = 1;

function buildPublicBootPayload_(report) {
  // doGet（公開 split だけ）で、公開プロジェクトの完成品を「読むだけ」で画面に埋め込む（docs/332 §14・TRD §1.3.1）。
  // 中身は今の読み取り API が匿名に返しているものと同じ（同じ組み立て関数）。閲覧者を確かめる処理は無い（公開は完全匿名）。
  // DB を開かない・作り直さない・Drive も見ない。受付中かはこの時刻で判定する。
  // 完成品が無い・壊れている・止めている・例外 → null（画面は今までの API の経路で動く）。
  // report（任意）: 常時計測のために、埋め込んだか・しなかった理由・件数・読んだプロパティを返す
  var r = report || {};
  r.reason = 'error';
  try {
    var all = PropertiesService.getScriptProperties().getProperties();
    r.props = all;
    // 止めるスイッチ（機能フラグ）: 問題が出たらロールバックせずにプロパティ 1 つで止める
    if (String(all.PUBLIC_BOOT_DISABLED || '') === 'true') { r.reason = 'disabled'; return null; }
    var settings = readSnapshot_('publicSettings', all);
    var trainings = readSnapshot_('publicTrainings', all);
    if (!settings || !trainings || !settings.data || typeof settings.data !== 'object' || Array.isArray(settings.data)
      || !Array.isArray(trainings.data)) {
      r.reason = 'no-snapshot';
      return null;
    }
    var now = new Date();
    var open = selectOpenPublicTrainings_(trainings.data, now);
    var builtAtMs = Math.min(settings.builtAtMs, trainings.builtAtMs);
    r.reason = 'embedded';
    r.trainings = open.length;
    r.ageMin = Math.max(0, Math.floor((now.getTime() - builtAtMs) / 60000));
    return {
      v: PUBLIC_BOOT_FORMAT_,
      settings: settings.data,
      trainings: open,
      settingsVersion: String(settings.gen),
      trainingsVersion: publicTrainingsVersion_(open),
      builtAtMs: builtAtMs,
    };
  } catch (e) {
    console.warn('公開ポータルの初期データを埋め込めませんでした（API の経路で起動します）: ' + (e && e.message ? e.message : e));
    r.reason = 'error';
    return null;
  }
}

function buildPublicBootRefresh_(knownSettingsVersion, knownTrainingsVersion, report) {
  // 表示の後の取り直し refreshPublicBoot の中身（読み取りのみの action・docs/332 §14.3〜§14.4）。
  // 研修は毎回正本を読み、候補が完成品と違うときだけ書く。設定は snapshotNeedsRebuild_ の規則のときだけ作り直す。
  // 「作り直せ」の指定は受けない（匿名から重い処理を強制させない）。版が画面と同じ方は中身を送らない。
  var r = report || {};
  var db = SpreadsheetApp.openById(DB_SPREADSHEET_ID_FIXED);
  var all = PropertiesService.getScriptProperties().getProperties();
  r.props = all;
  var startedAt = Date.now();
  var now = new Date();
  var synced = syncPublicTrainingsSnapshot_(getRowsAsObjects_(db, 'T_研修'), now, all, startedAt);
  var candidates = synced.candidates;
  r.trainingsChanged = synced.changed;
  var trainings = selectOpenPublicTrainings_(candidates, now);
  var trainingsVersion = publicTrainingsVersion_(trainings);
  var rebuiltReport = {};
  var settings = refreshSnapshotIfNeeded_('publicSettings', SNAPSHOT_MAX_AGE_PUBLIC_SETTINGS_MS_,
    function() { return buildPublicPortalSettingsData_(db); }, all, getDbLastModifiedMs_(db), rebuiltReport);
  r.settingsRebuilt = !!(rebuiltReport.rebuilt && rebuiltReport.rebuilt.length);
  var settingsVersion = String(settings.gen);
  return {
    settings: knownSettingsVersion && knownSettingsVersion === settingsVersion ? null : settings.data,
    settingsVersion: settingsVersion,
    trainings: knownTrainingsVersion && knownTrainingsVersion === trainingsVersion ? null : trainings,
    trainingsVersion: trainingsVersion,
  };
}

var PUBLIC_THUMBNAIL_BATCH_MAX_COUNT_ = 20;
var PUBLIC_THUMBNAIL_BATCH_MAX_CHARS_ = 4 * 1024 * 1024;

function getPublicTrainingThumbnails_() {
  // 公開の研修一覧のサムネイルを 1 回でまとめて返す（docs/338 J4）。1 枚ずつの getFileThumbnail は、研修の件数分の
  // 冷えた往復と、1 回ごとの T_研修 の全行読み（isTrainingGuideDriveFileAllowed_）を起こしていた。
  // 対象はここで T_研修 を 1 回読んで決める（削除でない・受付中・案内状の項目が有効）。画面からファイルの指定は受けない。
  // 返すのは今の公開の研修一覧に出ている URL のサムネイルだけ（見られる人・見られるものは増えない）。
  var db = SpreadsheetApp.openById(DB_SPREADSHEET_ID_FIXED);
  var rows = getRowsAsObjects_(db, 'T_研修');
  var out = {};
  var count = 0;
  var chars = 0;
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    if (count >= PUBLIC_THUMBNAIL_BATCH_MAX_COUNT_) break;
    if (toBoolean_(row['削除フラグ'])) continue;
    if (!computeTrainingAvailability_(row).isApplicationOpen) continue;
    var url = publicTrainingFromRow_(row).thumbnailUrl;
    if (!url || Object.prototype.hasOwnProperty.call(out, url)) continue;
    var fileId = extractDriveFileId_(url);
    var dataUrl = fileId ? readStoredThumbnailDataUrl_(fileId) : makePdfSvgPlaceholder_('PDF');
    if (chars + dataUrl.length > PUBLIC_THUMBNAIL_BATCH_MAX_CHARS_) break;
    out[url] = dataUrl;
    chars += dataUrl.length;
    count += 1;
  }
  return { thumbnails: out };
}

// 研修の申込方法: 'none'（申込URL トグル無効＝閲覧のみ）/ 'external'（URL あり）/ 'internal'（URL 空）。
// 画面の resolveApplyCta（src/shared/trainingOptions.ts）と同じ規則。項目設定JSON が読めなければ既定（有効）。
function resolveTrainingApplyMode_(trainingRow) {
  var enabled = true;
  try {
    var opts = JSON.parse(String((trainingRow && trainingRow['項目設定JSON']) || '') || '{}');
    if (opts && opts.fieldConfig && opts.fieldConfig.applicationUrl === false) enabled = false;
  } catch (e) { /* 旧データ・壊れた JSON は既定（有効） */ }
  if (!enabled) return 'none';
  return String((trainingRow && trainingRow['申込URL']) || '').trim() ? 'external' : 'internal';
}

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
function matchTrainingApplicantMembership_(memberRows, staffRows, name, cmNumber) {
  var cm = normalizeCmNumberForKey_(cmNumber);
  if (!cm) return { code: 'NONE', memberId: '', staffId: '' };
  var nameKey = normalizeRosterKeyText_(name);
  if (!nameKey) return { code: 'UNMATCHED', memberId: '', staffId: '' };

  var activeMembers = {};
  var hits = [];
  (memberRows || []).forEach(function(r) {
    if (toBoolean_(r['削除フラグ'])) return;
    if (isInactiveMemberStatusForIdentity_(r['会員状態コード'])) return;
    var memberId = String(r['会員ID'] || '');
    var type = String(r['会員種別コード'] || '');
    activeMembers[memberId] = type;
    if (type !== 'INDIVIDUAL') return;
    // 登録側が空の番号は一致とみなさない（BR-19 と同じ）
    var dbCm = normalizeCmNumberForKey_(r['介護支援専門員番号']);
    if (!dbCm || dbCm !== cm) return;
    if (normalizeNameKey_(r['姓'], r['名']) !== nameKey) return;
    hits.push({ memberId: memberId, staffId: '' });
  });
  (staffRows || []).forEach(function(r) {
    if (toBoolean_(r['削除フラグ'])) return;
    if (String(r['職員状態コード'] || '') !== 'ENROLLED') return;
    var memberId = String(r['会員ID'] || '');
    if (activeMembers[memberId] !== 'BUSINESS') return;
    var dbCm = normalizeCmNumberForKey_(r['介護支援専門員番号']);
    if (!dbCm || dbCm !== cm) return;
    if (normalizeNameKey_(r['姓'], r['名']) !== nameKey) return;
    hits.push({ memberId: memberId, staffId: String(r['職員ID'] || '') });
  });
  if (hits.length !== 1) return { code: 'UNMATCHED', memberId: '', staffId: '' };
  return { code: 'MEMBER', memberId: hits[0].memberId, staffId: hits[0].staffId };
}

function sendTrainingApplicationReceipt_(db, email, name, training, applyId) {
  try {
    var applyMail = renderConfiguredMail_(db, 'TRAINING_APPLY_RECEIPT_SUBJECT', 'TRAINING_APPLY_RECEIPT_BODY',
      TRAINING_APPLY_RECEIPT_DEFAULT_SUBJECT, TRAINING_APPLY_RECEIPT_DEFAULT_BODY, {
        '申込者名': name,
        '研修名': String(training['研修名'] || ''),
        '開催日': formatTrainingDate_(training['開催日'], training['開催終了時刻']),
        '申込ID': applyId,
      });
    var result = deliverMail_('TRAINING_APPLY_RECEIPT', email, applyMail.subject, applyMail.body);
    return !!(result && result.sent === true && result.mode === 'LIVE');
  } catch (e) {
    Logger.log('申込確認メール送信失敗');
    return false;
  }
}

function applyTrainingExternal_(payload) {
  // 設定（受付中か・メールの文面と送信の方針）は 1 回だけ読む。この要求は設定を書かない
  beginSystemSettingsMemo_();
  try {
    var timing = { entered: Date.now(), evalToEntry: Date.now() - API_PROFILE_EVAL_STARTED_AT_MS_ };
    assertPublicPortalIntakeOpen_(getOrCreateDatabase_(), 'TRAINING');
    timing.intakeChecked = Date.now();
    return applyTrainingExternalMemoized_(payload, timing);
  } finally {
    endSystemSettingsMemo_();
  }
}

// 受付中を確かめた後の本体（timing は所要時間の記録）
function applyTrainingExternalMemoized_(payload, timing) {
  if (!payload) return JSON.stringify({ success: false, error: 'invalid_request' });
  // Honeypot チェック
  if (payload.honeypot) {
    return JSON.stringify({ success: false, error: 'invalid_request' });
  }
  var name = String(payload.name || '').trim();
  var furigana = String(payload.furigana || '').trim();
  var email = String(payload.email || '').trim();
  var phone = String(payload.phone || '').trim();
  var office = String(payload.officeName || '').trim();
  var trainingId = String(payload.trainingId || '').trim();
  var consent = payload.consent;
  var declaredCm = normalizeCmNumberForKey_(payload.careManagerNumber);

  if (!name || name.length > 100) return JSON.stringify({ success: false, error: '氏名が無効です' });
  // 番号は任意。入力があるときだけ書式を見る（管理画面と同じ 1〜10 桁の英数字。HN/HS 付きの会員がいるため）
  if (declaredCm && !isValidCmNumberRelaxed_(declaredCm)) return JSON.stringify({ success: false, error: '介護支援専門員番号は半角英数字で入力してください' });
  if (furigana.length > 100) return JSON.stringify({ success: false, error: 'フリガナが無効です' });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return JSON.stringify({ success: false, error: 'メールアドレスが無効です' });
  if (!phone || !/^[\d\-\+\(\)]+$/.test(phone) || phone.length > 20) return JSON.stringify({ success: false, error: '電話番号が無効です' });
  if (office.length > 100) return JSON.stringify({ success: false, error: '事業所名が無効です' });
  if (!trainingId) return JSON.stringify({ success: false, error: '研修IDが無効です' });
  if (!consent) return JSON.stringify({ success: false, error: 'プライバシーポリシーへの同意が必要です' });
  var operationId;
  try {
    operationId = normalizeOperationId_(payload.operationId);
  } catch (opErr) {
    return JSON.stringify({ success: false, error: opErr.message });
  }
  consumePublicSubmissionQuota_('TRAINING', email);
  timing.quota = Date.now();

  // 2026-12-19 docs/340 段 2（TRD §3.3 W1〜W8・データ・IF §15・BR-23 v2.8）:
  // 読むのは 1 回、書くのは 1 回の一括書き込み（外部申込者・申込・申込者数・操作記録をまとめて）。
  // 同じ操作ID の 2 回目は書かずに最初の申込ID を返す。受付メールとキャッシュの消去は鍵の外（W5）。
  // 以前は申込のたびに申込表の全行の区分の補正と、関係表の読み直しを
  // 3 回していた（ステージングで 12.2 秒）。補正は今の 3 経路が必ず区分を書くので、書き込みの途中では行わない。
  timing.started = Date.now();
  var planned = null;
  var outcome;
  var overflow = false;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  timing.locked = Date.now();
  try {
    var db = getOrCreateDatabase_();
    timing.opened = Date.now();
    var snap = readTrainingApplySnap_(db);
    timing.read = Date.now();
    var nowIso = new Date().toISOString();
    var recordContext = trainingApplyRecordContext_(snap);
    outcome = runRecordedOperation_({
      ss: db, operationId: operationId, actionName: 'applyTrainingExternal', boundary: 'public', actorId: '', timing: timing,
      headers: recordContext.headers, operationRows: recordContext.operationRows,
    }, function(tx) {
      planned = planExternalTrainingApplication_(tx, snap, {
        trainingId: trainingId, name: name, kana: furigana, email: email, phone: phone, officeName: office,
        declaredCm: declaredCm,
      }, nowIso);
      return { applyId: planned.applyId };
    });
    timing.committed = Date.now();
    // D2: 書いた後に定員を数え直し、超えていたら自分の申込だけを取り消す。送り直しは最初の申込が取り消されていたかを見る
    var writtenApplyId = String((outcome.result && outcome.result.applyId) || '');
    if (outcome.alreadyApplied) {
      overflow = isCapacityOverflowCanceledInSnap_(snap, writtenApplyId);
    } else {
      overflow = settleTrainingCapacityAfterCommit_(db, { index: planned.trainingIndex, row: planned.training },
        writtenApplyId, planned.applicants, nowIso).overflow;
    }
    timing.settled = Date.now();
  } catch (e) {
    if (e && e.publicApplyMessage) return JSON.stringify({ success: false, error: e.publicApplyMessage });
    throw e;
  } finally {
    lock.releaseLock();
  }

  var applyId = String((outcome.result && outcome.result.applyId) || '');
  if (overflow) {
    // 定員超過で取り消した（同時に届いた申込に席を譲った）。受付メールは送らない
    if (!outcome.alreadyApplied) {
      clearAllDataCache_();
      clearAdminDashboardCache_();
    }
    return JSON.stringify({ success: false, error: '定員に達しています' });
  }
  if (outcome.alreadyApplied) {
    // 同じ申込の送り直し。メールは最初の送信のときに扱った（2 通目を送らない）
    return JSON.stringify({ success: true, data: { applyId: applyId, alreadyApplied: true } });
  }
  clearAllDataCache_();
  clearAdminDashboardCache_();
  timing.cacheCleared = Date.now();
  var confirmationMailSent = sendTrainingApplicationReceipt_(getOrCreateDatabase_(), email, name, planned.training, applyId);
  timing.mailed = Date.now();
  var perf = {
    evalToEntry: timing.evalToEntry, intakeCheck: timing.intakeChecked - timing.entered,
    validateAndQuota: timing.quota - timing.intakeChecked, lockWait: timing.locked - timing.started,
    openDb: timing.opened - timing.locked, read: timing.read - timing.opened,
    opRecordLookup: timing.opRecordLookedUp - timing.read, plan: timing.planned - timing.opRecordLookedUp,
    commit: timing.commitCalled - timing.planned, afterCommit: timing.committed - timing.commitCalled,
    capacityRecount: timing.settled - timing.committed,
    cacheClear: timing.cacheCleared - timing.settled,
    mail: timing.mailed - timing.cacheCleared, total: timing.mailed - timing.entered,
  };
  console.log('[applyTrainingExternal] ms ' + JSON.stringify(perf));
  var response = { success: true, data: { applyId: applyId, confirmationMailSent: confirmationMailSent } };
  // 2026-12-19 計測（docs/340 段 2・D2 の判断材料）: 本番でないプロジェクトでだけ、内訳を応答に添える。
  // 公開ポータルの実行ログは匿名の実行のため実行数の画面に出ない。値は所要時間（ミリ秒）だけ
  if (!isProductionScript_()) response.data.stagingPerfMs = perf;
  return JSON.stringify(response);
}


// 申込者に見せる断りの理由（そのまま画面に出す）。それ以外の例外は想定外として上へ投げる
function publicApplyRefusal_(message) {
  var e = new Error(message);
  e.publicApplyMessage = message;
  return e;
}

// 読んだ行（snap: 表名 → 行の配列。行の位置 i はシートの i + 2 行目）から、公開の研修申込を書き込み計画に予約する。
// 確かめるのはすべて予約の前（W1）。DB には書かない（書くのは runRecordedOperation_ の一括書き込み）。
// input: { trainingId, name, kana, email, phone, officeName, declaredCm }
// 戻り値: { applyId, externalId, training, applicants }
function planExternalTrainingApplication_(tx, snap, input, nowIso) {
  var trainings = snap['T_研修'] || [];
  var tIndex = -1;
  for (var i = 0; i < trainings.length; i += 1) {
    if (String(trainings[i]['研修ID'] || '') === input.trainingId && !toBoolean_(trainings[i]['削除フラグ'])) { tIndex = i; break; }
  }
  if (tIndex < 0) throw publicApplyRefusal_('研修が見つかりません');
  var training = trainings[tIndex];

  var availability = computeTrainingAvailability_(training);
  if (!availability.isApplicationOpen) throw publicApplyRefusal_(availability.applicationStatusReason || '申込受付期間外です');
  // 2026-10-13: 研修の申込方法をサーバでも効かせる（画面 src/shared/trainingOptions.ts resolveApplyCta と同じ規則）。
  var applyMode = resolveTrainingApplyMode_(training);
  if (applyMode === 'none') throw publicApplyRefusal_('この研修は申込を受け付けていません。');
  if (applyMode === 'external') throw publicApplyRefusal_('この研修は案内にある申込フォームからお申し込みください。');

  // 定員は申込行から数える（3 経路で同じ数え方・countAppliedApplicants_ と同じ規則）
  var applied = getTrainingApplicationRows_(tx.ss, {
    appliedOnly: true, trainingId: input.trainingId,
    context: buildTrainingApplicationRelationContextFromRows_(snap), rows: snap['T_研修申込'] || [],
  });
  var capacity = Number(training['定員'] || 0);
  if (capacity > 0 && applied.length >= capacity) throw publicApplyRefusal_('定員に達しています');

  // 外部申込者はメールアドレスで同じ人とみなす（氏名での見分け・確認待ちは BR-23 の別の改修・docs/339）。
  // 2026-12-19 BR-23 v2.8: 同じ研修・同じ外部申込者の 2 件目も断らない（別のブラウザ・セッションからの申込は止められない）。
  // 同じ画面の二重送信は操作ID で 1 件にまとまる
  var externalId = txResolveExternalApplicant_(tx, snap, {
    name: input.name, kana: input.kana, email: input.email, phone: input.phone, officeName: input.officeName,
  }, nowIso).externalId;

  // BR-21: 会員かどうか。尋ねない研修では番号を受け取っても照合も保存もしない。
  var membership = { code: 'NOT_ASKED', memberId: '', staffId: '' };
  if (resolveTrainingAsksMemberNumber_(training)) {
    membership = matchTrainingApplicantMembership_(snap['T_会員'] || [], snap['T_事業所職員'] || [], input.name, input.declaredCm);
  }
  // 照合の列がまだ無いシート（スキーマ移行前）に書くと、会員かどうかが黙って落ちるので止める（fail-closed）
  if (txHeaders_(tx, 'T_研修申込').indexOf('会員照合結果コード') < 0) {
    throw publicApplyRefusal_('研修申込の受付を準備中です。しばらくしてからお申し込みください。');
  }
  var applyId = generateTrainingApplyId_();
  txAppend_(tx, 'T_研修申込', {
    '申込ID': applyId, '研修ID': input.trainingId, '申込者区分コード': 'EXTERNAL', '申込者ID': externalId,
    '申込状態コード': 'APPLIED', '申込日時': nowIso, '作成日時': nowIso, '更新日時': nowIso, '削除フラグ': false,
    '会員照合結果コード': membership.code, '照合会員ID': membership.memberId, '照合職員ID': membership.staffId,
    '申告介護支援専門員番号': membership.code === 'NOT_ASKED' ? '' : input.declaredCm,
  });

  // 研修の申込者数（表示用の写し）も同じ一括書き込みで更新する
  var tHeaders = txHeaders_(tx, 'T_研修');
  var tOrig = tHeaders.map(function(h) { return training[h] === undefined ? '' : training[h]; });
  var tNext = tOrig.slice();
  var applicants = applied.length + 1;
  if (tHeaders.indexOf('申込者数') >= 0) tNext[tHeaders.indexOf('申込者数')] = applicants;
  if (tHeaders.indexOf('更新日時') >= 0) tNext[tHeaders.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修', tIndex + 2, tOrig, tNext);

  return { applyId: applyId, externalId: externalId, training: training, trainingIndex: tIndex, applicants: applicants };
}

function cancelTrainingExternal_(payload) {
  assertPublicPortalIntakeOpen_(getOrCreateDatabase_(), 'TRAINING');
  if (!payload) return JSON.stringify({ success: false, error: 'パラメータが不足しています' });
  var applyId = String(payload.applyId || '').trim();
  var email = String(payload.email || '').trim();
  if (!applyId || !email) return JSON.stringify({ success: false, error: 'パラメータが不足しています' });
  var operationId;
  try {
    operationId = normalizeOperationId_(payload.operationId);
  } catch (opErr) {
    return JSON.stringify({ success: false, error: opErr.message });
  }

  // 2026-12-19 docs/340 段 2（TRD §3.3 W1〜W8・データ・IF §15）: 以前は鍵を取らずに申込行と申込者数を別々に書いていた
  // （同時の申込と取消で申込者数がずれる）。申込の取消・申込者数・操作記録を 1 回の一括書き込みで書く。
  // ※ 申込ID とメールアドレスでの取消は、BR-24（リンクでの取消）を出すときに廃止する
  var outcome;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    var db = getOrCreateDatabase_();
    var snap = readTrainingApplySnap_(db);
    var recordContext = trainingApplyRecordContext_(snap);
    outcome = runRecordedOperation_({
      ss: db, operationId: operationId, actionName: 'cancelTrainingExternal', boundary: 'public', actorId: '',
      headers: recordContext.headers, operationRows: recordContext.operationRows,
    }, function(tx) {
      planExternalTrainingCancel_(tx, snap, { applyId: applyId, email: email }, new Date().toISOString());
      return { canceled: true };
    });
  } catch (e) {
    if (e && e.publicApplyMessage) return JSON.stringify({ success: false, error: e.publicApplyMessage });
    throw e;
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
  }
  return JSON.stringify({ success: true, data: { canceled: true } });
}

// 公開の申込の取消を書き込み計画に予約する（確かめるのはすべて予約の前・W1）。snap は planExternalTrainingApplication_ と同じ
function planExternalTrainingCancel_(tx, snap, input, nowIso) {
  var applies = snap['T_研修申込'] || [];
  var aIndex = -1;
  for (var i = 0; i < applies.length; i += 1) {
    var r = applies[i];
    if (String(r['申込ID'] || '') === input.applyId && String(r['申込者区分コード'] || '') === 'EXTERNAL' && !toBoolean_(r['削除フラグ'])) {
      aIndex = i;
      break;
    }
  }
  if (aIndex < 0) throw publicApplyRefusal_('申込が見つかりません');
  var apply = applies[aIndex];

  var externals = snap['T_外部申込者'] || [];
  var external = null;
  for (var j = 0; j < externals.length; j += 1) {
    if (String(externals[j]['外部申込者ID'] || '') === String(apply['申込者ID'] || '') && !toBoolean_(externals[j]['削除フラグ'])) {
      external = externals[j];
      break;
    }
  }
  // メールアドレスは前後の空白と大文字小文字をそろえて比べる（BR-23 と同じ正規化。以前は大文字小文字を区別していた）
  if (!external || normalizeApplicantEmailKey_(external['メールアドレス']) !== normalizeApplicantEmailKey_(input.email)) {
    throw publicApplyRefusal_('メールアドレスが一致しません');
  }
  // 2026-10-13: 会員側の取消と同じ規則（キャンセル可の設定・開催日の当日まで・申込中だけ）
  if (String(apply['申込状態コード'] || '') !== 'APPLIED') throw publicApplyRefusal_('この申込は既に取り消されています');

  var trainingId = String(apply['研修ID'] || '');
  var trainings = snap['T_研修'] || [];
  var tIndex = -1;
  for (var k = 0; k < trainings.length; k += 1) {
    if (String(trainings[k]['研修ID'] || '') === trainingId) { tIndex = k; break; }
  }
  var tHeaders = txHeaders_(tx, 'T_研修');
  var training = tIndex >= 0 ? trainings[tIndex] : null;
  var tOrig = training ? tHeaders.map(function(h) { return training[h] === undefined ? '' : training[h]; }) : null;
  var tCols = {};
  tHeaders.forEach(function(h, idx) { tCols[h] = idx; });
  if (!training || !isTrainingCancelable_(tOrig, tCols)) {
    throw publicApplyRefusal_('この研修はキャンセルできません。事務局へお問い合わせください。');
  }

  var aHeaders = txHeaders_(tx, 'T_研修申込');
  var aOrig = aHeaders.map(function(h) { return apply[h] === undefined ? '' : apply[h]; });
  var aNext = aOrig.slice();
  aNext[aHeaders.indexOf('申込状態コード')] = 'CANCELED';
  // 取消日時も残す（以前の公開の取消は書いていなかった・管理者の取消と同じ）
  if (aHeaders.indexOf('取消日時') >= 0) aNext[aHeaders.indexOf('取消日時')] = nowIso;
  if (aHeaders.indexOf('更新日時') >= 0) aNext[aHeaders.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修申込', aIndex + 2, aOrig, aNext);

  // 申込者数は、取り消す申込を除いた有効な申込の数（3 経路で同じ数え方）
  var applied = getTrainingApplicationRows_(tx.ss, {
    appliedOnly: true, trainingId: trainingId,
    context: buildTrainingApplicationRelationContextFromRows_(snap), rows: applies,
  }).filter(function(row) { return String(row['申込ID'] || '') !== input.applyId; });
  var tNext = tOrig.slice();
  if (tCols['申込者数'] != null) tNext[tCols['申込者数']] = applied.length;
  if (tCols['更新日時'] != null) tNext[tCols['更新日時']] = nowIso;
  txUpdateRow_(tx, 'T_研修', tIndex + 2, tOrig, tNext);
  return { applicants: applied.length };
}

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
function buildChangeRequestCurrentValues_(changeData, memberRow, staffById) {
  var cellText = function(row, col) { return row[col] == null ? '' : String(row[col]); };
  var fields = {};
  var requested = changeData.fields || {};
  if (memberRow) {
    Object.keys(requested).forEach(function(k) {
      if (PUBLIC_UPDATE_FIELD_COLUMN_[k]) fields[k] = cellText(memberRow, PUBLIC_UPDATE_FIELD_COLUMN_[k]);
    });
  }
  var staff = {};
  (changeData.staffUpdate || []).forEach(function(u) {
    var staffRow = u && staffById[String(u.staffId || '')];
    if (!staffRow) return;
    var cur = {};
    Object.keys(STAFF_UPDATE_FIELD_COLUMN_).forEach(function(k) {
      if (u[k]) cur[k] = cellText(staffRow, STAFF_UPDATE_FIELD_COLUMN_[k]);
    });
    staff[String(u.staffId)] = cur;
  });
  return { fields: fields, staff: staff };
}

function publicUpdateAllowlistFor_(memberType) {
  return PUBLIC_UPDATE_ALLOWLIST_BY_TYPE_[String(memberType || '')] || PUBLIC_INDIVIDUAL_UPDATE_ALLOWLIST_;
}

function normalizeCmNumberForKey_(cm) {
  // v372.4: 大文字統一を追加（旧 8 桁数字データには影響なし）。HN/HS プレフィックス等の英字比較を統一。
  return String(cm || '').trim().replace(/\s/g, '').toUpperCase();
}

// v372.4: 介護支援専門員番号バリデーション + 大文字統一
// 厳格: 8 桁の半角数字（公開ポータルでの基本ルール）
// 緩和: 1〜10 桁の半角英数字（admin 例外運用）— 例: 看護師 HN12345678 / 社会福祉士 HS12345678
var CM_NUMBER_STRICT_RE_ = /^\d{8}$/;
var CM_NUMBER_RELAXED_RE_ = /^[A-Za-z0-9]{1,10}$/;
function isValidCmNumberStrict_(v) {
  return CM_NUMBER_STRICT_RE_.test(String(v || '').trim());
}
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

function generatePublicActionToken_() {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(Date.now()) + String(Math.random()) + String(Math.random())
  );
  return bytes.map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); }).join('').slice(0, 32);
}

function generateOtp_() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

// CM番号で個人会員を検索し OTP をメール送信する。
// セキュリティ: CM番号の有無を応答で露出しない（列挙防止）。
function sendPublicOtp_(payload) {
  var cmNumber = normalizeCmNumberForKey_(payload.cmNumber);
  var purpose = String(payload.purpose || '').trim();

  if (!/^\d{8}$/.test(cmNumber)) {
    return { sent: false, error: 'CM番号の形式が正しくありません（8桁の数字）' };
  }
  if (purpose !== 'update' && purpose !== 'withdrawal') {
    return { sent: false, error: 'invalid_purpose' };
  }

  var cache = CacheService.getScriptCache();
  var rateLimitKey = 'pub_otp_rl_' + cmNumber;
  var rateLimitRaw = cache.get(rateLimitKey);
  var rateLimit = rateLimitRaw ? JSON.parse(rateLimitRaw) : { count: 0 };
  if (rateLimit.count >= 5) {
    // レート制限超過でも同じ応答（列挙防止）
    return { sent: true };
  }

  var ss = getOrCreateDatabase_();
  var memberRows = getRowsAsObjects_(ss, 'T_会員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) &&
           String(r['会員種別コード'] || '') === 'INDIVIDUAL' &&
           !isInactiveMemberStatusForIdentity_(r['会員状態コード']) &&
           normalizeCmNumberForKey_(r['介護支援専門員番号']) === cmNumber;
  });

  rateLimit.count++;
  cache.put(rateLimitKey, JSON.stringify(rateLimit), 900);

  // 0件・複数件は列挙防止のため同じ応答を返す（メールは送信しない）
  if (memberRows.length !== 1) {
    return { sent: true };
  }

  var member = memberRows[0];
  var email = String(member['代表メールアドレス'] || '').trim();
  var memberId = String(member['会員ID'] || '');
  var memberName = (String(member['姓'] || '') + ' ' + String(member['名'] || '')).trim();

  if (!email) {
    return { sent: true };
  }

  var otp = generateOtp_();
  var otpKey = 'pub_otp_' + purpose + '_' + cmNumber;
  cache.put(otpKey, JSON.stringify({ otp: otp, memberId: memberId, attempts: 0 }), 600);

  var purposeLabel = purpose === 'withdrawal' ? '退会申請' : '会員情報変更';
  // v376.43: 件名/本文を設定値（無ければ既定）から差し込み描画。認証コード欠落を安全ガード。
  var otpMail = renderConfiguredMail_(ss, 'AUTH_OTP_SUBJECT', 'AUTH_OTP_BODY',
    AUTH_OTP_DEFAULT_SUBJECT, AUTH_OTP_DEFAULT_BODY, {
      '会員名': memberName,
      '用途': purposeLabel,
      '認証コード': otp,
      '有効期限': '10分間',
    }, otp);
  deliverMail_('AUTH_OTP', email, otpMail.subject, otpMail.body);

  return { sent: true };
}

// OTP を検証し、成功時に単一使用アクショントークンを発行する。
function verifyPublicOtp_(payload) {
  var cmNumber = normalizeCmNumberForKey_(payload.cmNumber);
  var otp = String(payload.otp || '').trim();
  var purpose = String(payload.purpose || '').trim();

  if (!/^\d{8}$/.test(cmNumber) || !/^\d{6}$/.test(otp) ||
      (purpose !== 'update' && purpose !== 'withdrawal')) {
    return { success: false, error: 'invalid_input' };
  }

  var cache = CacheService.getScriptCache();
  var otpKey = 'pub_otp_' + purpose + '_' + cmNumber;
  var otpRaw = cache.get(otpKey);

  if (!otpRaw) {
    return { success: false, error: 'otp_expired' };
  }

  var stored = JSON.parse(otpRaw);

  if (stored.attempts >= 5) {
    cache.remove(otpKey);
    return { success: false, error: 'too_many_attempts' };
  }

  if (stored.otp !== otp) {
    stored.attempts++;
    cache.put(otpKey, JSON.stringify(stored), 600);
    var remaining = 5 - stored.attempts;
    return { success: false, error: 'invalid_otp', remaining: remaining };
  }

  var token = generatePublicActionToken_();
  cache.put('pub_tok_' + purpose + '_' + token, JSON.stringify({ memberId: stored.memberId }), 1800);
  cache.remove(otpKey);

  return { success: true, token: token };
}

// ── v264: OTPなし本人確認フロー + 変更申請キュー ─────────────────────────────

// ステートレストークン（HMAC-SHA256署名）: CacheService非依存。
// キーは Script Properties の PUBLIC_TOKEN_SECRET（未設定時はフォールバック値）。
function createPublicIdentityToken_(data, ttlSeconds) {
  var secret = PropertiesService.getScriptProperties().getProperty('PUBLIC_TOKEN_SECRET') || 'hcmn_member_system_v264_fallback';
  var payload = JSON.stringify({ d: data, exp: Date.now() + ttlSeconds * 1000 });
  // v372.6 fix: UTF-8 charset を明示しないと日本語が ? に化ける（Utilities.base64EncodeWebSafe のデフォルト挙動）
  var encoded = Utilities.base64EncodeWebSafe(payload, Utilities.Charset.UTF_8);
  var sigBytes = Utilities.computeHmacSha256Signature(encoded, secret, Utilities.Charset.UTF_8);
  var sig = Utilities.base64EncodeWebSafe(sigBytes);
  return encoded + '.' + sig;
}

function verifyPublicIdentityToken_(token) {
  try {
    var parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    var encoded = parts[0];
    var sig = parts[1];
    var secret = PropertiesService.getScriptProperties().getProperty('PUBLIC_TOKEN_SECRET') || 'hcmn_member_system_v264_fallback';
    // v372.6 fix: HMAC sign 時と verify 時で charset を統一（UTF-8）
    var expectedSigBytes = Utilities.computeHmacSha256Signature(encoded, secret, Utilities.Charset.UTF_8);
    var expectedSig = Utilities.base64EncodeWebSafe(expectedSigBytes);
    // 2026-10-14（docs/307 E1）: 署名は時間一定で比べる（!== は最初に違った文字で止まり、かかる時間から署名を推測されうる）
    if (!secureCompareString_(sig, expectedSig)) return null;
    var decoded = Utilities.newBlob(Utilities.base64DecodeWebSafe(encoded)).getDataAsString();
    var obj = JSON.parse(decoded);
    if (!obj.exp || obj.exp < Date.now()) return null;
    return obj.d;
  } catch (e) {
    return null;
  }
}

// 電話番号の照合キー。数字だけを見る（ハイフン・空白・全角の揺れを吸収）。
// 全角数字はそのままだと落ちるため、半角へ寄せてから数字以外を捨てる。
function normalizePhoneForKey_(value) {
  return String(value == null ? '' : value)
    .replace(/[０-９]/g, function(ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
    .replace(/[^0-9]/g, '');
}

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
function getPublicIdentityCredentials_() {
  return {
    INDIVIDUAL: [
      { key: 'cmNumber',    column: '介護支援専門員番号', normalize: normalizeCmNumberForKey_, label: '介護支援専門員番号' },
      { key: 'phone',       column: '勤務先電話番号',     normalize: normalizePhoneForKey_,    label: '電話番号' },
      { key: 'mobilePhone', column: '携帯電話番号',       normalize: normalizePhoneForKey_,    label: '携帯電話番号' },
    ],
    BUSINESS: [
      { key: 'officeNumber', column: '事業所番号',     normalize: normalizeCmNumberForKey_, label: '事業所番号' },
      { key: 'phone',        column: '勤務先電話番号', normalize: normalizePhoneForKey_,    label: '電話番号' },
    ],
    SUPPORT: [
      { key: 'phone',       column: '勤務先電話番号', normalize: normalizePhoneForKey_, label: '電話番号' },
      { key: 'mobilePhone', column: '携帯電話番号',   normalize: normalizePhoneForKey_, label: '携帯電話番号' },
    ],
  };
}

// 名義の一致を見る。表記の揺れ（前後空白・全角空白・大小文字）は吸収するが、
// 文字そのものは変えない。事業所名は空白の入り方が揺れやすいのでこの正規化が要る。
function matchesPublicIdentityName_(memberType, member, payload) {
  if (memberType === 'BUSINESS') {
    var inName = normalizeRosterKeyText_(payload.officeName);
    if (!inName) return false;
    return normalizeRosterKeyText_(member['勤務先名']) === inName;
  }
  var inLast = normalizeRosterKeyText_(payload.lastName);
  var inFirst = normalizeRosterKeyText_(payload.firstName);
  if (!inLast || !inFirst) return false;
  return normalizeRosterKeyText_(member['姓']) === inLast
    && normalizeRosterKeyText_(member['名']) === inFirst;
}

// 本人確認（OTP不要）: 入力情報でDB照合し、成功時にアクショントークンを発行。
// 列挙防止: 照合失敗・未存在ともに同一エラーを返す。
// contactEmail はDB照合に使わず、確認メール送信先として保存する。
function verifyMemberIdentityForPublic_(payload) {
  var memberType = String(payload.memberType || '').trim();
  var purpose = String(payload.purpose || '').trim();
  var contactEmail = String(payload.contactEmail || '').trim();

  var credentials = getPublicIdentityCredentials_()[memberType];
  if (!credentials) {
    return { verified: false, error: 'invalid_member_type' };
  }
  if (purpose !== 'update' && purpose !== 'withdrawal') {
    return { verified: false, error: 'invalid_purpose' };
  }
  assertPublicPortalIntakeOpen_(getOrCreateDatabase_(), purpose === 'withdrawal' ? 'WITHDRAWAL' : 'MEMBER_UPDATE');
  if (!contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return { verified: false, error: '有効なメールアドレスを入力してください' };
  }

  // 入力された照合項目はちょうど 1 つ。複数受け付けると、どれで通ったかが
  // 分からなくなり、片方が空でも通る抜け道になる。
  var supplied = credentials.filter(function(c) {
    return c.normalize(payload[c.key]) !== '';
  });
  if (supplied.length !== 1) {
    return { verified: false, error: '照合に使う番号を 1 つだけ入力してください。' };
  }
  var credential = supplied[0];
  var idKey = credential.normalize(payload[credential.key]);

  // レート制限（同一の照合値につき 15 分以内 5 回まで）
  var cache = CacheService.getScriptCache();
  var rlKey = 'pub_id_rl_' + memberType + '_' + credential.key + '_' + idKey;
  var rlRaw = cache.get(rlKey);
  var rl = rlRaw ? JSON.parse(rlRaw) : { count: 0 };
  if (rl.count >= 5) {
    return { verified: false, error: '試行回数が上限を超えました。しばらくお待ちください。' };
  }
  rl.count++;
  cache.put(rlKey, JSON.stringify(rl), 900);

  var ss = getOrCreateDatabase_();
  var memberRows = getRowsAsObjects_(ss, 'T_会員').filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    if (isInactiveMemberStatusForIdentity_(r['会員状態コード'])) return false;
    if (String(r['会員種別コード'] || '') !== memberType) return false;
    // DB 側が空の行は、入力も空にすれば一致してしまう。空は必ず除く。
    var dbValue = credential.normalize(r[credential.column]);
    if (!dbValue || dbValue !== idKey) return false;
    return matchesPublicIdentityName_(memberType, r, payload);
  });

  if (memberRows.length !== 1) {
    return { verified: false, error: '入力内容と一致する会員情報が見つかりませんでした。' };
  }
  var member = memberRows[0];

  var memberId = String(member['会員ID'] || '');
  var applicantName = memberType === 'INDIVIDUAL'
    ? (String(member['姓'] || '') + ' ' + String(member['名'] || '')).trim()
    : String(member['勤務先名'] || '');

  // ステートレストークン（HMAC署名、CacheService非依存）
  var token = createPublicIdentityToken_(
    { memberId: memberId, memberType: memberType, contactEmail: contactEmail, applicantName: applicantName, purpose: purpose },
    1800
  );

  return { verified: true, token: token };
}

// 2026-10-13 operator 判断: 公開ポータルは登録済みの個人情報を一切返さない。
// 以前は在籍職員の一覧（氏名・フリガナ・メール・介護支援専門員番号）と在籍人数を返していた。
// 職員の変更・除籍は、申請者が入力した「今の氏名と介護支援専門員番号」で職員を特定する。

// 入力された氏名と介護支援専門員番号の 3 つがそろって一致する、その事業所の在籍職員を返す。
// 戻り値はサーバ内部でだけ使う。公開ポータルへは「一致したかどうか」以外を返さない。
// 照合規則は申請受付・照合ボタン・承認時で共通（ここが唯一の定義）。
function findPublicEnrolledStaffByIdentity_(staffRows, memberId, s) {
  var lastName = String((s && s.lastName) || '').trim();
  var firstName = String((s && s.firstName) || '').trim();
  var careManagerNumber = normalizeCmNumberForKey_(s && s.careManagerNumber);
  if (!lastName || !firstName || !/^\d{8}$/.test(careManagerNumber)) return [];
  return (staffRows || []).filter(function(r) {
    return !toBoolean_(r['削除フラグ']) &&
           String(r['会員ID'] || '') === String(memberId || '') &&
           String(r['職員状態コード'] || '') === 'ENROLLED' &&
           normalizeCmNumberForKey_(r['介護支援専門員番号']) === careManagerNumber &&
           String(r['姓'] || '').trim() === lastName &&
           String(r['名'] || '').trim() === firstName;
  });
}

// 職員の照合回数を数える。照合は「その氏名と番号の職員が在籍しているか」を確かめられてしまうので、
// トークンの有効期間（30 分）に 20 回までとする。照合ボタンと申請受付で同じ枠を使う。
function consumePublicStaffMatchQuota_(memberId, count) {
  var cache = CacheService.getScriptCache();
  var key = 'pub_staff_rl_' + String(memberId || '');
  var used = Number(cache.get(key) || 0) || 0;
  if (used + count > 20) return false;
  cache.put(key, String(used + count), 1800);
  return true;
}

// 事業所会員が入力した氏名と介護支援専門員番号で、在籍職員がちょうど 1 人に特定できるかを返す。
// 返すのは matched（真偽）だけ。職員ID・氏名・連絡先などは返さない。
function checkPublicStaffMatch_(payload) {
  var token = String(payload.token || '').trim();
  var stored = verifyPublicIdentityToken_(token);
  if (!stored) return { error: 'token_expired' };
  if (stored.memberType !== 'BUSINESS') return { error: '事業所会員専用の操作です' };
  if (!consumePublicStaffMatchQuota_(stored.memberId, 1)) {
    return { error: '照合の回数が上限を超えました。しばらくしてから最初からやり直してください。' };
  }
  var ss = getOrCreateDatabase_();
  var matches = findPublicEnrolledStaffByIdentity_(getRowsAsObjects_(ss, 'T_事業所職員'), stored.memberId, payload);
  return { matched: matches.length === 1 };
}

// 変更申請をT_変更申請に書き込む。DBは変更しない。管理者承認後に適用される。
function submitPublicChangeRequest_(payload) {
  var token = String(payload.token || '').trim();
  var stored = verifyPublicIdentityToken_(token);
  if (!stored) return { success: false, error: 'token_expired' };

  var requestType = String(payload.requestType || '').trim();
  var validTypes = ['MEMBER_UPDATE', 'WITHDRAWAL', 'STAFF_ADD', 'STAFF_REMOVE'];
  if (validTypes.indexOf(requestType) === -1) {
    return { success: false, error: 'invalid_request_type' };
  }
  consumePublicSubmissionQuota_('CHANGE_REQUEST', stored.memberId);
  // 2026-10-13: 本人確認の用途と申請の種類を一致させる。以前は変更用のトークンで退会申請も出せた。
  var expectedPurpose = requestType === 'WITHDRAWAL' ? 'withdrawal' : 'update';
  if (String(stored.purpose || '') !== expectedPurpose) {
    return { success: false, error: 'token_expired' };
  }
  assertPublicPortalIntakeOpen_(getOrCreateDatabase_(), requestType === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'MEMBER_UPDATE');

  // 変更内容のallowlistフィルタ
  var allowlist = publicUpdateAllowlistFor_(stored.memberType);

  var sanitizedFields = {};
  if (payload.fields && typeof payload.fields === 'object') {
    for (var i = 0; i < allowlist.length; i++) {
      var fk = allowlist[i];
      if (Object.prototype.hasOwnProperty.call(payload.fields, fk)) {
        var rawValue = String(payload.fields[fk] || '').trim();
        // v376: kana 列は全角カタカナに正規化（不正文字は throw）
        if (fk === 'lastKana' || fk === 'firstKana') {
          rawValue = normalizeAndValidateKana_(rawValue, fk === 'lastKana' ? 'セイ' : 'メイ');
        }
        sanitizedFields[fk] = rawValue;
      }
    }
  }

  var changeData = {
    fields: sanitizedFields,
    staffAdd: [],
    staffRemove: [],
    staffUpdate: [], // v372.5: 既存職員の情報変更
  };
  if (requestType === 'WITHDRAWAL') {
    var withdrawalMethod = String(payload.withdrawalMethod || 'FISCAL_YEAR_END');
    if (withdrawalMethod !== 'FISCAL_YEAR_END' && withdrawalMethod !== 'IMMEDIATE') {
      return { success: false, error: 'invalid_withdrawal_method' };
    }
    changeData.withdrawalMethod = withdrawalMethod;
  }

  // 事業所会員: スタッフ追加（必須フィールド検証）
  // 2026-10-13: 職員の追加も事業所会員だけ。以前は個人・賛助会員の申請でも受け付け、
  // 承認すると会員IDの下に職員行が作られる作りだった（画面は事業所会員にしか欄を出さない）。
  if (Array.isArray(payload.staffAdd) && payload.staffAdd.length > 0 && stored.memberType !== 'BUSINESS') {
    return { success: false, error: '事業所会員専用の操作です' };
  }
  var staffAddProblems = [];
  if (Array.isArray(payload.staffAdd)) {
    payload.staffAdd.forEach(function(s, si) {
      var lastName = String(s.lastName || '').trim();
      var firstName = String(s.firstName || '').trim();
      // v376: kana を normalize + validate（不正なら throw → このエントリは弾かれない代わりに申請自体が失敗）
      var lastKana = normalizeAndValidateKana_(s.lastKana || '', '職員のセイ');
      var firstKana = normalizeAndValidateKana_(s.firstKana || '', '職員のメイ');
      var careManagerNumber = normalizeCmNumberForKey_(s.careManagerNumber);
      var email = String(s.email || '').trim();
      // docs/307 S9（2026-10-24）: 以前は欠けた行を黙って捨て、受付完了と返していた。
      var addProblem = !lastName || !firstName || !lastKana || !firstKana ? '氏名とフリガナを入力してください。'
        : !/^\d{8}$/.test(careManagerNumber) ? '介護支援専門員番号は 8 桁の半角数字で入力してください。'
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'メールアドレスの形式が正しくありません。'
        : '';
      if (addProblem) {
        staffAddProblems.push('追加する職員 ' + (si + 1) + ' 人目: ' + addProblem);
        return;
      }
      changeData.staffAdd.push({ lastName: lastName, firstName: firstName, lastKana: lastKana, firstKana: firstKana, careManagerNumber: careManagerNumber, email: email });
    });
  }
  if (staffAddProblems.length > 0) {
    return { success: false, error: staffAddProblems.join('\n') };
  }

  // 事業所会員: 職員の除籍と情報変更は、入力された「今の氏名と介護支援専門員番号」で職員を特定する。
  // 2026-10-13: 画面に職員一覧を出さなくなったため、特定はサーバ側だけで行う。
  // 一致しないときは申請を受け付けず、何件目が一致しないかだけを返す（登録内容は返さない）。
  var staffRemoveInput = Array.isArray(payload.staffRemove) ? payload.staffRemove : [];
  var staffUpdateInput = Array.isArray(payload.staffUpdate) ? payload.staffUpdate : [];
  if ((staffRemoveInput.length > 0 || staffUpdateInput.length > 0) && stored.memberType !== 'BUSINESS') {
    return { success: false, error: '事業所会員専用の操作です' };
  }
  var staffRowsForMatch = [];
  if (staffRemoveInput.length > 0 || staffUpdateInput.length > 0) {
    if (!consumePublicStaffMatchQuota_(stored.memberId, staffRemoveInput.length + staffUpdateInput.length)) {
      return { success: false, error: '照合の回数が上限を超えました。しばらくしてから最初からやり直してください。' };
    }
    staffRowsForMatch = getRowsAsObjects_(getOrCreateDatabase_(), 'T_事業所職員');
  }

  // 事業所会員: スタッフ除籍（姓・名・CM番号で照合）
  for (var ri = 0; ri < staffRemoveInput.length; ri++) {
    var rs = staffRemoveInput[ri] || {};
    var removeTarget = {
      lastName: String(rs.lastName || '').trim(),
      firstName: String(rs.firstName || '').trim(),
      careManagerNumber: normalizeCmNumberForKey_(rs.careManagerNumber),
    };
    var removeMatches = findPublicEnrolledStaffByIdentity_(staffRowsForMatch, stored.memberId, removeTarget);
    if (removeMatches.length !== 1) {
      return { success: false, error: '除籍する職員 ' + (ri + 1) + ' 人目: 氏名と介護支援専門員番号に一致する在籍職員が見つかりません。' };
    }
    // 代表者は除籍できない（承認時に止まる申請を受け付けない）。代表者の変更は事務局が行う。
    if (String(removeMatches[0]['職員権限コード'] || '') === 'REPRESENTATIVE') {
      return { success: false, error: '除籍する職員 ' + (ri + 1) + ' 人目は代表者のため、ここでは除籍できません。代表者の変更は事務局へご連絡ください。' };
    }
    changeData.staffRemove.push(removeTarget);
  }

  // v372.5: 事業所会員: 既存職員の情報変更（変更したいフィールドのみ含める）
  // 2026-10-13: 対象は target（今の氏名・番号）で特定し、職員IDはサーバが引く。画面から職員IDは受け取らない。
  var updateAllowlist_ = ['lastName', 'firstName', 'lastKana', 'firstKana', 'email', 'careManagerNumber'];
  for (var ui = 0; ui < staffUpdateInput.length; ui++) {
    var us = staffUpdateInput[ui] || {};
    var ut = us.target || {};
    var updateTarget = {
      lastName: String(ut.lastName || '').trim(),
      firstName: String(ut.firstName || '').trim(),
      careManagerNumber: normalizeCmNumberForKey_(ut.careManagerNumber),
    };
    var updateMatches = findPublicEnrolledStaffByIdentity_(staffRowsForMatch, stored.memberId, updateTarget);
    if (updateMatches.length !== 1) {
      return { success: false, error: '情報を変更する職員 ' + (ui + 1) + ' 人目: 氏名と介護支援専門員番号に一致する在籍職員が見つかりません。' };
    }
    var entry = { staffId: String(updateMatches[0]['職員ID'] || ''), target: updateTarget };
    var hasAny = false;
    for (var k = 0; k < updateAllowlist_.length; k++) {
      var f = updateAllowlist_[k];
      if (!Object.prototype.hasOwnProperty.call(us, f)) continue;
      var v = String(us[f] || '').trim();
      if (v === '') continue; // 空欄 = 変更なし
      // docs/307 S10（2026-10-24）: 以前は形式違いの番号・メールを黙って外し、受付完了と返していた。
      if (f === 'careManagerNumber') {
        if (!/^\d{8}$/.test(v)) return { success: false, error: '情報を変更する職員 ' + (ui + 1) + ' 人目: 変更後の介護支援専門員番号は 8 桁の半角数字で入力してください。' };
      } else if (f === 'email') {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { success: false, error: '情報を変更する職員 ' + (ui + 1) + ' 人目: 変更後のメールアドレスの形式が正しくありません。' };
      } else if (f === 'lastKana' || f === 'firstKana') {
        // v376: kana 列は全角カタカナに正規化（不正文字は throw）
        v = normalizeAndValidateKana_(v, f === 'lastKana' ? '職員のセイ' : '職員のメイ');
      }
      entry[f] = v;
      hasAny = true;
    }
    if (hasAny) changeData.staffUpdate.push(entry);
  }

  // v372.6 fix: 全空の申請は拒否（fields も staffAdd/Remove/Update も空 / WITHDRAWAL は例外）
  var hasAnyChange = (changeData.fields && Object.keys(changeData.fields).length > 0)
    || (changeData.staffAdd && changeData.staffAdd.length > 0)
    || (changeData.staffRemove && changeData.staffRemove.length > 0)
    || (changeData.staffUpdate && changeData.staffUpdate.length > 0)
    || requestType === 'WITHDRAWAL';
  if (!hasAnyChange) {
    return { success: false, error: '変更内容が指定されていません。変更したい項目に入力してください。' };
  }

  // 2026-12-20（docs/340 §9.5・段 4 の 6 回目・TRD §3.3 W1〜W3・W5・データ・IF §15.6）: 操作ID は入力の確認の後で確かめる。
  // 申請の行と操作記録を鍵の中で 1 回の一括書き込みで書き、同じ操作ID の 2 回目は書かずに最初の受付番号を返す。
  // 以前は鍵も操作ID も無く、応答が届かずに送り直すと申請が 2 件になった。受付メールと Chat は書けた後・鍵の外で、新しく書いたときだけ
  var operationId;
  try {
    operationId = normalizeOperationId_(payload.operationId);
  } catch (opErr) {
    return { success: false, error: opErr.message };
  }
  var requestId = 'CR' + Date.now() + '_' + generatePublicActionToken_().slice(0, 8);
  var now = new Date().toISOString();

  var ss = getOrCreateDatabase_();
  // T_変更申請 が未作成の場合は自動作成（初回 push 後のスキーマ未反映を吸収）
  if (!ss.getSheetByName('T_変更申請')) {
    var newSheet = getOrCreateSheet_(ss, 'T_変更申請');
    writeSheetHeaders_(newSheet, テーブル定義['T_変更申請']);
  }
  var outcome;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: 'submitPublicChangeRequest', boundary: APP_SECURITY_BOUNDARY, actorId: '',
    }, function(tx) {
      txAppend_(tx, 'T_変更申請', {
        申請ID: requestId,
        会員ID: stored.memberId,
        会員種別コード: stored.memberType,
        申請種別コード: requestType,
        申請状態コード: 'PENDING',
        申請内容JSON: JSON.stringify(changeData),
        連絡先メールアドレス: stored.contactEmail,
        申請者表示名: stored.applicantName,
        申請日時: now,
        処理日時: '',
        処理者メールアドレス: '',
        処理備考: '',
        作成日時: now,
        更新日時: now,
        削除フラグ: false,
      });
      return { success: true, requestId: requestId };
    });
  } catch (writeErr) {
    return { success: false, error: writeErr && writeErr.message ? writeErr.message : String(writeErr) };
  } finally {
    lock.releaseLock();
  }
  var answer = { success: true, requestId: String((outcome.result && outcome.result.requestId) || ''),
    operationId: operationId, alreadyApplied: !!outcome.alreadyApplied };
  // 同じ操作ID の 2 回目は、受付メール・Chat を最初の送信のときに扱った（もう一度出さない）
  if (outcome.alreadyApplied) return answer;

  // v368: 申請者への受付確認メール（テンプレ化）。送れなくても受付は済んでいる（mailFailed で知らせる）
  try {
    sendApplicationReceiptMail_(ss, {
      contactEmail: stored.contactEmail,
      applicantName: stored.applicantName,
      requestId: requestId,
      requestType: requestType,
      memberTypeLabel: memberTypeLabel_(stored.memberType),
    });
  } catch (mailErr) {
    Logger.log('[submitPublicChangeRequest] 受付メールを送れませんでした: ' + (mailErr && mailErr.message ? mailErr.message : String(mailErr)));
    answer.mailFailed = true;
  }
  try {
    notifyMembershipChatForMember_(ss, 'REQUEST', stored.memberId, {
      '手続種別': chatMembershipRequestTypeLabel_(requestType, changeData.withdrawalMethod),
      '申請ID': requestId,
      '日時': now,
      '変更内容': buildChangeSummaryText_(changeData, requestType),
      '異常内容': '',
    });
  } catch (chatErr) {
    Logger.log('[submitPublicChangeRequest] Chat の受付通知を出せませんでした');
  }

  return answer;
}
