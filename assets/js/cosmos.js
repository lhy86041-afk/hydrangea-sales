/* ============================================================
   cosmos.js — 封面动效（克制版）
   1) 光斑：缓慢上浮的柔光点
   2) 花瓣：几片绣球花瓣缓缓飘落、轻微自转
   3) 视差：手指在屏幕上滑动时，花图与文字反向微移
   4) 尊重 prefers-reduced-motion：只画一帧静态画面
   ============================================================ */
(function () {
  'use strict';

  var canvas = document.getElementById('cosmos');
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext('2d', { alpha: true });
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var root = document.documentElement;

  var W = 0, H = 0, DPR = 1, ts0 = 0, rafId = null;
  var motes = [], petals = [], sprite = null, light = false;

  /* 视差：目标值与当前值 */
  var par = { tx: 0, ty: 0, x: 0, y: 0 };

  function rand(min, max) { return min + Math.random() * (max - min); }

  /* ---------- 光斑贴图 ---------- */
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
    var count = Math.round(Math.min(area / 22000, light ? 24 : 30));
    count = Math.max(count, light ? 12 : 16);

    motes = [];
    for (var i = 0; i < count; i++) {
      motes.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: rand(light ? 5 : 3, light ? 15 : 10),
        drift: rand(3, 9),
        sway: rand(8, 26),
        swaySp: rand(0.25, 0.6),
        ph: Math.random() * Math.PI * 2,
        a: rand(light ? 0.14 : 0.26, light ? 0.38 : 0.7)
      });
    }

    /* 花瓣：数量少、速度慢，才像真花在落 */
    petals = [];
    var pc = light ? 7 : 7;
    for (var j = 0; j < pc; j++) {
      petals.push({
        x: rand(W * 0.08, W * 0.96),
        y: rand(-H * 0.4, H),
        r: rand(10, 19),
        vy: rand(9, 20),              /* 每秒下落像素 */
        sway: rand(14, 34),
        swaySp: rand(0.3, 0.75),
        rot: Math.random() * Math.PI * 2,
        rotSp: rand(-0.5, 0.5),
        ph: Math.random() * Math.PI * 2,
        a: rand(light ? 0.38 : 0.4, light ? 0.72 : 0.74)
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

  /* ---------- 花瓣形状 ---------- */
  function petalPath(r) {
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.bezierCurveTo(r * 0.92, -r * 0.52, r * 0.62, r * 0.62, 0, r);
    ctx.bezierCurveTo(-r * 0.62, r * 0.62, -r * 0.92, -r * 0.52, 0, -r);
    ctx.closePath();
  }

  function paint(t) {
    ctx.clearRect(0, 0, W, H);

    /* --- 光斑 --- */
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      var y = H + m.r - ((t * m.drift + m.ph * 90) % (H + m.r * 2));
      var x = m.x + Math.sin(t * m.swaySp + m.ph) * m.sway;
      var edge = Math.min(y / (H * 0.22), (H - y) / (H * 0.22), 1);
      ctx.globalAlpha = m.a * Math.max(edge, 0) * (0.75 + 0.25 * Math.sin(t * 0.5 + m.ph));
      var d = m.r * 2.6;
      ctx.drawImage(sprite, x - d / 2, y - d / 2, d, d);
    }

    /* --- 花瓣 --- */
    for (var k = 0; k < petals.length; k++) {
      var p = petals[k];
      var py = ((p.y + t * p.vy) % (H + 120)) - 60;
      var px = p.x + Math.sin(t * p.swaySp + p.ph) * p.sway;
      var rot = p.rot + t * p.rotSp;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.globalAlpha = p.a * (0.72 + 0.28 * Math.sin(t * 0.7 + p.ph));
      if (!light) {
        ctx.shadowColor = 'rgba(255, 168, 208, 0.6)';
        ctx.shadowBlur = 14;
      }
      var grd = ctx.createLinearGradient(0, -p.r, 0, p.r);
      if (light) {
        grd.addColorStop(0, 'rgba(246, 205, 222, 0.95)');
        grd.addColorStop(1, 'rgba(226, 154, 186, 0.8)');
      } else {
        grd.addColorStop(0, 'rgba(255, 226, 238, 0.95)');
        grd.addColorStop(1, 'rgba(236, 168, 200, 0.85)');
      }
      ctx.fillStyle = grd;
      petalPath(p.r);
      ctx.fill();
      ctx.restore();
    }

    ctx.globalAlpha = 1;
  }

  function frame(ts) {
    if (!ts0) ts0 = ts;
    var t = (ts - ts0) / 1000;
    paint(t);

    /* 视差：缓动跟随，位移很小 */
    par.x += (par.tx - par.x) * 0.05;
    par.y += (par.ty - par.y) * 0.05;
    root.style.setProperty('--mx', (par.x * 9).toFixed(2) + 'px');
    root.style.setProperty('--my', (par.y * 7).toFixed(2) + 'px');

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
    light = root.getAttribute('data-theme') === 'light';
    sprite = makeSprite();
    resize();
    if (reduceMotion) paint(0);
  }

  /* ---------- 事件 ---------- */
  window.addEventListener('resize', function () { resize(); if (reduceMotion) paint(0); }, { passive: true });
  window.addEventListener('orientationchange', function () { setTimeout(resize, 260); });

  window.addEventListener('pointermove', function (e) {
    par.tx = (e.clientX / Math.max(W, 1) - 0.5) * 2;
    par.ty = (e.clientY / Math.max(H, 1) - 0.5) * 2;
  }, { passive: true });

  window.addEventListener('touchmove', function (e) {
    if (!e.touches.length) return;
    par.tx = (e.touches[0].clientX / Math.max(W, 1) - 0.5) * 2;
    par.ty = (e.touches[0].clientY / Math.max(H, 1) - 0.5) * 2;
  }, { passive: true });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else start();
  });
  document.addEventListener('hs-theme', applyTheme);

  /* ---------- 初始化 ---------- */
  light = root.getAttribute('data-theme') === 'light';
  sprite = makeSprite();
  resize();
  if (reduceMotion) paint(0); else start();
})();
