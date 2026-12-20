const files = ['board.html','assets/js/board.js','assets/js/store.js','assets/js/pwa.js','sw.js','manifest.json','assets/css/board.css'];
for (const f of files) {
  const r = await fetch('https://lhy86041-afk.github.io/hydrangea-sales/' + f + '?v=' + Date.now(), { cache: 'no-store' });
  const t = await r.text();
  const marks = {
    'assets/js/board.js': ['cleanupLegacyLandscape', 'ShotStore', 'fam-check'],
    'board.html': ['store.js', 'pwa.js', 'manifest.json'],
    'assets/js/store.js': ['hs-shots'],
    'sw.js': ['hs-shell-v1'],
    'manifest.json': ['绣球销量总览'],
    'assets/css/board.css': ['fam-check', 'notice--undo'],
    'assets/js/pwa.js': ['serviceWorker']
  }[f] || [];
  const bad = marks.filter(m => !t.includes(m));
  console.log(f, r.status, bad.length ? '缺:' + bad.join(',') : 'ok');
}
console.log('initOrientation 残留:', (await (await fetch('https://lhy86041-afk.github.io/hydrangea-sales/assets/js/board.js?x=' + Date.now())).text()).includes('initOrientation'));
