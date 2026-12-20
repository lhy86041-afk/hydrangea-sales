/* ============================================================
   store.js — 原图小样（IndexedDB）
   localStorage 存不下图片，所以原图另存一份缩过的 JPEG：
   刷新、第二天再打开，明细旁边还能对着原图核数字。
   存取都用账号序号作 key，一个账号只留最新一张。
   ============================================================ */
(function (global) {
  'use strict';

  var DB_NAME = 'hs-shots';
  var STORE = 'shots';
  var dbPromise = null;
  var available = !!global.indexedDB;

  function open() {
    if (!available) return Promise.reject(new Error('这个浏览器不支持本地图片缓存'));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('打不开本地图片缓存')); };
      req.onblocked = function () { reject(new Error('本地图片缓存被其他标签页占用')); };
    }).catch(function (err) { available = false; throw err; });
    return dbPromise;
  }

  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var store = t.objectStore(STORE);
        var out;
        try { out = fn(store); } catch (e) { reject(e); return; }
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { reject(t.error || new Error('本地图片缓存读写失败')); };
        t.onabort = function () { reject(t.error || new Error('本地图片缓存写入被中止')); };
      });
    });
  }

  /* put(0, blob, {name, ts}) */
  function put(key, blob, meta) {
    var rec = { blob: blob, meta: meta || {} };
    return tx('readwrite', function (store) { store.put(rec, key); }).then(function () { return rec.meta; });
  }

  function get(key) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, 'readonly');
        var req = t.objectStore(STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error || new Error('读不到本地图片')); };
      });
    }).catch(function () { return null; });
  }

  function del(key) {
    return tx('readwrite', function (store) { store.delete(key); }).catch(function () { /* 忽略 */ });
  }

  function clear() {
    return tx('readwrite', function (store) { store.clear(); }).catch(function () { /* 忽略 */ });
  }

  global.ShotStore = {
    available: function () { return available; },
    put: put,
    get: get,
    del: del,
    clear: clear
  };
})(window);
