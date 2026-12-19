/* ============================================================
   ocr.js — 本地 OCR（PP-OCRv4 / ONNX Runtime Web）
   引擎、模型、字库都在本仓库内，不上传任何图片
   策略：同一张截图裁成「左列标签」和「右列数量」两张图分别识别，
         再按垂直位置配对，避免超宽行把一位数挤丢
   ============================================================ */
(function (global) {
  'use strict';

  var VENDOR = 'assets/vendor/ocr/';
  var enginePromise = null;
  var engine = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('识别引擎加载失败，请检查网络后刷新')); };
      document.head.appendChild(s);
    });
  }

  function ensureEngine(onStatus) {
    if (engine) return Promise.resolve(engine);
    if (enginePromise) return enginePromise;

    enginePromise = (function () {
      return Promise.resolve().then(function () {
        if (onStatus) onStatus('正在加载识别引擎（首次约 20MB，之后会缓存）');
        if (global.PPOcr) return;
        return loadScript(VENDOR + 'ocr.bundle.js');
      }).then(function () {
        if (!global.PPOcr || !global.PPOcr.Ocr) throw new Error('识别引擎初始化失败');
        if (onStatus) onStatus('正在载入识别模型…');
        try {
          global.PPOcr.ort.env.wasm.wasmPaths = VENDOR;
          global.PPOcr.ort.env.wasm.numThreads = 1;
        } catch (e) { /* 忽略 */ }
        return global.PPOcr.Ocr.create({
          models: {
            detectionPath: VENDOR + 'det.onnx',
            recognitionPath: VENDOR + 'rec.onnx',
            dictionaryPath: VENDOR + 'keys.txt'
          }
        });
      }).then(function (ocr) {
        engine = ocr;
        return ocr;
      });
    })();

    enginePromise.catch(function () { enginePromise = null; });
    return enginePromise;
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片无法读取')); };
      img.src = url;
    });
  }

  function makeBaseCanvas(img, maxWidth) {
    var scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
    var w = Math.round(img.naturalWidth * scale);
    var h = Math.round(img.naturalHeight * scale);
    var cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return cv;
  }

  /* 从画布裁出一段，返回 {data,width,height} 供识别 */
  function cropRegion(canvas, x0, x1) {
    var left = Math.max(0, Math.min(canvas.width, Math.round(x0)));
    var right = Math.max(left + 8, Math.min(canvas.width, Math.round(x1)));
    var w = right - left;
    var h = canvas.height;
    var out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    var ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, left, 0, w, h, 0, 0, w, h);
    var data = ctx.getImageData(0, 0, w, h).data;
    return { data: data, width: w, height: h };
  }

  function yCenter(box) {
    if (!box || !box.length) return 0;
    return (box[0][1] + box[2][1]) / 2;
  }
  function boxHeight(box) {
    if (!box || !box.length) return 20;
    return Math.abs(box[2][1] - box[0][1]) || 20;
  }

  function parseLabel(text) {
    var s = String(text || '').replace(/\s+/g, '');
    var m = s.match(/([\u4e00-\u9fa5·•・.]{1,6}?)([ABC])\s*[级級汲极]/);
    var color = '';
    var grade = '';
    if (m) {
      color = global.SaleParse.resolveColor(m[1]);
      grade = m[2];
    } else {
      var g = s.match(/([ABC])\s*[级級汲极]/);
      if (g) grade = g[1];
    }
    var tail = s.match(/(\d{1,4})\s*$/);
    return { color: color, grade: grade, qty: tail ? parseInt(tail[1], 10) : null };
  }

  function recognize(file, onProgress, onStatus) {
    var step = function (p) { if (onProgress) onProgress(p); };

    return ensureEngine(onStatus).then(function (ocr) {
      return loadImage(file).then(function (loaded) {
        var canvas = makeBaseCanvas(loaded.img, 1600);
        URL.revokeObjectURL(loaded.url);

        var W = canvas.width;
        var leftImg = cropRegion(canvas, 0, W * 0.68);

        step(0.25);
        if (onStatus) onStatus('正在识别品种与等级…');

        return ocr.detect(leftImg).then(function (resL) {
          var labels = (resL.texts || []).filter(function (t) {
            return /[ABC]\s*[级級汲极]/.test(String(t.text || ''));
          }).map(function (t) {
            return { raw: t.text, info: parseLabel(t.text), y: yCenter(t.box), h: boxHeight(t.box) };
          });

          if (!labels.length) return [];

          if (global.OCR_DEBUG) global.__OCR_LABELS = labels;

          step(0.55);
          if (onStatus) onStatus('正在识别数量…');

          // 第一轮：全部行紧凑拼接
          return runNumberPass(ocr, canvas, labels, {}).then(function (qtys) {
            var variants = [
              { targetH: 96, gap: 40, cellH: 130 },
              { targetH: 68, gap: 34, cellH: 108, padX: 0.62 }
            ];

            function attempt(k) {
              var missing = [];
              labels.forEach(function (l, i) { if (qtys[i] == null) missing.push(i); });
              if (!missing.length || k >= variants.length) return finalize(labels, qtys);

              step(0.75 + 0.08 * k);
              if (onStatus) onStatus('补识别 ' + missing.length + ' 行…');

              var subLabels = missing.map(function (i) { return labels[i]; });
              return runNumberPass(ocr, canvas, subLabels, variants[k]).then(function (qtys2) {
                missing.forEach(function (idx, j) {
                  if (qtys2[j] != null) qtys[idx] = qtys2[j];
                });
                return attempt(k + 1);
              });
            }

            return attempt(0);
          });
        });
      });
    }).then(function (rows) {
      step(1);
      return { rows: rows };
    });
  }

  function finalize(labels, qtys) {
    var rows = [];
    labels.forEach(function (l, i) {
      var qty = qtys[i];
      if (qty == null && l.info.qty != null) qty = l.info.qty;
      var resolved = qty != null && !isNaN(qty);
      rows.push({
        color: l.info.color || '未识别',
        grade: l.info.grade,
        qty: resolved ? qty : 0,
        unresolved: !resolved
      });
    });
    return rows;
  }

  function runNumberPass(ocr, canvas, labels, opts) {
    var strip = buildNumberStrip(canvas, labels, opts);
    if (!labels.length) return Promise.resolve([]);
    return ocr.detect(strip.image).then(function (res) {
      if (global.OCR_DEBUG) {
        global.__OCR_LAST = {
          texts: (res.texts || []).map(function (t) {
            return { text: t.text, y: yCenter(t.box) };
          }),
          slots: strip.slots,
          dataUrl: strip.canvas.toDataURL('image/png')
        };
      }
      return readSlots(res.texts || [], strip.slots);
    });
  }

  /* 把每一行的「数量」裁出来：先按墨迹求紧致包围盒，再统一缩放到固定高度，
     竖向拼成一条一次识别。紧致裁剪能避免个位数被误读成两位、或被整行丢检 */
  function buildNumberStrip(canvas, labels, opts) {
    opts = opts || {};
    var W = canvas.width;
    var H = canvas.height;
    var ctx0 = canvas.getContext('2d', { willReadFrequently: true });

    var INK = 170;
    var TARGET_H = opts.targetH || 52;
    var CELL_W = opts.cellW || 130;
    var CELL_H = opts.cellH || 76;
    var GAP = opts.gap || 18;

    var cv = document.createElement('canvas');
    cv.width = CELL_W;
    cv.height = labels.length * (CELL_H + GAP) + GAP;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingQuality = 'high';

    var slots = [];

    labels.forEach(function (l, i) {
      var rowH = Math.max(l.h * 2.2, 46);
      var regX0 = Math.round(W * 0.5);
      var regX1 = Math.min(W, Math.round(W * 0.995));
      var regY0 = Math.max(0, Math.round(l.y - rowH / 2));
      var regY1 = Math.min(H, Math.round(l.y + rowH / 2));

      var cellTop = GAP + i * (CELL_H + GAP);
      slots.push({ index: i, y0: cellTop, y1: cellTop + CELL_H });

      if (regX1 - regX0 < 6 || regY1 - regY0 < 8) return;

      var frame;
      try {
        frame = ctx0.getImageData(regX0, regY0, regX1 - regX0, regY1 - regY0);
      } catch (e) {
        return;
      }
      var d = frame.data;
      var fw = frame.width;
      var fh = frame.height;

      var minX = fw, maxX = -1, minY = fh, maxY = -1, ink = 0;
      var hist = new Array(16).fill(0);
      for (var y = 0; y < fh; y++) {
        for (var x = 0; x < fw; x++) {
          var p = (y * fw + x) * 4;
          var lum = (d[p] * 299 + d[p + 1] * 587 + d[p + 2] * 114) / 1000;
          if (lum < INK) {
            ink++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0 || ink < 12) return;

      var bw = maxX - minX + 1;
      var bh = maxY - minY + 1;
      if (bh < 6) return;

      var padX = Math.round(bh * (opts.padX || 0.28));
      var padY = Math.round(bh * 0.12);
      var sx = Math.max(0, minX - padX);
      var sy = Math.max(0, minY - padY);
      var sw = Math.min(fw - sx, bw + padX * 2);
      var sh = Math.min(fh - sy, bh + padY * 2);

      var scale = TARGET_H / sh;
      var dw = Math.min(CELL_W - 8, Math.round(sw * scale));
      var dh = Math.round(sh * scale);

      ctx.drawImage(canvas, regX0 + sx, regY0 + sy, sw, sh,
        Math.round((CELL_W - dw) / 2), cellTop + Math.round((CELL_H - dh) / 2), dw, dh);
    });

    return {
      image: { data: ctx.getImageData(0, 0, cv.width, cv.height).data, width: cv.width, height: cv.height },
      slots: slots,
      canvas: cv
    };
  }

  function readSlots(texts, slots) {
    var nums = texts.filter(function (t) {
      var s = String(t.text || '').replace(/\s+/g, '');
      if (!/^\d{1,4}$/.test(s)) return false;
      if (/^0/.test(s)) return false;   // 销售数量不会是 0 开头，视为误读
      return true;
    }).map(function (t) {
      return { qty: parseInt(String(t.text).replace(/\s+/g, ''), 10), y: yCenter(t.box) };
    });

    return slots.map(function (slot) {
      var best = null;
      var bd = Infinity;
      nums.forEach(function (n) {
        if (n.y >= slot.y0 - 8 && n.y <= slot.y1 + 8) {
          var d = Math.abs(n.y - (slot.y0 + slot.y1) / 2);
          if (d < bd) { bd = d; best = n; }
        }
      });
      return best ? best.qty : null;
    });
  }

  global.OCR = {
    recognize: recognize,
    ensureEngine: ensureEngine,
    isReady: function () { return !!engine; }
  };
})(window);
