import { chromium } from 'playwright-core';
import fs from 'node:fs';

const EXE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://localhost:8765';
const IMGS = process.env.ONLY ? [process.env.ONLY] : [
  'D:/xwechat_files/wxid_oc2g0ouuvtbc22_713a/temp/RWTemp/2026-12/9e20f478899dc29eb19741386f9343c8/2e78fce98cdd8a568790a0d8b2e05c87.jpg',
  'D:/xwechat_files/wxid_oc2g0ouuvtbc22_713a/temp/RWTemp/2026-12/9e20f478899dc29eb19741386f9343c8/1f21f23c2c4f9b087393e34746823bec.jpg'
];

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
}

await browser.close();
