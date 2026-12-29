/* ============================================================
   parse.js — 销售统计截图文本解析 & 汇总
   暴露 window.SaleParse
   ============================================================ */
(function (global) {
  'use strict';

  /* 官方词库：14 种颜色 × 3 个等级。识别结果只允许落在这 42 种组合里，
     落不进来的一律标「未识别」交给人工确认，绝不猜 */
  var COLORS = [
    '浅粉色', '深粉色', '海粉色', '天粉色', '海粉紫',
    '浅蓝色', '深蓝色', '海蓝色', '天蓝色', '海蓝紫',
    '浅紫色', '紫色', '白色', '随机色'
  ];

  var GRADES = ['A', 'B', 'C'];

  /* 色系归类：14 种颜色归入 4 个色系，用于 KPI 总览 */
  var FAMILIES = [
    { key: 'blue', label: '蓝色总销量', colors: ['浅蓝色', '深蓝色', '海蓝色', '天蓝色'], short: '浅蓝 · 深蓝 · 海蓝 · 天蓝' },
    { key: 'pink', label: '粉色总销量', colors: ['浅粉色', '深粉色', '海粉色', '天粉色'], short: '浅粉 · 深粉 · 海粉 · 天粉' },
    { key: 'mixed', label: '杂色总销量', colors: ['浅紫色', '紫色', '海蓝紫', '海粉紫', '随机色'], short: '浅紫 · 紫 · 海蓝紫 · 海粉紫 · 随机' },
    { key: 'white', label: '白色总销量', colors: ['白色'], short: '白色' }
  ];

  /* 平台别名：花盛锦的叫法和寻梦不一样，统一成同一套色名，
     这样两个平台的销量才能并进同一张总榜 */
  var ALIASES = {
    '粉紫': '海粉紫',
    '粉紫色': '海粉紫',
    '深紫': '紫色',
    '深紫色': '紫色',
    '小海蓝': '海蓝色',
    '小海蓝色': '海蓝色',
    '随机': '随机色',
    '随机色花': '随机色'
  };

  /* 花材块偶尔会并入同一行的日期、成熟度、长度区间，先把这些列噪声剥掉，
     剩下的色名再去吸附词库；正常花材文本里不含这些片段，不会误伤 */
  function stripColumnNoise(s) {
    return String(s)
      .replace(/\d{2,3}\s*[-–~]\s*\d{2,3}\s*cm/gi, '')   // 长度区间 50-60cm
      .replace(/\d{1,4}\s*[-/年.]\s*\d{1,2}([-/月.]\s*\d{1,2})?/g, '') // 送货日期 12-29
      .replace(/cm/gi, '')                                 // 残留单位
      .replace(/(中熟|偏熟|全熟|半熟|生熟|偏生|中生)/g, '') // 成熟度
      .replace(/\d+/g, '');                                // 残留数字
  }

  function canonicalColor(raw) {
    var s = stripColumnNoise(String(raw == null ? '' : raw))
      .replace(/绣球/g, '')
      .replace(/[·•・.。,，、:：_\-—+\s|｜()（）]/g, '')
      .replace(/[级級汲极]/g, '');
    if (ALIASES[s]) return ALIASES[s];
    return s;
  }

  function familyOf(color) {
    for (var i = 0; i < FAMILIES.length; i++) {
      if (FAMILIES[i].colors.indexOf(color) > -1) return FAMILIES[i].key;
    }
    return '';
  }

  var GRADE_RE = /([ABC])\s*[级級汲极]\s*[^\d]{0,4}?(\d{1,4})/;

  function toHalfWidth(s) {
    return s
      .replace(/[\uFF21-\uFF3A]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\uFF41-\uFF5A]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\u3000]/g, ' ');
  }

  function stripNoise(s) {
    return toHalfWidth(s)
      .replace(/[|｜]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/(\d)\s+(?=\d)/g, '$1')
      .trim();
  }

  /* 编辑距离：衡量 OCR 文字与词库色名的接近程度 */
  function lev(a, b) {
    var m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    var prev = new Array(n + 1), cur = new Array(n + 1), i, j, t;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      for (j = 1; j <= n; j++) {
        var cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      t = prev; prev = cur; cur = t;
    }
    return prev[n];
  }

  /* 词库约束匹配：把一个可能读错的色名，吸附到最接近的合法色名
     返回 {color, score, exact}；太模糊或几个候选打平，就返回空串交给用户手选 */
  function matchColor(raw) {
    var s = canonicalColor(raw)
      .replace(/[·•・.。,，、:：_\-—+\s|｜()（）]/g, '')
      .replace(/绣球/g, '')
      .replace(/[级級汲极]/g, '')
      .trim();
    if (!s) return { color: '', score: 0, exact: false };
    if (COLORS.indexOf(s) > -1) return { color: s, score: 1, exact: true };

    var best = { color: '', score: -1, exact: false };
    var second = -1;
    for (var i = 0; i < COLORS.length; i++) {
      var c = COLORS[i];
      var d = lev(s, c);
      var sc = 1 - d / Math.max(s.length, c.length);
      // 长度差超过 1 的直接降权（避免两字糊成三字）
      if (Math.abs(s.length - c.length) > 1) sc -= 0.2;
      if (sc > best.score) {
        second = best.score;
        best = { color: c, score: sc, exact: false };
      } else if (sc > second) {
        second = sc;
      }
    }
    // 只读到公共后缀（“粉色”“蓝色”）时会有多个候选打平 —— 宁可标未识别，也不瞎猜
    if (best.score < 0.6 || best.score - second < 0.05) {
      return { color: '', score: best.score, exact: false, ambiguous: true };
    }
    return best;
  }

  /* 颜色归一：去掉“绣球”“·”等前缀，再向已知色名靠拢 */
  function resolveColor(raw) {
    var mc = matchColor(raw);
    if (mc.color) return mc.color;
    var s = (raw || '').replace(/[·•・.。,，、:：_\-—+\s]/g, '').trim();
    return s.slice(-4);
  }

  /* 解析一行：返回 {color, grade, qty} 或 {color, grade, qty:null} */
  function parseLine(line) {
    var s = stripNoise(line);
    if (!s) return null;
    if (/没有更多|销售数量|品种|搜索/.test(s)) return null;

    var m = s.match(GRADE_RE);
    if (!m) {
      // 行内只有等级没有数量
      var g = s.match(/([\u4e00-\u9fa5·•・.\s]{1,8}?)([ABC])\s*[级級汲极]/);
      if (g) {
        var colorOnly = resolveColor(g[1]);
        if (colorOnly) return { color: colorOnly, grade: g[2], qty: null };
      }
      return null;
    }

    var color = resolveColor(s.slice(0, m.index));
    var qty = parseInt(m[2], 10);
    if (isNaN(qty) || qty < 0 || qty > 99999) return null;
    if (!color) return null;
    return { color: color, grade: m[1], qty: qty };
  }

  /* 纯文本解析（兜底） */
  function parseText(text) {
    var rows = [];
    var lines = String(text || '').split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var r = parseLine(lines[i]);
      if (r && r.qty != null) rows.push(r);
    }
    if (rows.length) return rows;

    // 整段正则兜底（多行混成一行时）
    var flat = stripNoise(String(text || '').replace(/\r?\n/g, ' '));
    var re = /([\u4e00-\u9fa5]{1,6})\s*([ABC])\s*[级級汲极]\s*[^\d]{0,4}?(\d{1,4})/g;
    var m;
    while ((m = re.exec(flat)) !== null) {
      var color = resolveColor(m[1]);
      var qty = parseInt(m[3], 10);
      if (color && !isNaN(qty)) rows.push({ color: color, grade: m[2], qty: qty });
    }
    return rows;
  }

  /* 带坐标的行解析：标签与数量被拆成两列时按同一水平带配对 */
  function parseBlocks(lines) {
    if (!lines || !lines.length) return [];

    var rows = [];
    var pending = [];

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var r = parseLine(ln.text);
      if (!r) continue;
      if (r.qty != null) {
        rows.push(r);
      } else {
        pending.push({ row: r, bbox: ln.bbox });
      }
    }

    if (!pending.length) return rows;

    var used = {};
    for (var p = 0; p < pending.length; p++) {
      var pg = pending[p];
      var bb = pg.bbox;
      if (!bb) continue;
      var cy = (bb.y0 + bb.y1) / 2;
      var h = Math.max(bb.y1 - bb.y0, 1);
      var bestIdx = -1, bestDy = Infinity;

      for (var k = 0; k < lines.length; k++) {
        if (used[k]) continue;
        var cand = lines[k];
        var txt = stripNoise(cand.text);
        if (!/^\d{1,4}$/.test(txt.replace(/\s/g, ''))) continue;
        var cb = cand.bbox;
        if (!cb) continue;
        var ccy = (cb.y0 + cb.y1) / 2;
        var dy = Math.abs(ccy - cy);
        if (dy > h * 0.75) continue;
        if (cb.x0 < bb.x1 - 6) continue;
        if (dy < bestDy) { bestDy = dy; bestIdx = k; }
      }

      if (bestIdx > -1) {
        used[bestIdx] = true;
        rows.push({
          color: pg.row.color,
          grade: pg.row.grade,
          qty: parseInt(stripNoise(lines[bestIdx].text).replace(/\s/g, ''), 10)
        });
      }
    }
    return rows;
  }

  /* 汇总 */
  function aggregate(accounts) {
    var colorMap = {};
    var gradeMap = {};
    var keyMap = {};
    var total = 0;
    var activeAccounts = 0;
    /* 颜色名不在色库里的行（手输错字、新色号、OCR 只认出半截）：
       它们算进总合计，但落不进四个色系，所以要单独报出来，不能让总览和总账悄悄对不上 */
    var unclassified = 0;
    var unclassifiedRows = 0;

    accounts.forEach(function (acc) {
      var rows = (acc.rows || []).filter(function (r) {
        return r && r.color && r.qty != null && r.qty > 0;
      });
      if (!rows.length) return;
      activeAccounts++;

      var accSum = 0;
      rows.forEach(function (r) {
        var qty = Number(r.qty) || 0;
        accSum += qty;
        total += qty;

        if (!familyOf(r.color)) {
          unclassified += qty;
          unclassifiedRows++;
        }
        colorMap[r.color] = (colorMap[r.color] || 0) + qty;
        gradeMap[r.grade] = (gradeMap[r.grade] || 0) + qty;

        var key = r.color + '|' + r.grade;
        if (!keyMap[key]) {
          keyMap[key] = { color: r.color, grade: r.grade, qty: 0, per: {} };
        }
        keyMap[key].qty += qty;
        keyMap[key].per[acc.id] = (keyMap[key].per[acc.id] || 0) + qty;
      });
      acc.sum = accSum;
      acc.count = rows.length;
    });

    var items = Object.keys(keyMap).map(function (k) { return keyMap[k]; });
    items.sort(function (a, b) { return b.qty - a.qty; });

    var colors = Object.keys(colorMap).map(function (c) {
      return { color: c, qty: colorMap[c] };
    }).sort(function (a, b) { return b.qty - a.qty; });

    var grades = ['A', 'B', 'C'].map(function (g) {
      return { grade: g, qty: gradeMap[g] || 0 };
    });

    // 色系汇总：蓝色 / 粉色 / 杂色 / 白色
    var families = FAMILIES.map(function (f) {
      var sum = 0;
      f.colors.forEach(function (c) { sum += colorMap[c] || 0; });
      return { key: f.key, label: f.label, short: f.short, colors: f.colors, qty: sum };
    });

    return {
      total: total,
      activeAccounts: activeAccounts,
      items: items,
      colors: colors,
      grades: grades,
      families: families,
      unclassified: unclassified,
      unclassifiedRows: unclassifiedRows,
      kinds: items.length,
      top: items.length ? items[0] : null
    };
  }

  global.SaleParse = {
    COLORS: COLORS,
    GRADES: GRADES,
    FAMILIES: FAMILIES,
    ALIASES: ALIASES,
    familyOf: familyOf,
    canonicalColor: canonicalColor,
    parseText: parseText,
    parseBlocks: parseBlocks,
    parseLine: parseLine,
    aggregate: aggregate,
    resolveColor: resolveColor,
    matchColor: matchColor,
    lev: lev
  };
})(window);
