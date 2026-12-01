import { execSync } from 'child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  MEMBER_ALLOWED_ACTIONS_LIST,
  collectFunctionDeclarations,
  injectMenuRegistryPlaceholders,
  injectMemberFiscalStatusPlaceholders,
  injectTrainingDatePlaceholders,
  injectTrainingRulesPlaceholders,
  injectMemberTypesPlaceholders,
  injectDriveFilePlaceholders,
  // 2026-09-27: pruner とコード変形は gas-boundary-utils.mjs に一本化（3 箇所の複製を解消）。
  assertAllowedTopLevelFunctions,
  pruneUnreachableFunctionDeclarations,
  removeDisallowedActionHandlers,
  removeIfBlock,
  removeTopLevelFunctionDeclarations,
  replaceObjectLiteral,
  buildInputFingerprint,
  stampBuildFingerprint,
} from './gas-boundary-utils.mjs';
import { createHash } from 'node:crypto';
import { serializeMenuRegistryForGas } from './menu-registry.mjs';
import { serializeMemberFiscalStatusForGas } from '../src/shared/memberFiscalStatus.mjs';
import { serializeTrainingDateForGas } from '../src/shared/trainingDate.mjs';
import { serializeTrainingRulesForGas } from '../src/shared/trainingRules.mjs';
import { serializeMemberTypesForGas } from '../src/shared/memberTypes.mjs';
import { serializeDriveFileForGas } from '../src/shared/driveFile.mjs';
import { readGasSource } from './lib/gas-source.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const memberGasDir = join(root, 'gas', 'member');
const preserveFiles = {
  '.clasp.json': true,
  '.clasp.json.example': true,
  'appsscript.json': true,
  'README.md': true,
};

function run(cmd, env = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
}











function buildMemberCode(source) {
  let code = injectMenuRegistryPlaceholders(source, serializeMenuRegistryForGas());
  code = injectMemberFiscalStatusPlaceholders(code, serializeMemberFiscalStatusForGas());
  code = injectTrainingDatePlaceholders(code, serializeTrainingDateForGas());
  code = injectTrainingRulesPlaceholders(code, serializeTrainingRulesForGas());
  code = injectMemberTypesPlaceholders(code, serializeMemberTypesForGas());
  code = injectDriveFilePlaceholders(code, serializeDriveFileForGas());
  code = code.replace("var APP_SECURITY_BOUNDARY = 'public';", "var APP_SECURITY_BOUNDARY = 'member';");
  code = replaceObjectLiteral(code, 'PUBLIC_ALLOWED_ACTIONS', '{}');
  code = replaceObjectLiteral(code, 'ADMIN_LOGIN_ACTIONS', '{}');
  code = replaceObjectLiteral(code, 'ADMIN_ACTION_PERMISSIONS', '{}');
  code = removeDisallowedActionHandlers(code, MEMBER_ALLOWED_ACTIONS_LIST);
  code = removeIfBlock(code, 'requiredPerms');
  code = removeIfBlock(code, 'adminBootRoute'); // 2026-11-15 docs/332 §13: 管理画面の初期データの埋め込みは管理 split だけ
  code = removeIfBlock(code, 'publicBootRoute'); // 2026-11-29 docs/332 §14: 公開ポータルの埋め込みは公開 split だけ
  code = pruneUnreachableFunctionDeclarations(code, ['doGet', 'processApiRequest'], 'build-member-gas');
  code = removeTopLevelFunctionDeclarations(code, [
    'rebuildDatabaseSchema',
    'cleanupDatabaseSheets',
    'buildDefinedScopeOnly',
    'getDbInfo',
    'seedDemoData',
  ], 'build-member-gas');
  assertAllowedTopLevelFunctions(code, ['doGet', 'processApiRequest'], 'build-member-gas');
  return code;
}

function ensureMemberGasDir() {
  if (!existsSync(memberGasDir)) {
    mkdirSync(memberGasDir, { recursive: true });
    return;
  }
  var entries = readdirSync(memberGasDir, { withFileTypes: true });
  entries.forEach((entry) => {
    if (preserveFiles[entry.name]) {
      return;
    }
    rmSync(join(memberGasDir, entry.name), { recursive: true, force: true });
  });
}

ensureMemberGasDir();

run('npx vite build', { VITE_APP: 'member' });
run('node scripts/compress-html.mjs');


// 生成物の鮮度を刻む（docs/296 §4.1）。入力は gas-src 本体・このビルドスクリプト・共通変形ヘルパ。
// test:gas-build-sync が同じ入力を再ハッシュして突き合わせ、build 忘れを検出する。
const buildFingerprint = buildInputFingerprint(createHash, [
  readGasSource(root),
  readFileSync(new URL(import.meta.url), 'utf8'),
  readFileSync(new URL('./gas-boundary-utils.mjs', import.meta.url), 'utf8'),
]);

const backendCode = readGasSource(root);
writeFileSync(
  join(memberGasDir, 'Code.gs'),
  stampBuildFingerprint(buildMemberCode(backendCode), buildFingerprint),
  'utf8',
);
console.log('Generated gas/member/Code.gs from gas-src/*.gs with member boundary, registry, and action handlers');

// appsscript.json は gas/member/ の固有設定ファイルを使用（backend からコピーしない）
console.log('Kept gas/member/appsscript.json (project-specific, not overwritten)');

copyFileSync(join(root, 'dist', 'index.html'), join(memberGasDir, 'index.html'));
console.log('Copied dist/index.html -> gas/member/index.html');

console.log('\nbuild:gas:member complete.');
