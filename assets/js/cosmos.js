/* ============================================================
   cosmos.js — 粒子星场 / 星座连线 / 流星 / 视差
   ============================================================ */
(function () {
  'use strict';

  var canvas = document.getElementById('cosmos');
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext('2d', { alpha: true });
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var W = 0, H = 0, DPR = 1;
  var stars = [], dust = [], shooters = [];
  var glowSprite = null;
  var pointer = { x: 0.5, y: 0.5, cx: 0.5, cy: 0.5 };
  var rafId = null;
  var nextShootAt = 2500;
  var startTs = 0;

  /* ---------- 生成发光贴图（避免每帧创建渐变） ---------- */
  function makeGlow() {
    var size = 96;
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grd.addColorStop(0, 'rgba(255, 234, 242, 0.85)');
    grd.addColorStop(0.35, 'rgba(255, 186, 214, 0.26)');
    grd.addColorStop(1, 'rgba(240, 170, 205, 0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function rand(min, max) { return min + Math.random() * (max - min); }

  function build() {
    var area = Math.max(W * H, 1);
    var count = Math.round(Math.min(area / 6200, 170));
    count = Math.max(count, 55);

    stars = [];
    for (var i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        z: rand(0.25, 1),
        r: rand(0.5, 1.7),
        ph: Math.random() * Math.PI * 2,
        sp: rand(0.4, 1.2),
        hue: Math.random() < 0.16 ? 'rose' : (Math.random() < 0.3 ? 'cyan' : 'white')
      });
    }

    dust = [];
    var dc = Math.round(count * 0.55);
    for (var j = 0; j < dc; j++) {
      dust.push({
        x: Math.random() * W,
        y: Math.random() * H,
        s: rand(14, 46),
        a: rand(0.05, 0.2),
        ph: Math.random() * Math.PI * 2,
        sp: rand(0.15, 0.5)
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

  function colorOf(star, alpha) {
    if (star.hue === 'rose') return 'rgba(255, 178, 208, ' + alpha + ')';
    if (star.hue === 'cyan') return 'rgba(196, 214, 255, ' + alpha + ')';
    return 'rgba(255, 246, 250, ' + alpha + ')';
  }

  function spawnShooter() {
    var fromLeft = Math.random() > 0.45;
    shooters.push({
      x: fromLeft ? rand(-40, W * 0.35) : rand(W * 0.5, W + 40),
      y: rand(-20, H * 0.45),
      vx: (fromLeft ? 1 : -1) * rand(4.2, 7.4),
      vy: rand(1.8, 3.4),
      life: 0,
      maxLife: rand(700, 1200),
      len: rand(70, 150)
    });
  }

  function frame(ts) {
    if (!startTs) startTs = ts;
    var t = (ts - startTs) / 1000;

    pointer.cx += (pointer.x - pointer.cx) * 0.05;
    pointer.cy += (pointer.y - pointer.cy) * 0.05;
    var px = (pointer.cx - 0.5) * 2;
    var py = (pointer.cy - 0.5) * 2;

    ctx.clearRect(0, 0, W, H);

    /* --- 尘埃光斑 --- */
    for (var d = 0; d < dust.length; d++) {
      var du = dust[d];
      var ddx = Math.sin(t * du.sp + du.ph) * 16 + px * 10;
      var ddy = Math.cos(t * du.sp * 0.8 + du.ph) * 14 + py * 10;
      ctx.globalAlpha = du.a * (0.7 + 0.3 * Math.sin(t * 0.6 + du.ph));
      ctx.drawImage(glowSprite, du.x + ddx - du.s / 2, du.y + ddy - du.s / 2, du.s, du.s);
    }
    ctx.globalAlpha = 1;

    /* --- 星座连线 --- */
    var maxDist = Math.min(W, H) * 0.22;
    var maxDist2 = maxDist * maxDist;
    var pts = [];
    for (var k = 0; k < stars.length; k++) {
      var s0 = stars[k];
      if (s0.z < 0.55) continue;
      pts.push({
        x: s0.x + px * s0.z * 26,
        y: s0.y + py * s0.z * 26
      });
    }
    ctx.lineWidth = 0.7;
    for (var a = 0; a < pts.length; a++) {
      for (var b = a + 1; b < pts.length; b++) {
        var dx = pts[a].x - pts[b].x;
        var dy = pts[a].y - pts[b].y;
        var dist2 = dx * dx + dy * dy;
        if (dist2 > maxDist2) continue;
        var alpha = (1 - dist2 / maxDist2) * 0.11;
        ctx.strokeStyle = 'rgba(255, 200, 222, ' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
        ctx.stroke();
      }
    }

    /* --- 星点 --- */
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      var tw = 0.55 + 0.45 * Math.sin(t * st.sp + st.ph);
      var x = st.x + px * st.z * 26;
      var y = st.y + py * st.z * 26;
      var r = st.r * (0.8 + 0.45 * st.z);

      if (st.z > 0.82) {
        ctx.globalAlpha = 0.22 * tw;
        ctx.drawImage(glowSprite, x - r * 7, y - r * 7, r * 14, r * 14);
      }
      ctx.globalAlpha = 0.25 + 0.75 * tw * st.z;
      ctx.fillStyle = colorOf(st, 1);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    /* --- 流星 --- */
    if (ts > nextShootAt) {
      spawnShooter();
      nextShootAt = ts + rand(3200, 8200);
    }
    for (var m = shooters.length - 1; m >= 0; m--) {
      var sh = shooters[m];
      sh.life += 16;
      sh.x += sh.vx * 2.2;
      sh.y += sh.vy * 2.2;
      var p = sh.life / sh.maxLife;
      if (p >= 1) { shooters.splice(m, 1); continue; }

      var fade = Math.sin(Math.PI * Math.min(p, 1)) * 0.9;
      var tailX = sh.x - sh.vx * (sh.len / 8);
      var tailY = sh.y - sh.vy * (sh.len / 8);
      var grad = ctx.createLinearGradient(sh.x, sh.y, tailX, tailY);
      grad.addColorStop(0, 'rgba(255, 255, 255, ' + (fade * 0.85).toFixed(3) + ')');
      grad.addColorStop(0.5, 'rgba(255, 205, 226, ' + (fade * 0.24).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(255, 200, 222, 0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sh.x, sh.y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();
    }

    rafId = requestAnimationFrame(frame);
  }

  function start() {
    if (rafId) return;
    rafId = requestAnimationFrame(frame);
  }
  function stop() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  }

  /* ---------- 事件 ---------- */
  window.addEventListener('resize', function () {
    resize();
  }, { passive: true });

  window.addEventListener('orientationchange', function () {
    setTimeout(resize, 260);
  });

  window.addEventListener('pointermove', function (e) {
    pointer.x = e.clientX / Math.max(W, 1);
    pointer.y = e.clientY / Math.max(H, 1);
  }, { passive: true });

  window.addEventListener('touchmove', function (e) {
    if (!e.touches.length) return;
    pointer.x = e.touches[0].clientX / Math.max(W, 1);
    pointer.y = e.touches[0].clientY / Math.max(H, 1);
  }, { passive: true });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop();
    else if (!reduceMotion) start();
  });

  /* ---------- 初始化 ---------- */
  glowSprite = makeGlow();
  resize();

  if (reduceMotion) {
    // 静态一帧
    rafId = requestAnimationFrame(frame);
    setTimeout(function () { stop(); }, 60);
  } else {
    start();
  }
})();
