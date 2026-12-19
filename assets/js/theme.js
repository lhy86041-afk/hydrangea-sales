/* ============================================================
   theme.js — 主题切换按钮
   点一下：日间 ↔ 夜间（并记住）
   长按 0.7 秒：恢复“按时间自动”（9:00–18:00 浅色，其余深色）
   ============================================================ */
(function () {
  'use strict';

  var root = document.documentElement;
  var KEY = (window.__hsTheme && window.__hsTheme.KEY) || 'hs-theme';

  function current() { return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; }

  function apply(next) {
    root.setAttribute('data-theme', next);
    if (window.__hsTheme) window.__hsTheme.theme = next;

    var meta = document.getElementById('metaTheme');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f7f3ef' : '#08060c');

    /* 封面图按主题换一张（只加载当前这张） */
    var bloom = document.getElementById('bloomImg');
    if (bloom) bloom.src = next === 'light' ? bloom.dataset.light : bloom.dataset.dark;

    document.dispatchEvent(new CustomEvent('hs-theme', { detail: next }));
  }

  function bind(id) {
    var btn = document.getElementById(id);
    if (!btn) return;

    var downAt = 0, longTimer = null, longFired = false;

    btn.addEventListener('pointerdown', function () {
      downAt = Date.now();
      longFired = false;
      longTimer = setTimeout(function () {
        longFired = true;
        var auto = (window.__hsTheme && window.__hsTheme.auto) || (function () {
          var h = new Date().getHours();
          return (h >= 9 && h < 18) ? 'light' : 'dark';
        })();
        try { localStorage.removeItem(KEY); } catch (e) {}
        apply(auto);
        btn.classList.add('is-auto');
        setTimeout(function () { btn.classList.remove('is-auto'); }, 900);
      }, 700);
    });

    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
      btn.addEventListener(ev, function () { clearTimeout(longTimer); });
    });

    btn.addEventListener('click', function () {
      if (longFired || Date.now() - downAt > 700) return;
      var next = current() === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      apply(next);
    });

    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }

  bind('themeBtn');
})();
