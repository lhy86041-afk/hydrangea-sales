import { chromium } from 'playwright-core';
import fs from 'node:fs';
const IMGS = [
  'D:/xwechat_files/wxid_oc2g0ouuvtbc22_713a/temp/RWTemp/2026-12/9e20f478899dc29eb19741386f9343c8/2e78fce98cdd8a568790a0d8b2e05c87.jpg',
  'D:/xwechat_files/wxid_oc2g0ouuvtbc22_713a/temp/RWTemp/2026-12/9e20f478899dc29eb19741386f9343c8/1f21f23c2c4f9b087393e34746823bec.jpg'
];
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addInitScript(() => { sessionStorage.setItem('hs-entered', '1'); });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('[异常]', e.message));
await p.goto('http://localhost:8765/board.html', { waitUntil: 'load' });
for (const img of IMGS) {
  const b64 = fs.readFileSync(img).toString('base64');
  const out = await p.evaluate(async (b64) => {
    const bin = atob(b64); const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const f = new File([buf], 'shot.jpg', { type: 'image/jpeg' });
    const res = await OCR.recognizeDelivery(f, null, null);
    const sum = res.rows.reduce((s, r) => s + (r.qty || 0), 0);
    return { n: res.rows.length, sum: sum, declared: res.declared };
  }, b64);
  console.log(`行 ${out.n} / 识别合计 ${out.sum} / 单面合计 ${out.declared} → ` +
    (out.declared == null ? '没有合计行，跳过校验' : (out.sum === out.declared ? '一致 ✓' : '不一致 ✗')));
}
await b.close();
