/* ============================================================
   sw.js — 页面外壳离线缓存
   目的：添加到主屏幕后打开不用等网络；断网也能看昨天存下的账。
   - 页面（导航请求）：先网后缓存，保证改版能及时生效
   - 静态资源：先用缓存同时悄悄更新（stale-while-revalidate）
   - 识别引擎（assets/vendor/）不拦，OCR 自己用 Cache Storage 管
   ============================================================ */
var VERSION = 'hs-shell-v7';

var PRECACHE = [
  './',
  './index.html',
  './board.html',
  './manifest.json',
  './assets/css/base.css',
  './assets/css/landing.css',
  './assets/css/board.css',
  './assets/css/polish.css',
  './assets/js/theme.js',
  './assets/js/cosmos.js',
  './assets/js/parse.js',
  './assets/js/demo-data.js',
  './assets/js/store.js',
  './assets/js/ocr.js',
  './assets/js/board.js',
  './assets/js/pwa.js',
  './assets/img/cover-a-m.jpg',
  './assets/img/cover-light-m.jpg',
  './assets/img/icon-192.png',
  './assets/img/icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return Promise.all(PRECACHE.map(function (url) {
        /* 单个文件失败（比如某张封面暂时没了）不能拖垮整次安装 */
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* 忽略 */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== VERSION && k.indexOf('hs-shell-') === 0) return caches.delete(k);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;          /* jsDelivr 镜像不碰 */
  if (url.pathname.indexOf('/assets/vendor/') > -1) return;  /* 识别引擎自己管 */

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy); }).catch(function () { /* 忽略 */ });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('./index.html');
        });
      })
    );
    return;
  }

  /* JS / CSS / manifest 是关键代码：在线时先拉网络最新，避免改版后还在用旧缓存；
     断网才回退缓存。图片、封面等大文件保持「先用缓存、后台悄悄更新」，省流量 */
  var isCode = /\.(js|css|json)$/.test(url.pathname);

  if (isCode) {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(req, copy); }).catch(function () { /* 忽略 */ });
        }
        return res;
      }).catch(function () {
        return caches.match(req);
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(req, copy); }).catch(function () { /* 忽略 */ });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    })
  );
});
