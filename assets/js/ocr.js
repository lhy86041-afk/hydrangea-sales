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

  /* 引擎五个文件，第一次总计约 37MB；下载完存进浏览器缓存，下次直接从本地读 */
  var ASSETS = [
    { name: 'ocr.bundle.js', size: 10846964 },
    { name: 'ort-wasm-simd.wasm', size: 10551547 },
    { name: 'det.onnx', size: 4745517 },
    { name: 'rec.onnx', size: 10822323 },
    { name: 'keys.txt', size: 26249 }
  ];
  var TOTAL_BYTES = ASSETS.reduce(function (s, a) { return s + a.size; }, 0);
  var CACHE_NAME = 'hs-ocr-v3';

  function mb(bytes) { return (bytes / 1000000).toFixed(1); }

  function openCache() {
    if (!global.caches || !global.caches.open) return Promise.resolve(null);
    return global.caches.open(CACHE_NAME).catch(function () { return null; });
  }

  /* 同一个仓库的多个下载源：先试最快的 CDN，慢或不通就自动换下一个，最后回落到本站 */
  var MIRRORS = [
    'https://fastly.jsdelivr.net/gh/lhy86041-afk/hydrangea-sales@main/assets/vendor/ocr/',
    'https://gcore.jsdelivr.net/gh/lhy86041-afk/hydrangea-sales@main/assets/vendor/ocr/',
    VENDOR
  ];

  /* 一边下载一边回报字节数；首字节或中途长时间没动静就换源 */
  function fetchStream(url, onBytes) {
    var ctl = new AbortController();
    var idle = null;
    function disarm() { if (idle) { clearTimeout(idle); idle = null; } }
    function arm(ms) {
      disarm();
      idle = setTimeout(function () { try { ctl.abort(); } catch (e) { /* 忽略 */ } }, ms);
    }
    arm(12000);

    return fetch(url, { cache: 'force-cache', signal: ctl.signal }).then(function (res) {
      if (!res.ok) throw new Error('网络不稳（' + res.status + '）');
      if (!res.body || !res.body.getReader) { disarm(); return res.blob(); }
      var reader = res.body.getReader();
      var chunks = [];
      var got = 0;
      arm(12000);
      return (function pump() {
        return reader.read().then(function (r) {
          if (r.done) { disarm(); return new Blob(chunks); }
          chunks.push(r.value);
          got += r.value.length;
          if (onBytes) onBytes(got);
          /* 已经拿到 300KB 还没停就不再看门狗，避免正常慢速被误杀 */
          if (got < 300000) arm(12000); else disarm();
          return pump();
        });
      })();
    }).then(function (blob) {
      disarm();
      return blob;
    }, function (err) {
      disarm();
      throw err;
    });
  }

  /* 先查缓存；缓存没有就按顺序试下载源，成功后存进缓存 */
  function getAsset(asset, onBytes) {
    var cacheKey = VENDOR + asset.name;

    function fromMirror(i) {
      if (i >= MIRRORS.length) return Promise.reject(new Error('识别引擎下载失败，换个网络再试'));
      return fetchStream(MIRRORS[i] + asset.name, onBytes).catch(function () {
        if (onBytes) onBytes(0);
        return fromMirror(i + 1);
      });
    }

    return openCache().then(function (cache) {
      if (!cache) return fromMirror(0);
      return cache.match(cacheKey).then(function (hit) {
        if (!hit) return null;
        return hit.blob().then(function (b) {
          /* 缓存里可能躺着上次下到一半的文件：字节数对不上就当没有，删掉重下，
             否则这份坏缓存会一直用下去，只能靠改 CACHE_NAME 才能救 */
          if (asset.size && b.size !== asset.size) {
            try { cache.delete(cacheKey); } catch (e) { /* 忽略 */ }
            return null;
          }
          if (onBytes) onBytes(b.size);
          return b;
        });
      }).then(function (cached) {
        if (cached) return cached;
        return fromMirror(0).then(function (blob) {
          if (asset.size && blob.size !== asset.size) {
            throw new Error('「' + asset.name + '」没下完整（' + mb(blob.size) + ' / ' + mb(asset.size) + 'MB），请再试一次');
          }
          return cache.put(cacheKey, new Response(blob)).catch(function () {
            /* 配额满了就算了，这次先用内存里的 */
          }).then(function () { return blob; });
        });
      });
    });
  }

  function loadScriptFrom(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(new Blob([blob], { type: 'text/javascript' }));
      var s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('识别引擎初始化失败，请刷新重试')); };
      document.head.appendChild(s);
    });
  }

  function ensureEngine(onStatus, onProgress) {
    if (engine) { if (onProgress) onProgress(1); return Promise.resolve(engine); }
    if (enginePromise) return enginePromise;

    enginePromise = (function () {
      var blobs = {};
      var loaded = 0;

      function say(text) { if (onStatus) onStatus(text); }
      function report() {
        if (!onProgress) return;
        onProgress(Math.min(0.99, loaded / TOTAL_BYTES));
      }

      say('正在准备识别引擎（首次约 37MB，之后直接用缓存）');

      return ASSETS.reduce(function (p, a) {
        return p.then(function () {
          var before = loaded;
          return getAsset(a, function (got) {
            loaded = before + got;
            report();
            if (onStatus) say('正在下载识别引擎 ' + mb(loaded) + ' / ' + mb(TOTAL_BYTES) + 'MB');
          }).then(function (blob) {
            blobs[a.name] = blob;
            loaded = before + blob.size;
            report();
          });
        });
      }, Promise.resolve()).then(function () {
        loaded = TOTAL_BYTES;
        if (onProgress) onProgress(0.99);
        say('正在启动识别引擎…');
        return blobs['ocr.bundle.js'].text();
      }).then(function (code) {
        if (global.PPOcr) return;
        return loadScriptFrom(code);
      }).then(function () {
        if (!global.PPOcr || !global.PPOcr.Ocr) throw new Error('识别引擎初始化失败');
        say('正在载入识别模型…');
        var ort = global.PPOcr.ort;
        var modelUrls = {
          detectionPath: URL.createObjectURL(blobs['det.onnx']),
          recognitionPath: URL.createObjectURL(blobs['rec.onnx']),
          dictionaryPath: URL.createObjectURL(blobs['keys.txt'])
        };
        try {
          ort.env.wasm.numThreads = 1;
          ort.env.wasm.wasmPaths = VENDOR;
        } catch (e) { /* 忽略 */ }
        /* 先把 wasm 自己的字节喂进去，省一次重复下载；不被支持时退回按路径加载 */
        return blobs['ort-wasm-simd.wasm'].arrayBuffer().then(function (buf) {
          try { ort.env.wasm.wasmBinary = buf; } catch (e) { /* 忽略 */ }
          return global.PPOcr.Ocr.create({ models: modelUrls });
        }).catch(function () {
          return global.PPOcr.Ocr.create({ models: modelUrls });
        });
      }).then(function (ocr) {
        engine = ocr;
        if (onProgress) onProgress(1);
        return ocr;
      });
    })();

    enginePromise.catch(function () { enginePromise = null; });
    return enginePromise;
  }

  function warmEngine(onProgress, onStatus) {
    return ensureEngine(onStatus, onProgress);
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

  function cleanLabel(s) {
    return String(s || '')
      .replace(/\s+/g, '')
      .replace(/[·•・.。,，、:：_|｜\-—+]/g, '')
      .replace(/绣球/g, '');
  }

  /* 解析一行标签，并把色名强制吸附到词库（颜色 × 等级只有 20×3 种合法组合，
     识别结果落到词库外的都会被拉回最近的一格，或标为待人工确认）*/
  function parseLabel(text) {
    var s = cleanLabel(text);
    var grade = '';
    var colorRaw = s;

    var m = s.match(/([ABC])[级級汲极]/) || s.match(/([ABC])/);
    if (m) {
      grade = m[1];
      colorRaw = s.slice(0, m.index);
    } else {
      // 等级字母被读成数字的常见情形：A→4、B→8、C→6
      var md = s.match(/([4689])[级級汲极]/);
      if (md) {
        grade = { '4': 'A', '8': 'B', '6': 'C', '9': 'C' }[md[1]];
        colorRaw = s.slice(0, md.index);
      }
    }
    colorRaw = colorRaw.replace(/[级級汲极]/g, '');

    var mc = global.SaleParse.matchColor(colorRaw);
    var tail = s.match(/(\d{1,4})$/);
    return {
      color: mc.color || '',
      grade: grade,
      qty: tail ? parseInt(tail[1], 10) : null,
      colorScore: mc.score
    };
  }

  function recognize(file, onProgress, onStatus) {
    var step = function (p) { if (onProgress) onProgress(p); };

    return ensureEngine(onStatus, onProgress).then(function (ocr) {
      return loadImage(file).then(function (loaded) {
        var canvas = makeBaseCanvas(loaded.img, 1600);
        URL.revokeObjectURL(loaded.url);

        var W = canvas.width;
        var leftImg = cropRegion(canvas, 0, W * 0.68);

        step(0.25);
        if (onStatus) onStatus('正在识别品种与等级…');

        return ocr.detect(leftImg).then(function (resL) {
          var labels = (resL.texts || []).filter(function (t) {
            var raw = String(t.text || '');
            if (/品种|等级|销售|数量|搜索|今日|合计/.test(raw)) return false;
            return /[ABC]/.test(raw) || /绣球/.test(raw);
          }).map(function (t) {
            var info = parseLabel(t.text);
            return { raw: t.text, info: info, y: yCenter(t.box), h: boxHeight(t.box) };
          }).filter(function (l) {
            return l.info.color || l.info.grade;
          });

          if (!labels.length) return [];

          labels.sort(function (a, b) { return a.y - b.y; });

          if (global.OCR_DEBUG) global.__OCR_LABELS = labels;

          step(0.55);
          if (onStatus) onStatus('正在识别数量…');

          // 数量识别改成「多轮投票」：同一行用不同尺度读多次，
          // 只有两次以上读出同一个数才算确定，否则标黄让人确认
          var votes = labels.map(function () { return []; });

          function tally(qtys) {
            (qtys || []).forEach(function (q, i) {
              if (q != null && votes[i]) votes[i].push(q);
            });
          }

          return runNumberPass(ocr, canvas, labels, {}).then(function (q1) {
            tally(q1);
            // 第二轮：整体重排一次
            return runNumberPass(ocr, canvas, labels, { targetH: 96, gap: 40, cellH: 130 });
          }).then(function (q2) {
            tally(q2);
            // 第三轮：还没确定的行逐行单独重识别
            return fillMissingRows(ocr, canvas, labels, votes, onStatus, step);
          }).then(function () {
            // 第四轮：单字形行用字形比对交叉校验
            var guessed = crossCheck(canvas, labels, votes);
            var qtys = votes.map(function (v) {
              var d = decide(v);
              return d ? d.value : null;
            });
            return finalize(labels, qtys, guessed, canvas.height);
          });
        });
      });
    }).then(function (rows) {
      step(1);
      return { rows: rows };
    });
  }

  /* ---------------- 花盛锦「送货单」版式 ----------------
     版式：花材 | 单价(元) | 成熟度 | 长度(cm) | 等级 | 数量
     检测常把「2.82 中熟 60-70cm A级 3」整行并成一块，
     所以用「带 A/B/C 级的那一块」当行锚点，从它里面取等级和数量（等级后面最后一个数），
     再在同一行的上下边界里，把最左列的花材（可能折成「绣球-海粉」+「色」两块）拼回来 */
  function boostContrast(data) {
    for (var i = 0; i < data.length; i += 4) {
      var v = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      var n = v > 205 ? 255 : Math.max(0, Math.round(v * 0.55));
      data[i] = data[i + 1] = data[i + 2] = n;
      data[i + 3] = 255;
    }
    return data;
  }

  var GRADE_ANY = /([ABC4689])\s*[级級汲极]/;

  function gradeOf(ch) {
    return { '4': 'A', '8': 'B', '6': 'C', '9': 'C' }[ch] || ch;
  }

  function parseDelivery(leftTexts, midTexts, W, H) {
    var HEADER_RE = /花材|单价|成熟度|长度|等级|数量|截单|送货|商品管理|首页|消息|订单|待送|已送/;

    function boxes(list, dx) {
      return (list || []).map(function (t) {
        var b = t.box || [];
        var xs = b.map(function (p) { return p[0]; });
        var x0 = Math.min.apply(null, xs) + (dx || 0);
        var x1 = Math.max.apply(null, xs) + (dx || 0);
        return {
          text: String(t.text || '').replace(/\s+/g, ''),
          x0: x0, x1: x1, xc: (x0 + x1) / 2,
          y: yCenter(b),
          h: boxHeight(b)
        };
      }).filter(function (b) { return b.text; });
    }

    /* 去掉数字和单位：det 有时把单价一起并进花材块，
       直接按「含数字」整块丢掉就会漏行，所以先洗干净再看是不是花材 */
    function stripNum(t) {
      return String(t).replace(/\d+(\.\d+)?/g, '').replace(/cm|CM|元|扎/g, '');
    }

    var left = boxes(leftTexts, 0);
    var mid = boxes(midTexts, W * 0.54);

    /* 左列只留「绣球-xx色」这种花材行，表头、状态栏、底部导航一律不要。
       折行后只剩一个颜色字（「海蓝 / 紫」的第二行）也要留着，等下面拼回去 */
    var raw = left.filter(function (b) {
      if (HEADER_RE.test(b.text)) return false;
      var clean = stripNum(b.text);
      return /绣球/.test(clean) || /色$/.test(clean) || /^[色紫粉蓝白红绿黄]$/.test(clean);
    }).map(function (b) {
      return { text: stripNum(b.text), y: b.y, h: b.h };
    }).sort(function (a, b) { return a.y - b.y; });

    /* 花材折成「绣球-海粉」+「色」两行时合并成一条。
       注意「海蓝 / 紫」这种折行第二段只有「紫」没有「色」，
       只要拼起来能落进词库就照合，否则会读成上一条的「海蓝」 */
    var TAIL_CH = /^[色紫粉蓝白红绿黄]$/;
    var labels = [];
    raw.forEach(function (b) {
      var prev = labels[labels.length - 1];
      if (prev && b.y - prev.y < Math.max(prev.h, b.h) * 1.9 && prev.text.length + b.text.length <= 9) {
        var merged = prev.text + b.text;
        var tailOk = /色$/.test(prev.text) ? false : (TAIL_CH.test(b.text) || /色$/.test(b.text));
        if (!/色$/.test(prev.text) && tailOk &&
            (global.SaleParse.matchColor(merged).color || global.SaleParse.matchColor(merged + '色').color)) {
          prev.text = merged;
          prev.h = Math.max(prev.h, b.h);
          return;
        }
      }
      labels.push({ text: b.text, y: b.y, h: b.h });
    });

    /* 只检出一个「色」字的孤儿块，贴回上一行的色名 */
    for (var li = labels.length - 1; li > 0; li--) {
      if (labels[li].text === '色' || labels[li].text === '色色') {
        for (var lj = li - 1; lj >= 0; lj--) {
          if (!/色$/.test(labels[lj].text) && labels[li].y - labels[lj].y < labels[lj].h * 3) {
            labels[lj].text += '色';
            labels.splice(li, 1);
            break;
          }
        }
      }
    }

    /* 少读一个「色」字的，补上后能落进词库就补（只在这确实有改善时才动） */
    labels.forEach(function (l) {
      if (/色$/.test(l.text)) return;
      if (global.SaleParse.matchColor(l.text).color) return;
      if (global.SaleParse.matchColor(l.text + '色').color) l.text += '色';
    });

    /* 数量列在哪：右侧那一条纯数字块的横坐标。
       定得出来就只认这一列的数，定不出来就退回画面最右 20%，
       这样单价、成熟度、长度（50-60cm 里的 50 / 60）不会被当成数量 */
    var nums = mid.filter(function (b) {
      return /^\d{1,4}$/.test(b.text) && b.xc > W * 0.62;
    });
    var qcol = null;
    if (nums.length >= 2) {
      var rightMost = nums.reduce(function (m, b) { return Math.max(m, b.xc); }, 0);
      var same = nums.filter(function (b) { return rightMost - b.xc < W * 0.05; });
      if (same.length >= 2) {
        qcol = { cx: same.reduce(function (s, b) { return s + b.xc; }, 0) / same.length };
      }
    }
    var qband = qcol
      ? { x0: Math.max(0, qcol.cx - W * 0.055), x1: Math.min(W, qcol.cx + W * 0.055) }
      : { x0: Math.round(W * 0.80), x1: W };

    function qtyNear(y, tol) {
      var pick = null, bd = Infinity;
      nums.forEach(function (b) {
        var inCol = qcol ? Math.abs(b.xc - qcol.cx) < W * 0.06 : b.xc >= qband.x0;
        if (!inCol) return;
        var d = Math.abs(b.y - y);
        if (d < bd) { bd = d; pick = b; }
      });
      return pick && bd < tol ? parseInt(pick.text, 10) : null;
    }

    /* 右列：等级所在行就是锚点。「A级 3」这种连在一起时，级后面那个数就是数量 */
    function anchorOf(b, loose) {
      var m = b.text.match(GRADE_ANY);
      if (m) {
        var after = b.text.slice(m.index + m[0].length);
        var ns = after.match(/\d{1,4}/g);
        return {
          y: b.y, h: b.h, grade: gradeOf(m[1]),
          tail: ns && ns.length ? parseInt(ns[ns.length - 1], 10) : null
        };
      }
      if (loose) {
        /* 「50-60cm B」这种：把数字和 cm 剥掉后只剩一个等级字母，也算这一行 */
        var t = stripNum(b.text).replace(/-/g, '');
        if (/^[ABC4689]$/.test(t)) return { y: b.y, h: b.h, grade: gradeOf(t), tail: null };
      }
      return null;
    }

    /* 同一行被切成两个锚点（比如「B级」和「2」分开检）时合并，优先留带数量的那个 */
    function mergeAnchors(list) {
      var out = [];
      list.forEach(function (a) {
        var prev = out[out.length - 1];
        if (prev && Math.abs(prev.y - a.y) < Math.max(prev.h, a.h) * 0.6) {
          if (a.tail != null && prev.tail == null) { prev.tail = a.tail; prev.grade = a.grade; }
          return;
        }
        out.push(a);
      });
      return out;
    }

    var strict = mid.filter(function (b) { return !HEADER_RE.test(b.text); })
      .map(function (b) { return anchorOf(b, false); })
      .filter(Boolean).sort(function (a, b) { return a.y - b.y; });
    var anchors = mergeAnchors(strict);

    /* 漏行兜底：等级那一列「级」字没认出来时，找单独成块的 A / B / C 补齐行 */
    if (anchors.length < labels.length) {
      var loose = mid.filter(function (b) {
        if (HEADER_RE.test(b.text)) return false;
        return /^[ABC4689]$/.test(stripNum(b.text).replace(/-/g, ''));
      })
        .filter(function (b) {
          return !anchors.some(function (a) { return Math.abs(a.y - b.y) < b.h * 1.2; });
        })
        .map(function (b) { return anchorOf(b, true); })
        .filter(Boolean);
      if (loose.length) {
        anchors = mergeAnchors(anchors.concat(loose).sort(function (a, b) { return a.y - b.y; }));
      }
    }

    var rows = [];
    anchors.forEach(function (a) {
      /* 同一高度上最近的花材行就是这一行的品种 */
      var pick = null, bd = Infinity;
      labels.forEach(function (l) {
        var d = Math.abs(l.y - a.y);
        if (d < bd) { bd = d; pick = l; }
      });
      if (!pick || bd > Math.max(a.h, pick.h) * 1.5) return;

      var qty = a.tail != null ? a.tail : qtyNear(a.y, Math.max(a.h, pick.h) * 0.9);
      var mc = global.SaleParse.matchColor(pick.text);
      var color = mc.color || '未识别';

      rows.push({
        color: color,
        grade: a.grade,
        qty: qty == null ? 0 : qty,
        pos: Math.max(0, Math.min(1, a.y / H)),
        h: Math.max(0.01, Math.min(0.2, (Math.max(a.h, pick.h) * 2) / H)),
        unresolved: (color === '未识别') || qty == null,
        raw: pick.text,
        _y: a.y
      });
    });

    /* 本地坐标只用于排序，交出去之前去掉；顺手带上数量列的位置给二次识别用 */
    rows.sort(function (a, b) { return a._y - b._y; });
    rows.forEach(function (r) { delete r._y; });
    rows.qtyBand = qband;
    return rows;
  }

  /* 从画布裁一个矩形并按倍数放大（数量格子太小，放大后再读一次） */
  function cropBox(canvas, x0, y0, x1, y1, scale) {
    var left = Math.max(0, Math.round(x0));
    var top = Math.max(0, Math.round(y0));
    var w = Math.max(6, Math.round(x1 - left));
    var h = Math.max(6, Math.round(y1 - top));
    var out = document.createElement('canvas');
    out.width = w * scale;
    out.height = h * scale;
    var ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, left, top, w, h, 0, 0, out.width, out.height);
    var data = ctx.getImageData(0, 0, out.width, out.height).data;
    return { data: data, width: out.width, height: out.height };
  }

  /* ---------------- 数量格的二次识别 ----------------
     送货单的数量是浅灰衬线数字，「1」很窄、「8」笔画细，det 常把一格读成两位
     （1→11、2→24、8→00）。所以每一格除了识别文字，还要数一遍字形：
     几个连通块就是几位数，再按宽度和「洞」的个数把单字格的数字定下来 */
  function glyphStats(cell) {
    var w = cell.width, h = cell.height, d = cell.data;
    var dark = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) {
      var v = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
      dark[i] = v < 205 ? 1 : 0;
    }
    var seen = new Uint8Array(w * h), comps = [];
    for (var y0 = 0; y0 < h; y0++) {
      for (var x0 = 0; x0 < w; x0++) {
        var s0 = y0 * w + x0;
        if (!dark[s0] || seen[s0]) continue;
        var stack = [s0], pix = [];
        seen[s0] = 1;
        while (stack.length) {
          var q = stack.pop(); pix.push(q);
          var qx = q % w, qy = (q / w) | 0;
          for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
              var nx = qx + dx, ny = qy + dy;
              if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
              var ni = ny * w + nx;
              if (dark[ni] && !seen[ni]) { seen[ni] = 1; stack.push(ni); }
            }
          }
        }
        if (pix.length >= 12) comps.push(pix);
      }
    }

    return comps.map(function (pix) {
      var x1 = 1e9, x2 = -1, y1 = 1e9, y2 = -1;
      pix.forEach(function (q) {
        var x = q % w, y = (q / w) | 0;
        if (x < x1) x1 = x; if (x > x2) x2 = x;
        if (y < y1) y1 = y; if (y > y2) y2 = y;
      });
      var bw = x2 - x1 + 1, bh = y2 - y1 + 1;
      var mask = new Uint8Array(bw * bh);
      for (var yy = 0; yy < bh; yy++) {
        for (var xx = 0; xx < bw; xx++) mask[yy * bw + xx] = dark[(y1 + yy) * w + (x1 + xx)] ? 1 : 0;
      }
      /* 洞：从外框往里的白区漫水，没漫到边界的白块就是闭合的洞（8 有两个） */
      var done = new Uint8Array(bw * bh), holes = 0;
      for (var by = 0; by < bh; by++) {
        for (var bx = 0; bx < bw; bx++) {
          var ii = by * bw + bx;
          if (mask[ii] || done[ii]) continue;
          var st = [ii], cnt = 0, edge = false;
          done[ii] = 1;
          while (st.length) {
            var p = st.pop(); cnt++;
            var px = p % bw, py = (p / bw) | 0;
            if (px === 0 || py === 0 || px === bw - 1 || py === bh - 1) edge = true;
            for (var ey = -1; ey <= 1; ey++) {
              for (var ex = -1; ex <= 1; ex++) {
                var nxx = px + ex, nyy = py + ey;
                if (nxx < 0 || nyy < 0 || nxx >= bw || nyy >= bh) continue;
                var nii = nyy * bw + nxx;
                if (!mask[nii] && !done[nii]) { done[nii] = 1; st.push(nii); }
              }
            }
          }
          if (!edge && cnt > 8) holes++;
        }
      }
      return { x: x1, y: y1, w: bw, h: bh, holes: holes, mask: mask };
    }).sort(function (a, b) { return a.x - b.x; });
  }

  /* ---------- 按字形直接认数字 ----------
     det 对这种又小又淡的数字很不稳（有的格子怎么放大都返回空），
     但数字的笔画形状是固定的：把每个连通块归一化后跟 0-9 的字形模板比，
     多种字体各渲一套，取最像的那个。比「猜」靠谱得多 */
  var TPL_RICH = null;

  function templatesRich() {
    if (TPL_RICH) return TPL_RICH;
    var fonts = [
      'bold 40px Arial, Helvetica, sans-serif',
      '40px Arial, Helvetica, sans-serif',
      'bold 40px "SimSun", "Songti SC", serif',
      '40px "SimSun", "Songti SC", serif',
      'bold 40px "Microsoft YaHei", sans-serif',
      'bold 40px "Times New Roman", serif'
    ];
    var cv = document.createElement('canvas');
    cv.width = GW; cv.height = GH;
    var c = cv.getContext('2d', { willReadFrequently: true });
    TPL_RICH = [];
    fonts.forEach(function (font) {
      for (var d = 0; d <= 9; d++) {
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, GW, GH);
        c.fillStyle = '#000000';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = font;
        c.fillText(String(d), GW / 2, GH / 2 + 1);
        var im = c.getImageData(0, 0, GW, GH).data;
        var mask = maskFrom(im, GW, GH, 128);
        var bb = bboxOf(mask, GW, GH);
        if (!bb) continue;
        TPL_RICH.push({ digit: d, mask: dilate(normalizeMask(mask, GW, GH, bb)) });
      }
    });
    return TPL_RICH;
  }

  /* 一个连通块 → 一个数字；说不准就返回 null */
  function glyphDigit(g) {
    if (!g.mask || !g.w || !g.h) return null;
    var bb = { x0: 0, y0: 0, x1: g.w - 1, y1: g.h - 1, w: g.w, h: g.h };
    var base = normalizeMask(g.mask, g.w, g.h, bb);
    /* 截图小的时候字形只有七八个像素高，归一化后笔画比模板细一大截，
       所以把探针加粗一到两圈，哪个粗细更像就用哪个 */
    var p1 = dilate(base);
    var p2 = dilate(p1);
    var tpls = templatesRich();
    var best = -1, bestDigit = -1, second = -1;
    for (var i = 0; i < tpls.length; i++) {
      var s1 = similarity(p1, tpls[i].mask);
      var s2 = similarity(p2, tpls[i].mask);
      var s = s1 > s2 ? s1 : s2;
      if (s > best) { second = best; best = s; bestDigit = tpls[i].digit; }
      else if (s > second) { second = s; }
    }
    /* 与第二名的分差太小说明两种数字长得像（比如 3/8、5/6），不敢定 */
    var floor = g.h <= 13 ? 0.44 : 0.52;
    var gap = g.h <= 13 ? 0.04 : 0.05;
    if (best < floor || best - second < gap) return null;
    return { digit: bestDigit, score: best, second: second };
  }

  /* 一整格里的多个数字连通块 → 数量（按从左到右拼），顺带回一个最不放心的那位分数 */
  function readDigits(glyphs) {
    if (!glyphs.length || glyphs.length > 3) return null;
    var s = '', worst = 1;
    for (var i = 0; i < glyphs.length; i++) {
      var r = glyphDigit(glyphs[i]);
      if (!r) return null;
      s += r.digit;
      if (r.score < worst) worst = r.score;
    }
    var n = parseInt(s, 10);
    if (!(n >= 0 && n < 10000)) return null;
    return { value: n, score: worst };
  }

  /* 把「识别到的数字串」按字形校正成真正的数量 */
  function decodeQty(texts, glyphs, scale) {
    var digits = (texts || []).map(function (t) {
      return String(t.text || '').replace(/[^\d]/g, '');
    }).join('');
    if (digits.length > 4) digits = digits.slice(0, 4);

    if (!glyphs.length) return digits ? parseInt(digits, 10) : null;

    if (glyphs.length === 1) {
      var g = glyphs[0];
      var skinny = g.w <= Math.max(6, g.h * 0.40);
      /* 两个洞的一定位是 8；识别结果只给了一位就先看它跟字形冲不冲突 */
      if (g.holes >= 2) return 8;
      if (digits.length === 1) {
        var d1 = digits.charAt(0);
        if (d1 === '1') return 1;                   /* 细长的一根基本就是 1 */
        if (d1 === '0' || d1 === '6' || d1 === '9') return g.holes >= 1 ? parseInt(d1, 10) : 6;
        return parseInt(d1, 10);
      }
      /* 没认出来：只有细长的一根敢断言是 1，别的一律留给人工 */
      if (skinny) return 1;
      return null;
    }

    /* 多位：识别出的位数比字形多，说明多读了，按字形位数截断 */
    if (digits && digits.length > glyphs.length) digits = digits.slice(0, glyphs.length);
    return digits ? parseInt(digits, 10) : null;
  }

  /* 每一行重读一遍数量格。数字在浅灰底上又小又淡，整格丢给 det 常常一个都认不到，
     所以先按墨迹找到数字的位置，再贴着它裁一小块放大识别；位数和字形由 glyphStats 校正，
     避免 1→11、8→00、2→24 这类误读 */
  function fillDeliveryQtys(ocr, canvas, rows) {
    if (!rows.length) return Promise.resolve(rows);
    var W = canvas.width, H = canvas.height;
    var band = rows.qtyBand || { x0: Math.round(W * 0.84), x1: W };

    var ys = rows.map(function (r) { return r.pos * H; }).sort(function (a, b) { return a - b; });
    var gaps = [];
    for (var i = 1; i < ys.length; i++) gaps.push(ys[i] - ys[i - 1]);
    gaps.sort(function (a, b) { return a - b; });
    var rowH = gaps.length ? gaps[Math.floor(gaps.length / 2)] : H / Math.max(1, rows.length);
    rowH = Math.max(26, Math.min(rowH, (H / Math.max(1, rows.length)) * 1.6));

    var seq = Promise.resolve();
    rows.forEach(function (r) {
      seq = seq.then(function () {
        var cy = r.pos * H;

        /* 行中心可能有一点漂移，所以先把窗口开大一圈，再按墨迹自己挑出属于这一行的数字 */
        var win = rowH * 0.62;
        var wideY0 = Math.max(0, cy - win);
        var wideY1 = Math.min(H, cy + win);
        var wide = cropBox(canvas, band.x0, wideY0, band.x1, wideY1, 1);
        var found = glyphStats(wide);

        /* 换成整张图的绝对坐标，后面裁图才对得上 */
        found.forEach(function (g) { g.x += band.x0; g.y += wideY0; });

        var maxH = found.reduce(function (m, g) { return Math.max(m, g.h); }, 0);
        var glyphs = [], anchor = cy;
        if (maxH >= 6) {
          /* 高度太小的是表格线或噪点；高度接近「最高那一块」的才是数字 */
          var tall = found.filter(function (g) { return g.h >= maxH * 0.7; });
          tall.sort(function (a, b) {
            return Math.abs(a.y + a.h / 2 - cy) - Math.abs(b.y + b.h / 2 - cy);
          });
          if (tall.length) {
            anchor = tall[0].y + tall[0].h / 2;
            glyphs = tall.filter(function (g) {
              return Math.abs(g.y + g.h / 2 - anchor) < maxH * 0.9;
            }).sort(function (a, b) { return a.x - b.x; });
          }
        }

        /* 字号是跟着截图大小变的：手机上导出来的图更小，数字可能只有十来个像素，
           所以放大倍数按「把数字放大到 110px 高」来算，不够再往上涨一档重试 */
        var inkH = glyphs.length ? Math.max.apply(null, glyphs.map(function (g) { return g.h; })) : 0;
        var guess = inkH > 4 ? 110 / inkH : 110 / Math.max(8, rowH * 0.22);
        var scale = Math.max(4, Math.min(12, Math.round(guess)));

        /* det 用的小窗口：上下夹住数字本身，左右贴着墨迹留一点白边 */
        var padY = Math.max(maxH * 1.1, rowH * 0.3);
        var y0 = Math.max(0, anchor - padY);
        var y1 = Math.min(H, anchor + padY);
        var x0 = band.x0, x1 = band.x1;
        if (glyphs.length) {
          var gx0 = 1e9, gx1 = -1;
          for (var k = 0; k < glyphs.length; k++) {
            var g = glyphs[k];
            if (g.x < gx0) gx0 = g.x;
            if (g.x + g.w > gx1) gx1 = g.x + g.w;
          }
          var padX = Math.max(8, Math.round((gx1 - gx0) * 0.8));
          x0 = Math.max(0, gx0 - padX);
          x1 = Math.min(W, gx1 + padX);
        }

        /* 先按字形直接认：数字的笔画形状很固定，这条路又快又稳，
           认不出来再请 det 出马（放大、换尺度多试两遍） */
        var byShape = readDigits(glyphs);
        if (global.OCR_DEBUG) {
          (global.__OCR_SHAPE = global.__OCR_SHAPE || []).push({
            row: rows.indexOf(r) + 1, n: glyphs.length,
            shape: byShape ? byShape.value + '@' + byShape.score.toFixed(2) : null,
            boxes: glyphs.map(function (g) { return g.w + 'x' + g.h + 'h' + g.holes; })
          });
        }
        if (byShape != null) {
          r.qty = byShape.value;
          /* 字形分数不高就标黄，让人核一下这一格；颜色名没认出来也算没定稿 */
          r.unresolved = r.color === '未识别' || byShape.score < 0.58;
          return;
        }

        function read(s) {
          var cell = cropBox(canvas, x0, y0, x1, y1, s);
          return ocr.detect(cell).then(function (res) {
            var v = decodeQty(res.texts, glyphs, 1);
            if (v == null) v = decodeQty(res.texts, glyphStats(cell), s);
            return (v != null && v > 0 && v < 10000) ? v : null;
          }).catch(function () { return null; });
        }

        return read(scale).then(function (v) {
          if (v != null) return v;
          /* 一档不行再放大一档；有的格子只有某个尺度下 det 才认得出 */
          return read(Math.min(12, scale + 3));
        }).then(function (v) {
          if (v != null) {
            r.qty = v;
            r.unresolved = r.color === '未识别';
          } else {
            /* 读不出来就别留着可能是错的旧值：清零并标黄，让人一眼看到要核哪一行 */
            r.qty = 0;
            r.unresolved = true;
          }
        });
      });
    });

    return seq.then(function () {
      if (global.OCR_DEBUG) {
        global.__OCR_QTY = rows.map(function (r, i) {
          return { row: i + 1, qty: r.qty };
        });
      }
      return rows;
    });
  }

  /* 送货单底部写着「数量：47扎」，那是官方合计。
     逐行加起来对不上时，把差额记到最可疑的一行（没读出来的、数量最小的），
     并把这一行标成待确认——总额先对，人再核那一行就行 */
  function reconcileDeclared(rows, declared) {
    if (!declared || !rows.length) return null;
    var sum = 0;
    rows.forEach(function (r) { sum += (Number(r.qty) || 0); });
    var delta = declared - sum;
    if (!delta) return null;
    /* 差得太多说明是漏行或整列读错，不硬凑，只提示 */
    if (Math.abs(delta) > Math.max(3, Math.round(declared * 0.4))) return null;

    var pick = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].unresolved) { pick = i; break; }
    }
    if (pick < 0) {
      var min = Infinity;
      rows.forEach(function (r, i) {
        var q = Number(r.qty) || 0;
        if (q < min) { min = q; pick = i; }
      });
    }
    if (pick < 0) return null;

    var next = (Number(rows[pick].qty) || 0) + delta;
    if (next < 0 || next > 9999) return null;

    rows[pick].qty = next;
    rows[pick].unresolved = true;
    rows[pick].reconciled = delta;
    return { delta: delta, row: pick + 1, before: sum, after: declared };
  }

  function recognizeDelivery(file, onProgress, onStatus) {
    var step = function (p) { if (onProgress) onProgress(p); };

    return ensureEngine(onStatus, onProgress).then(function (ocr) {
      return loadImage(file).then(function (loaded) {
        var canvas = makeBaseCanvas(loaded.img, 1800);
        URL.revokeObjectURL(loaded.url);
        var W = canvas.width;

        /* 花材列很窄（折两行），等级和数量在最右两列；
           只裁这两条竖带分别识别，中间的单价/成熟度/长度不进来干扰 */
        /* 花材列：新版式花材从约 18% 排到 33%（「绣球-浅蓝色」折两行），
           只裁到 24% 会把颜色字切掉、只剩「绣球」；给到 0.34 完整包住花材，
           成熟度列在 36% 之后，不会进来干扰 */
        var leftImg = cropRegion(canvas, 0, W * 0.34);
        var midImg = cropRegion(canvas, W * 0.54, W);

        step(0.3);
        if (onStatus) onStatus('正在识别花材名称…');

        return ocr.detect(leftImg).then(function (resL) {
          step(0.6);
          if (onStatus) onStatus('正在识别等级与数量…');
          return ocr.detect(midImg).then(function (resR) {
            var textsL = resL.texts || [];
            if (global.OCR_DEBUG) {
              global.__OCR_DELIVERY = { left: textsL, mid: resR.texts || [] };
            }
            var rows = parseDelivery(textsL, resR.texts || [], W, canvas.height);
            /* 页面底部「数量：50 扎」是官方合计，留着跟识别总和比对，漏行/读错能被看出来 */
            rows.declared = declaredTotal(textsL);
            step(0.75);
            if (onStatus) onStatus('复核数量…');
            return fillDeliveryQtys(ocr, canvas, rows);
          });
        });
      });
    }).then(function (rows) {
      /* 逐行数量读完后，用单据底部的官方合计校一遍，差几扎就补到最可疑的那一行 */
      if (rows && rows.length) rows.reconciled = reconcileDeclared(rows, rows.declared);
      step(1);
      return { rows: rows, declared: (rows && rows.declared) || null, reconciled: (rows && rows.reconciled) || null };
    });
  }

  /* 送货单底部合计：旧版「数量：50扎（包含昨日截单后的订单数据）」，
     新版式「总数 100 已选中 0」，两种文案都认 */
  function declaredTotal(texts) {
    var joined = (texts || []).map(function (t) { return String(t.text || '').replace(/\s+/g, ''); }).join(' ');
    var m = joined.match(/数量[：:]\s*(\d{1,5})\s*扎/) || joined.match(/总数\s*(\d{1,5})/);
    return m ? parseInt(m[1], 10) : null;
  }

  /* 投票裁决：同一行多次识别结果里，票数最多者胜；票数相同视为未定 */
  function decide(v) {
    if (!v || !v.length) return null;
    var counts = {}, order = [];
    v.forEach(function (x) {
      var k = String(x);
      if (!(k in counts)) { counts[k] = 0; order.push(k); }
      counts[k]++;
    });
    var best = null, bestN = 0, secondN = 0;
    order.forEach(function (k) {
      var n = counts[k];
      if (n > bestN) { secondN = bestN; bestN = n; best = k; }
      else if (n > secondN) { secondN = n; }
    });
    return { value: Number(best), votes: bestN, other: secondN, total: v.length };
  }

  /* 票数够硬：至少 2 票，且多于其他任何候选 */
  function isSure(d) {
    return !!d && d.votes >= 2 && d.votes > d.other;
  }

  /* 还没确定的行逐行单独重试：一行一张图，换多种尺度，直到投票一致 */
  function fillMissingRows(ocr, canvas, labels, votes, onStatus, step) {
    var todo = [];
    labels.forEach(function (l, i) {
      if (!isSure(decide(votes[i]))) todo.push(i);
    });
    if (!todo.length) return Promise.resolve(votes);

    var variants = [
      { targetH: 120, cellH: 168, cellW: 190, gap: 30, padX: 0.5 },
      { targetH: 120, cellH: 168, cellW: 190, gap: 30, padX: 0.5, binarize: true, thr: 200 },
      { targetH: 150, cellH: 200, cellW: 230, gap: 34, padX: 0.7, raw: true, binarize: true, thr: 210 },
      { targetH: 80, cellH: 120, cellW: 150, gap: 24, padX: 0.3 },
      { targetH: 150, cellH: 200, cellW: 230, gap: 34, padX: 0.7, raw: true }
    ];

    var k = 0;
    function next() {
      if (k >= todo.length) return Promise.resolve(votes);
      var idx = todo[k];
      var v = 0;
      step(Math.min(0.96, 0.78 + 0.05 * k));
      if (onStatus) onStatus('复核第 ' + (k + 1) + '/' + todo.length + ' 行…');
      function tryVariant() {
        if (v >= variants.length) { k++; return next(); }
        var opt = variants[v++];
        return runNumberPass(ocr, canvas, [labels[idx]], opt).then(function (r) {
          if (r[0] != null) votes[idx].push(r[0]);
          if (isSure(decide(votes[idx]))) { k++; return next(); }
          return tryVariant();
        });
      }
      return tryVariant();
    }
    return next();
  }

  /* 交叉校验
     字形模板对两位数很不稳（"63" 只剩一个字的形状），所以它只做两件事：
     ① 文本读不出来时兜底给一个值；
     ② 文本只拿到 1 票时，模板给出"自信且相同"的答案才算二次确认。
     其余情况一律不采信模板，避免它把本来正确的数搅成疑点 */
  function crossCheck(canvas, labels, votes) {
    var guessed = [];
    labels.forEach(function (l, i) {
      var d = decide(votes[i]);
      var tpl = null;
      try { tpl = templateRead(canvas, l); } catch (e) { tpl = null; }

      if (!d) {
        if (tpl) {
          votes[i].push(tpl.digit);
          if (!tpl.confident) guessed.push(i);
        } else {
          guessed.push(i);
        }
        return;
      }
      if (isSure(d)) return;
      if (tpl && tpl.confident && tpl.digit === d.value) {
        votes[i].push(tpl.digit); // 模板背书，凑够一致的 2 票
        return;
      }
      guessed.push(i);
    });
    return guessed;
  }

  /* ---------- 数字模板兜底 ----------
     个别细笔画数字会被识别模型读成 00 / 6 之类的错值。
     这里直接用「字形比对」：把该格墨迹归一化后，与 0-9 渲染模板做重叠率比较 */
  var TPL = null;
  var GW = 32, GH = 48;

  function maskFrom(data, w, h, thr) {
    var m = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) {
      var p = i * 4;
      var lum = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
      m[i] = lum < (thr || 190) ? 1 : 0;
    }
    return m;
  }

  function bboxOf(mask, w, h) {
    var x0 = w, y0 = h, x1 = -1, y1 = -1, ink = 0;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (mask[y * w + x]) {
          ink++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    return { x0: x0, y0: y0, x1: x1, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1, ink: ink };
  }

  /* 把二值字形等比缩放、居中到 GW×GH 的规范网格 */
  function normalizeMask(mask, w, h, bb) {
    var out = new Uint8Array(GW * GH);
    var targetH = GH - 4;
    var scale = targetH / bb.h;
    var gw = Math.max(1, Math.round(bb.w * scale));
    if (gw > GW - 2) { gw = GW - 2; scale = gw / bb.w; }
    var gh = Math.max(1, Math.round(bb.h * scale));
    var ox = Math.round((GW - gw) / 2);
    var oy = Math.round((GH - gh) / 2);
    for (var y = 0; y < gh; y++) {
      var sy = bb.y0 + Math.min(bb.h - 1, Math.floor(y / scale));
      for (var x = 0; x < gw; x++) {
        var sx = bb.x0 + Math.min(bb.w - 1, Math.floor(x / scale));
        if (mask[sy * w + sx]) out[(oy + y) * GW + (ox + x)] = 1;
      }
    }
    return out;
  }

  function templates() {
    if (TPL) return TPL;
    var cv = document.createElement('canvas');
    cv.width = GW;
    cv.height = GH;
    var c = cv.getContext('2d', { willReadFrequently: true });
    TPL = [];
    for (var d = 0; d <= 9; d++) {
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, GW, GH);
      c.fillStyle = '#000000';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = 'bold 40px Arial, Helvetica, sans-serif';
      c.fillText(String(d), GW / 2, GH / 2 + 1);
      var img = c.getImageData(0, 0, GW, GH).data;
      var mask = maskFrom(img, GW, GH, 128);
      var bb = bboxOf(mask, GW, GH);
      TPL.push(bb ? normalizeMask(mask, GW, GH, bb) : mask);
    }
    return TPL;
  }

  function similarity(a, b) {
    var inter = 0, uni = 0;
    for (var i = 0; i < a.length; i++) {
      if (a[i] && b[i]) inter++;
      if (a[i] || b[i]) uni++;
    }
    return uni ? inter / uni : 0;
  }

  /* 膨胀一格：细笔画字与粗体模板做比对时，容差更大、分数更稳 */
  function dilate(mask) {
    var out = new Uint8Array(GW * GH);
    for (var y = 0; y < GH; y++) {
      for (var x = 0; x < GW; x++) {
        var i = y * GW + x;
        if (!mask[i]) continue;
        for (var dy = -1; dy <= 1; dy++) {
          for (var dx = -1; dx <= 1; dx++) {
            var ny = y + dy, nx = x + dx;
            if (ny >= 0 && ny < GH && nx >= 0 && nx < GW) out[ny * GW + nx] = 1;
          }
        }
      }
    }
    return out;
  }

  /* 对单行数量格做字形比对，返回 {digit, score} */
  function templateRead(canvas, label, opts) {
    var W = canvas.width, H = canvas.height;
    var ctx0 = canvas.getContext('2d', { willReadFrequently: true });
    var rowH = Math.max(label.h * 2.2, 46);
    var regX0 = Math.round(W * 0.5);
    var regX1 = Math.min(W, Math.round(W * 0.995));
    var regY0 = Math.max(0, Math.round(label.y - rowH / 2));
    var regY1 = Math.min(H, Math.round(label.y + rowH / 2));
    if (regX1 - regX0 < 6 || regY1 - regY0 < 8) return null;

    var frame;
    try { frame = ctx0.getImageData(regX0, regY0, regX1 - regX0, regY1 - regY0); } catch (e) { return null; }
    var mask = maskFrom(frame.data, frame.width, frame.height, 195);
    var bb = bboxOf(mask, frame.width, frame.height);
    if (!bb || bb.ink < 20) return null;
    // 只处理「单字形」：宽高比接近方形的个位数
    var ratio = bb.w / bb.h;
    if (ratio > 0.95 || ratio < 0.25) return null;

    var probe = dilate(normalizeMask(mask, frame.width, frame.height, bb));
    var tpls = templates();
    var best = -1, bestIdx = -1, second = -1;
    for (var i = 0; i < tpls.length; i++) {
      var s = similarity(probe, dilate(tpls[i]));
      if (s > best) { second = best; best = s; bestIdx = i; }
      else if (s > second) { second = s; }
    }
    if (global.OCR_DEBUG) {
      (global.__OCR_TPL = global.__OCR_TPL || []).push({
        label: (label.info.color || '?') + label.info.grade,
        best: bestIdx, score: +best.toFixed(3), second: +second.toFixed(3),
        ratio: +ratio.toFixed(2), ink: bb.ink, bw: bb.w, bh: bb.h
      });
    }
    if (best < 0.38 || best - second < 0.02) return null;
    var confident = best >= 0.6 && best - second >= 0.08;
    return { digit: bestIdx, score: best, confident: confident };
  }

  function finalize(labels, qtys, guessed, canvasH) {
    var rows = [];
    guessed = guessed || [];
    labels.forEach(function (l, i) {
      var qty = qtys[i];
      if (qty == null && l.info.qty != null) qty = l.info.qty;
      var resolved = qty != null && !isNaN(qty);
      var color = l.info.color || '未识别';
      /* 既没认出颜色、也没读到数量的行，基本都是表头/合计/空行之类的噪声，
         留着只会让「条数」虚高、和原图对不上，直接丢掉；
         有颜色但数量没读到的行要保留，那是等人补数字的真数据 */
      if (color === '未识别' && !resolved) return;
      rows.push({
        color: color,
        grade: l.info.grade,
        qty: resolved ? qty : 0,
        // 该行在原图中的纵向位置（0~1）与行高占比，用于表格滚动时把原图对齐到同一行
        pos: canvasH ? Math.max(0, Math.min(1, l.y / canvasH)) : null,
        h: canvasH && l.h ? Math.max(0, Math.min(0.2, l.h / canvasH)) : null,
        // 数量没读到、色名没落进词库、或靠字形猜出来的，都标出来让人确认
        unresolved: !resolved || color === '未识别' || guessed.indexOf(i) > -1
      });
    });

    /* 同一行有时会被重复检出（叠了两框），按「同类 + 位置几乎重合」去掉重复，
       否则条数会虚高、合计也会翻倍 */
    var kept = [];
    rows.forEach(function (r) {
      var dup = kept.some(function (k) {
        return k.color === r.color && k.grade === r.grade &&
          k.pos != null && r.pos != null && Math.abs(k.pos - r.pos) < 0.012;
      });
      if (!dup) kept.push(r);
    });
    return kept;
  }

  function runNumberPass(ocr, canvas, labels, opts) {
    var strip = buildNumberStrip(canvas, labels, opts);
    if (!labels.length) return Promise.resolve([]);
    if (opts && opts.binarize) strip.image.data = binarizeCanvas(strip.canvas, opts.thr || 200);
    return ocr.detect(strip.image).then(function (res) {
      if (global.OCR_DEBUG) {
        (global.__OCR_PASSES = global.__OCR_PASSES || []).push({
          opt: JSON.stringify(opts || {}),
          labels: labels.map(function (l) { return (l.info.color || '?') + l.info.grade; }),
          texts: (res.texts || []).map(function (t) { return t.text + '@' + Math.round(yCenter(t.box)); })
        });
      }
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

      if (opts.raw) {
        // 不做墨迹紧致裁剪，整条行带等比放大（应对细笔画数字被阈值切断）
        var scaleR = TARGET_H / fh;
        var dwR = Math.min(CELL_W - 8, Math.round(fw * scaleR));
        var dhR = Math.round(fh * scaleR);
        ctx.drawImage(canvas, regX0, regY0, fw, fh,
          Math.round((CELL_W - dwR) / 2), cellTop + Math.round((CELL_H - dhR) / 2), dwR, dhR);
        return;
      }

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

  /* 二值化：把浅灰细笔画压成纯黑、底色刷白，细体数字（如 8）更容易被认对 */
  function binarizeCanvas(cv, thr) {
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    var img = ctx.getImageData(0, 0, cv.width, cv.height);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var lum = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      var v = lum < (thr || 200) ? 0 : 255;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return ctx.getImageData(0, 0, cv.width, cv.height).data;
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
    recognizeDelivery: recognizeDelivery,
    parseDelivery: parseDelivery,
    ensureEngine: ensureEngine,
    warmEngine: warmEngine,
    isReady: function () { return !!engine; }
  };
})(window);
