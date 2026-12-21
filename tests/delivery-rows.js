import { chromium } from 'playwright-core';
import fs from 'node:fs';

const EXE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://localhost:8765';
const IMGS = process.env.ONLY ? [process.env.ONLY] : [
  'D:/xwechat_files/wxid_oc2g0ouuvtbc22_713a/temp/RWTemp/2026-12/9e20f478899dc29eb19741386f9343c8/b0e505908b23f5ddae20d54bb29e6bd7.jpg',
  'D:/xwechat_files/wxid_oc2g0ouuvtbc22_713a/temp/RWTemp/2026-12/9e20f478899dc29eb19741386f9343c8/c994e7a3d0dc6234a3f3a8867487501d.jpg'
];
/* 人工核对过的行数与合计：单据底部写着「数量：xx扎」 */
const TRUTH = {
  b0e505908b23f5ddae20d54bb29e6bd7: [18, 47],
  c994e7a3d0dc6234a3f3a8867487501d: [21, 81]
};

const browser = await chromium.launch({ executablePath: EXE, headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addInitScript(() => sessionStorage.setItem('hs-entered', '1'));
const p = await ctx.newPage();
p.on('console', m => { if (m.type() === 'error') console.log('页面报错:', m.text()); });
await p.goto(BASE + '/board.html', { waitUntil: 'load' });
await p.evaluate(() => localStorage.removeItem('hydrangea-sales-v1'));
await p.evaluate(() => (self.caches ? caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))) : null));
await p.reload({ waitUntil: 'load' });
if (process.env.DBG) await p.evaluate(() => { window.OCR_DEBUG = true; });
let failed = 0;

for (const img of IMGS) {
  const b64 = fs.readFileSync(img).toString('base64');
  const res = await p.evaluate(async (b64) => {
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const f = new File([buf], 'shot.jpg', { type: 'image/jpeg' });
    const out = await OCR.recognizeDelivery(f, null, null);
    return { rows: out.rows, texts: window.__OCR_DELIVERY || [] };
  }, b64);
  if (process.env.DBG) {
    const d = res.texts || {};
    console.log('左列 ' + (d.left || []).length + ' 块 / 右侧 ' + (d.mid || []).length + ' 块');
    (d.left || []).forEach(t => console.log('  L ' + t.text));
    (d.mid || []).forEach(t => console.log('  R ' + t.text));
  }
  const rows = res.rows;
  const sum = rows.reduce((s, r) => s + (r.qty || 0), 0);
  console.log('识别到 ' + rows.length + ' 行，合计 ' + sum + ' 扎');
  rows.forEach(r => console.log('   ' + (r.raw || '') + ' → ' + r.color + ' ' + r.grade + '级 ' + r.qty + (r.unresolved ? '  [待确认]' : '')));

  const key = Object.keys(TRUTH).find(k => img.includes(k));
  if (key) {
    const [wantRows, wantSum] = TRUTH[key];
    const ok = rows.length === wantRows && sum === wantSum;
    if (!ok) failed++;
    console.log((ok ? '✓ ' : '✗ ') + '应为 ' + wantRows + ' 行 / ' + wantSum + ' 扎');
  }
}

await browser.close();
if (failed) { console.log('\n有 ' + failed + ' 张没对上'); process.exit(1); }
console.log('\n全部对上');
