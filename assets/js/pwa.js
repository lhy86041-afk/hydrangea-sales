/* ============================================================
   pwa.js — 注册 Service Worker
   只在 https（或本机预览）下注册；用 file:// 直接打开时静默跳过。
   ============================================================ */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  var proto = location.protocol;
  var host = location.hostname;
  var ok = proto === 'https:' || host === 'localhost' || host === '127.0.0.1';
  if (!ok) return;

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () {
      /* 注册失败不影响正常使用，只是没有离线能力 */
    });
  });
})();
