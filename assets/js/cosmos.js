/* ============================================================
   cosmos.js — 封面花瓣光斑（唯一的持续动效）
   日间用淡粉/淡紫的小光斑在浅底上缓慢漂移，夜间用发光的星点
   尊重 prefers-reduced-motion：只画一帧静态画面
   ============================================================ */
(function () {
  'use strict';

  var canvas = document.getElementById('cosmos');
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext('2d', { alpha: true });
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var W = 0, H = 0, DPR = 1, ts0 = 0, rafId = null;
  var motes = [], sprite = null, light = false;

  function rand(min, max) { return min + Math.random() * (max - min); }

  /* 光斑贴图：浅底上用偏深的花粉色，深底上用偏亮的暖白粉 */
  function makeSprite() {
    var size = 128;
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    if (light) {
      grd.addColorStop(0, 'rgba(206, 96, 140, 0.5)');
      grd.addColorStop(0.4, 'rgba(206, 110, 150, 0.16)');
      grd.addColorStop(1, 'rgba(206, 110, 150, 0)');
    } else {
      grd.addColorStop(0, 'rgba(255, 236, 244, 0.9)');
      grd.addColorStop(0.35, 'rgba(255, 178, 210, 0.3)');
      grd.addColorStop(1, 'rgba(240, 170, 205, 0)');
    }
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function build() {
    var area = Math.max(W * H, 1);
    var count = Math.round(Math.min(area / 22000, light ? 26 : 34));
    count = Math.max(count, light ? 14 : 18);

    motes = [];
    for (var i = 0; i < count; i++) {
      motes.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: rand(light ? 5 : 3, light ? 16 : 11),
        drift: rand(3, 9),            /* 每秒上升像素 */
        sway: rand(8, 26),
        swaySp: rand(0.25, 0.6),
        ph: Math.random() * Math.PI * 2,
        a: rand(light ? 0.16 : 0.3, light ? 0.42 : 0.75)
      });
    }
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    build();
  }

  function paint(t) {
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      var y = H + m.r - ((t * m.drift + m.ph * 90) % (H + m.r * 2));
      var x = m.x + Math.sin(t * m.swaySp + m.ph) * m.sway;
      /* 顶部与底部淡出，避免边缘突变 */
      var edge = Math.min(y / (H * 0.22), (H - y) / (H * 0.22), 1);
      ctx.globalAlpha = m.a * Math.max(edge, 0) * (0.75 + 0.25 * Math.sin(t * 0.5 + m.ph));
      var d = m.r * 2.6;
      ctx.drawImage(sprite, x - d / 2, y - d / 2, d, d);
    }
    ctx.globalAlpha = 1;
  }

  function frame(ts) {
    if (!ts0) ts0 = ts;
    paint((ts - ts0) / 1000);
    rafId = requestAnimationFrame(frame);
  }
  function start() {
    if (rafId || reduceMotion) return;
    rafId = requestAnimationFrame(frame);
  }
  function stop() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  }

  function applyTheme() {
    light = document.documentElement.getAttribute('data-theme') === 'light';
    sprite = makeSprite();
    resize();
    if (reduceMotion) paint(0);
  }

  window.addEventListener('resize', function () { resize(); if (reduceMotion) paint(0); }, { passive: true });
  window.addEventListener('orientationchange', function () { setTimeout(resize, 260); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else start();
  });
  document.addEventListener('hs-theme', applyTheme);

  light = document.documentElement.getAttribute('data-theme') === 'light';
  sprite = makeSprite();
  resize();

  if (reduceMotion) paint(0); else start();
})();
