import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EXE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://localhost:8765';

/* 样本图放在 tests/fixtures，配一份 truth.json（文件名 → [行数, 合计扎数]）。
   想加新样本：把图丢进目录，补一行 truth.json 就行 */
const FIX = path.resolve('tests/fixtures');
const TRUTH = fs.existsSync(path.join(FIX, 'truth.json'))
  ? JSON.parse(fs.readFileSync(path.join(FIX, 'truth.json'), 'utf8'))
  : {};
const IMGS = process.env.ONLY ? [process.env.ONLY] : Object.keys(TRUTH).map((n, i) => {
  /* truth 的键可以是文件名，也可以是文件名里的一段（老样本按哈希命名） */
  const p = path.join(FIX, n);
  return fs.existsSync(p) ? p : n;
});
if (!IMGS.length) {
  console.log('tests/fixtures 里没有样本图，跳过');
  process.exit(0);
}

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
    return { rows: out.rows, declared: out.declared, reconciled: out.reconciled, texts: window.__OCR_DELIVERY || [], shape: window.__OCR_SHAPE || [] };
  }, b64);
  if (process.env.DBG) {
    const d = res.texts || {};
    console.log('左列 ' + (d.left || []).length + ' 块 / 右侧 ' + (d.mid || []).length + ' 块');
    (res.shape || []).forEach(s => console.log('   #' + s.row + ' 块数 ' + s.n + ' 字形读 ' + s.shape + ' [' + (s.boxes || []).join(' ') + ']'));
  }
  const rows = res.rows;
  const sum = rows.reduce((s, r) => s + (r.qty || 0), 0);
  console.log('识别到 ' + rows.length + ' 行，合计 ' + sum + ' 扎，单据写 ' + (res.declared || '—'));
  if (res.reconciled) console.log('   已按单据合计补差额 ' + res.reconciled.delta + ' 扎到第 ' + res.reconciled.row + ' 行');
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
