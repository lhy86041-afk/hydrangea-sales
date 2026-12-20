import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const ctx = await b.newContext();
await ctx.addInitScript(() => { sessionStorage.setItem('hs-entered','1'); });
const p = await ctx.newPage();
await p.goto('http://localhost:8765/board.html', { waitUntil: 'load' });
const W = 1000, H = 1400;
await p.evaluate(() => { window.__x = 0; });

/* 造一个 OCR 文本块：text + 中心坐标（x 为真实像素，内部会按 0.54W 反向还原） */
const box = (x, y, w = 90, h = 26) => [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];

const cases = [
  {
    name: 'A 花材块并进单价数字',
    left: [{ text: '绣球-海粉2.82', box: box(100, 200, 120) }, { text: '色', box: box(60, 226, 30) }],
    mid: [{ text: '50-60cmB级', box: box(700, 200) }, { text: '4', box: box(890, 200, 20) }],
    want: { n: 1, color: '海粉色', grade: 'B', qty: 4 }
  },
  {
    name: 'B 等级缺「级」字',
    left: [{ text: '绣球-海蓝', box: box(100, 300) }, { text: '色', box: box(60, 326, 30) }],
    mid: [{ text: '50-60cmB', box: box(700, 300) }, { text: '2', box: box(890, 300, 20) }],
    want: { n: 1, color: '海蓝色', grade: 'B', qty: 2 }
  },
  {
    name: 'C 长度里的 50 不能被当数量',
    left: [{ text: '绣球-浅粉', box: box(100, 400) }, { text: '色', box: box(60, 426, 30) }],
    mid: [{ text: '50-60cmA级', box: box(660, 400) }, { text: '50', box: box(560, 400, 20) }],
    want: { n: 1, color: '浅粉色', grade: 'A', qty: 0 }
  },
  {
    name: 'D 数量列整体右移/两块都在右侧',
    left: [{ text: '绣球-深粉', box: box(100, 500) }, { text: '色', box: box(60, 526, 30) }],
    mid: [{ text: '60-70cmA级', box: box(680, 500) }, { text: '16', box: box(860, 500, 24) }, { text: '2', box: box(860, 560, 20) }],
    want: { n: 1, color: '深粉色', grade: 'A', qty: 16 }
  }
];

let fail = 0;
for (const c of cases) {
  const rows = await p.evaluate(({ left, mid, W, H }) => {
    const fix = list => list.map(t => ({ text: t.text, box: t.box.map(([x, y]) => [x - W * 0.54, y]) }));
    const out = OCR.parseDelivery(left, fix(mid), W, H);
    return out.map(r => ({ color: r.color, grade: r.grade, qty: r.qty }));
  }, { left: c.left, mid: c.mid, W, H });
  const r = rows[0] || {};
  const ok = rows.length === c.want.n && r.color === c.want.color && r.grade === c.want.grade && r.qty === c.want.qty;
  if (!ok) fail++;
  console.log((ok ? '✓ ' : '✗ ') + c.name + ' → ' + JSON.stringify(rows) + (ok ? '' : ' 期望 ' + JSON.stringify(c.want)));
}
console.log(fail ? '有 ' + fail + ' 项不符' : '全部通过');
await b.close();
