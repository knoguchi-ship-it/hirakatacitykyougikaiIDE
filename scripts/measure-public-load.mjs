// 公開ポータルの読み込み時間を計る（読むだけ・匿名・本番のデータは変えない）。
// docs/338 §2.4・docs/332 §15.4（予熱の前後比較）・S3 の効果確認で同じ計り方を使うために置く。
//
// 使い方:
//   node scripts/measure-public-load.mjs            … 3 回（1 回目が冷えた状態かは、直前に 16 分以上だれも開いていないかで決まる）
//   node scripts/measure-public-load.mjs --runs 1   … 1 回だけ（冷えた状態の計測は 1 回目だけが意味を持つ）
//   node scripts/measure-public-load.mjs --url <exec URL> --shell <枠の目印> --content <内容の目印>
//
// 計る区間（ページを開き始めてから）:
//   commit  … 最初の応答が届くまで（doGet の実行を含む）
//   shell   … アプリの枠（ヘッダーの文字）が出るまで
//   content … 設定を読み終えて内容（既定は「入会申込へ進む」）が出るまで。S3 の前は API の往復を待つ
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

// 正式の公開 URL は src/config/publicPortal.ts が正本（ここに写さない）
function publicUrlFromConfig() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'config', 'publicPortal.ts'), 'utf8');
  const m = src.match(/PUBLIC_PORTAL_BASE_URL\s*=\s*'([^']+)'/);
  if (!m) throw new Error('src/config/publicPortal.ts から公開 URL を読めません');
  return m[1];
}

const url = opt('url', publicUrlFromConfig());
const runs = Number(opt('runs', '3'));
const shellMark = opt('shell', 'お申込みポータル');
const contentMark = opt('content', '入会申込へ進む');
const timeoutMs = Number(opt('timeout', '90000'));

async function frameText(page) {
  const texts = [];
  for (const f of page.frames()) {
    try { texts.push(await f.evaluate(() => (document.body ? document.body.innerText : ''))); } catch { /* 読み込み中の枠 */ }
  }
  return texts.join('\n');
}

const browser = await chromium.launch();
const results = [];
try {
  for (let r = 0; r < runs; r += 1) {
    const context = await browser.newContext(); // 回ごとにキャッシュを持ち越さない
    const page = await context.newPage();
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'commit', timeout: timeoutMs });
    const row = { run: r + 1, commit: Date.now() - t0, shell: null, content: null };
    while (Date.now() - t0 < timeoutMs) {
      const text = await frameText(page);
      if (row.shell === null && text.includes(shellMark)) row.shell = Date.now() - t0;
      if (text.includes(contentMark)) { row.content = Date.now() - t0; break; }
      await page.waitForTimeout(100);
    }
    results.push(row);
    console.log(`[measure-public-load] ${r + 1}回目 commit=${row.commit}ms shell=${row.shell}ms content=${row.content}ms`);
    await context.close();
  }
} finally {
  await browser.close();
}
const contents = results.map((x) => x.content).filter((x) => x !== null).sort((a, b) => a - b);
const median = contents.length ? contents[Math.floor(contents.length / 2)] : null;
console.log(JSON.stringify({ at: new Date().toISOString(), url: url.replace(/\/s\/[^/]+\//, '/s/…/'), median, results }));
if (results.some((x) => x.content === null)) process.exitCode = 1;
