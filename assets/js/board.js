/* ============================================================
   board.js — 数据页交互：上传、识别、汇总、编辑
   ============================================================ */
(function () {
  'use strict';

  /* 两个平台：寻梦 4 个账号（销售统计截图）+ 花盛锦 2 个账号（送货单截图）
     账号名 = 真实店铺名 + 平台后缀（·寻 / ·盛）；两个平台都有「花亿朵」「鲁西」，靠后缀区分 */
  var PLATFORMS = [
    { key: 'xm', label: '寻梦', sfx: '寻', count: 4, hint: '「销售统计」截图', names: ['花亿朵·寻', '鲁西·寻', '禧朵·寻', '宇间·寻'] },
    { key: 'hsj', label: '花盛锦', sfx: '盛', count: 2, hint: '「送货单」截图', names: ['花亿朵·盛', '鲁西·盛'] }
  ];
  var ACCOUNT_COUNT = 4 + 2;
  /* 老版本存下来的默认名，恢复数据时换成新名字，用户自己改过的名字不动 */
  var LEGACY_NAMES = {
    '寻梦一': '花亿朵', '寻梦二': '鲁西', '寻梦三': '禧朵', '寻梦四': '宇间',
    '花盛锦一': '花亿朵', '花盛锦二': '鲁西',
    '账号一': '花亿朵', '账号二': '鲁西', '账号三': '禧朵', '账号四': '宇间',
    '账号五': '花亿朵', '账号六': '鲁西'
  };
  var STORE_KEY = 'hydrangea-sales-v1';

  var state = {
    accounts: [],
    files: [],
    activeTab: 0,
    sort: 'qty',
    expanded: {},
    /* 总榜显示哪几列：platform 只看平台小计 / xm 寻梦逐账号 / hsj 花盛锦逐账号 / all 全展开
       竖屏默认「按平台」，一屏四列就能看完；之前选过就沿用 */
    totalMode: null
  };

  /* 基础工具 */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmt(n) {
    return (Number(n) || 0).toLocaleString('zh-CN');
  }
  function clampNum(n) {
    n = parseInt(n, 10);
    if (isNaN(n) || n < 0) return 0;
    if (n > 99999) return 99999;
    return n;
  }

  function platformOf(i) {
    return i >= PLATFORMS[0].count ? PLATFORMS[1].key : PLATFORMS[0].key;
  }
  function platformMeta(key) {
    return key === 'hsj' ? PLATFORMS[1] : PLATFORMS[0];
  }
  /* 账号名的平台后缀：花亿朵·寻 / 花亿朵·盛。
     老存档里的「花亿朵」「寻梦一」这类名字进来时，先去掉旧后缀再按平台补上，保证 6 个账号都带后缀 */
  function withSuffix(name, platform) {
    var sfx = platformMeta(platform).sfx;
    var base = String(name == null ? '' : name).replace(/\s*[·・][寻盛]\s*$/, '').trim();
    if (!base) base = '账号';
    return base + '·' + sfx;
  }
  /* 表头/选项卡里把名字拆成「店名 + 后缀」，后缀单独排一行，窄列也放得下 */
  function nameParts(name) {
    var m = String(name == null ? '' : name).match(/^(.*?)\s*[·・]\s*([寻盛])$/);
    return m ? { base: m[1], sfx: m[2] } : { base: String(name == null ? '' : name), sfx: '' };
  }

  function initState() {
    state.accounts = [];
    var idx = 0;
    PLATFORMS.forEach(function (pf) {
      pf.names.forEach(function (nm) {
        state.accounts.push({ id: idx, name: nm, platform: pf.key, rows: [] });
        idx++;
      });
    });
    state.files = [];
    for (var i = 0; i < ACCOUNT_COUNT; i++) state.files.push(null);
    state.activeTab = 0;
    state.expanded = {};
    /* 总榜默认视图：竖屏先给四列（按平台），横屏/宽屏直接全列；选过的按记忆来 */
    var savedMode = null;
    try { savedMode = localStorage.getItem('hs-total-mode'); } catch (e) { /* 忽略 */ }
    if (savedMode === 'platform' || savedMode === 'xm' || savedMode === 'hsj' || savedMode === 'all') {
      state.totalMode = savedMode;
    } else {
      state.totalMode = window.innerWidth < 620 ? 'platform' : 'all';
    }
  }

  /* ---------------- 本地存储 ---------------- */
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        var payload = {
          accounts: state.accounts.map(function (a) {
            return { id: a.id, name: a.name, platform: a.platform, rows: a.rows };
          })
        };
        localStorage.setItem(STORE_KEY, JSON.stringify(payload));
      } catch (e) { /* 隐私模式忽略 */ }
    }, 200);
  }

  function restore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return false;
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.accounts)) return false;
      var hasData = false;
      data.accounts.forEach(function (a, i) {
        if (i >= ACCOUNT_COUNT || !state.accounts[i]) return;
        if (a.name) state.accounts[i].name = withSuffix(LEGACY_NAMES[a.name] || a.name, state.accounts[i].platform || a.platform);
        if (a.platform) state.accounts[i].platform = a.platform;
        if (Array.isArray(a.rows)) {
          state.accounts[i].rows = a.rows.filter(function (r) {
            return r && r.color && r.grade;
          }).map(function (r) {
            return { color: r.color, grade: r.grade, qty: clampNum(r.qty) };
          });
          if (state.accounts[i].rows.length) hasData = true;
        }
      });
      return hasData;
    } catch (e) { return false; }
  }

  /* ---------------- 上传槽位 ---------------- */
  var slotsEl = $('#slots');
  var thumbUrls = [];

  function buildSlots() {
    slotsEl.innerHTML = '';
    thumbUrls = [];
    for (var k = 0; k < ACCOUNT_COUNT; k++) thumbUrls.push(null);

    PLATFORMS.forEach(function (pf, pi) {
      var group = document.createElement('div');
      group.className = 'slot-group';

      var head = document.createElement('p');
      head.className = 'slot-group__head';
      head.innerHTML = '<span>' + esc(pf.label) + '</span><em>' + esc(pf.hint) + '</em>';
      group.appendChild(head);

      var grid = document.createElement('div');
      grid.className = 'slot-group__grid' + (pf.count > 2 ? ' slot-group__grid--wide' : '');

      var start = pi === 0 ? 0 : PLATFORMS[0].count;
      for (var i = start; i < start + pf.count; i++) {
        var acc = state.accounts[i];
        var wrap = document.createElement('div');
        wrap.className = 'slot';
        wrap.dataset.i = String(i);
        wrap.innerHTML =
          '<input class="slot__name" data-role="name" maxlength="8" value="' + esc(acc.name) + '" aria-label="账号名称">' +
          '<label class="slot__drop">' +
            '<input type="file" accept="image/*" data-role="file" aria-label="上传截图">' +
            '<div class="slot__thumb"><span>＋ 选择截图</span></div>' +
            '<div class="slot__state">未上传</div>' +
          '</label>' +
          '<button type="button" class="slot__clear" data-role="clear" aria-label="移除">×</button>';
        grid.appendChild(wrap);
      }
      group.appendChild(grid);
      slotsEl.appendChild(group);
    });

    bindSlotEvents();
    state.accounts.forEach(function (a, i) { updateSlot(i); });
  }

  function bindSlotEvents() {
    $$('.slot', slotsEl).forEach(function (wrap) {
      var i = Number(wrap.dataset.i);

      var nameInput = $('[data-role="name"]', wrap);
      nameInput.addEventListener('input', function () {
        /* 用户改名时也自动补上平台后缀（·寻 / ·盛），6 个账号始终带着后缀 */
        state.accounts[i].name = withSuffix(nameInput.value.trim() || ('账号' + (i + 1)), platformOf(i));
        save();
        renderTabs();
        renderTotalTable(currentAgg);
      });
      /* 失焦后把补好后缀的名字回填到输入框，看得见改成了什么 */
      nameInput.addEventListener('blur', function () {
        nameInput.value = state.accounts[i].name;
      });

      var fileInput = $('[data-role="file"]', wrap);
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        setFile(i, f);
        fileInput.value = '';
      });

      $('[data-role="clear"]', wrap).addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        clearSlot(i);
      });
    });
  }

  function setFile(i, file) {
    state.files[i] = file;
    if (thumbUrls[i]) URL.revokeObjectURL(thumbUrls[i]);
    thumbUrls[i] = URL.createObjectURL(file);
    updateSlot(i);
    renderRefShot();
  }

  function clearSlot(i) {
    state.files[i] = null;
    if (thumbUrls[i]) { URL.revokeObjectURL(thumbUrls[i]); thumbUrls[i] = null; }
    updateSlot(i);
    renderRefShot();
  }

  function updateSlot(i) {
    var wrap = $('.slot[data-i="' + i + '"]', slotsEl);
    if (!wrap) return;
    var thumb = $('.slot__thumb', wrap);
    var st = $('.slot__state', wrap);
    var hasFile = !!state.files[i];
    var rows = state.accounts[i].rows.length;

    wrap.classList.toggle('is-filled', hasFile || rows > 0);

    if (hasFile) {
      thumb.innerHTML = '<img alt="截图预览" src="' + thumbUrls[i] + '">';
      st.textContent = '已选图片，待识别';
    } else if (rows > 0) {
      thumb.innerHTML = '<span>' + rows + ' 条数据</span>';
      st.textContent = '识别完成 · ' + sumOf(state.accounts[i].rows) + ' 扎';
    } else {
      thumb.innerHTML = '<span>＋ 选择截图</span>';
      st.textContent = '未上传';
    }
  }

  function sumOf(rows) {
    return rows.reduce(function (s, r) { return s + (Number(r.qty) || 0); }, 0);
  }

  /* ---------------- 聚合 ---------------- */
  var currentAgg = null;

  function recompute() {
    currentAgg = SaleParse.aggregate(state.accounts);
    renderAll();
  }

  function renderAll() {
    renderKpis();
    renderTotalTable(currentAgg);
    renderTabs();
    renderRefShot();
    renderAccountTable();
    $('#report').hidden = !(currentAgg && currentAgg.total > 0);
    $('#btnExport').hidden = !(currentAgg && currentAgg.total > 0);
    state.accounts.forEach(function (a, i) { updateSlot(i); });
    syncUploadMini();
  }

  /* 有识别结果后，把上传区收成一行，让「原图 + 明细」占满一屏 */
  function syncUploadMini() {
    var hasFile = state.files.some(Boolean);
    var show = hasFile && currentAgg && currentAgg.total > 0;
    var card = $('#uploadCard');
    var mini = $('#uploadMini');
    if (card) card.classList.toggle('is-mini', !!show);
    if (!mini) return;
    mini.hidden = !show;
    if (show) {
      var n = state.files.filter(Boolean).length;
      var text = $('#uploadMiniText');
      if (text) text.textContent = n + ' 个账号已识别 · 合计 ' + fmt(currentAgg.total) + ' 扎';
    }
  }

  /* ---------------- 总览表：色系 × 平台，点色系展开到主要花材 ----------------
     总览只用来看主要花材够不够，不铺全部颜色；细节去「总榜」看。
     展开项是人工挑的几个主力色，个别项是两种颜色的合计（「紫」= 紫色 + 浅紫色）。 */
  var FAM_ROWS = [
    { key: 'mixed', name: '杂色' },
    { key: 'pink', name: '粉色' },
    { key: 'blue', name: '蓝色' },
    { key: 'white', name: '白色' }
  ];
  var FAM_MAIN = {
    mixed: [
      { label: '粉紫', colors: ['海粉紫'] },
      { label: '蓝紫', colors: ['海蓝紫'] },
      { label: '紫', colors: ['紫色', '浅紫色'] }
    ],
    pink: [{ label: '浅粉', colors: ['浅粉色'] }],
    blue: [{ label: '浅蓝', colors: ['浅蓝色'] }]
  };
  var famOpen = {};

  function renderKpis() {
    var agg = currentAgg || SaleParse.aggregate(state.accounts);
    var total = agg.total || 0;
    var active = state.accounts.filter(function (a) { return a.rows.length > 0; });

    var head = '<div class="fam-card__head">' +
      '<h2>总览 · 色系</h2>' +
      '<span class="fam-card__sub">' + active.length + ' 个账号 · ' + (agg.kinds || 0) + ' 个品种</span>' +
    '</div>';

    if (!active.length) {
      $('#kpis').innerHTML = head + '<p class="fam-empty muted">还没有数据，先上传截图或载入示例。</p>';
      return;
    }

    /* 有数据的平台才出列，省得空一列 */
    var platforms = PLATFORMS.filter(function (pf) {
      return active.some(function (a) { return (a.platform || 'xm') === pf.key; });
    });

    function accsOf(pfKey) {
      return active.filter(function (a) { return (a.platform || 'xm') === pfKey; });
    }
    function famQty(key, accs) {
      var sum = 0;
      accs.forEach(function (a) {
        a.rows.forEach(function (r) {
          if (SaleParse.familyOf(r.color) === key) sum += (Number(r.qty) || 0);
        });
      });
      return sum;
    }
    function colorQty(color, accs) {
      var sum = 0;
      accs.forEach(function (a) {
        a.rows.forEach(function (r) { if (r.color === color) sum += (Number(r.qty) || 0); });
      });
      return sum;
    }
    function groupQty(colors, accs) {
      var s = 0;
      colors.forEach(function (c) { s += colorQty(c, accs); });
      return s;
    }
    /* 这个色系里挑出来的主要花材（固定顺序，没卖出去的也留一行 0，位置不会跳） */
    function famMain(key, accs) {
      var defs = FAM_MAIN[key] || [];
      return defs.map(function (d) {
        return { label: d.label, colors: d.colors, qty: groupQty(d.colors, accs || active) };
      });
    }

    var html = head + '<table class="fam-table"><thead><tr>' +
      '<th class="fam-table__name">色系</th>' +
      platforms.map(function (pf) { return '<th>' + esc(pf.label) + '</th>'; }).join('') +
      '<th class="fam-table__sum">总</th>' +
      '</tr></thead><tbody>';

    FAM_ROWS.forEach(function (row) {
      var rowTotal = famQty(row.key, active);
      var pct = total ? Math.round(rowTotal / total * 100) : 0;
      var mains = famMain(row.key);
      var open = !!famOpen[row.key] && mains.length > 0;
      var canToggle = mains.length > 0;

      html += '<tr class="fam-row fam-row--' + row.key + (canToggle ? ' is-toggle' : '') + (open ? ' is-open' : '') +
          '" data-fam="' + row.key + '">' +
        '<th scope="row">' +
          (canToggle ? '<span class="caret">▸</span>' : '<span class="caret caret--none"></span>') +
          '<i class="dot dot--' + row.key + '"></i>' + row.name +
          '<span class="fam-row__pct">' + pct + '%</span></th>' +
        platforms.map(function (pf) {
          var v = famQty(row.key, accsOf(pf.key));
          return '<td class="' + (v ? '' : 'zero') + '">' + fmt(v) + '</td>';
        }).join('') +
        '<td class="fam-table__sum' + (rowTotal ? '' : ' zero') + '">' + fmt(rowTotal) + '</td>' +
      '</tr>';

      mains.forEach(function (m) {
        var isGroup = m.colors.length > 1;
        html += '<tr class="fam-sub fam-sub--' + row.key + (isGroup ? ' fam-sub--group' : '') +
            '" data-fam="' + row.key + '"' + (open ? '' : ' hidden') + '>' +
          '<th scope="row">' + esc(m.label) +
            (isGroup ? '<span class="fam-sub__of">含' + m.colors.length + '色</span>' : '') +
          '</th>' +
          platforms.map(function (pf) {
            var v = groupQty(m.colors, accsOf(pf.key));
            return '<td class="' + (v ? '' : 'zero') + '">' + fmt(v) + '</td>';
          }).join('') +
          '<td class="fam-table__sum">' + fmt(m.qty) + '</td>' +
        '</tr>';
      });
    });

    html += '</tbody><tfoot><tr><th scope="row">合计</th>' +
      platforms.map(function (pf) {
        var s = 0;
        active.forEach(function (a) { if ((a.platform || 'xm') === pf.key) s += (a.sum || 0); });
        return '<td>' + fmt(s) + '</td>';
      }).join('') +
      '<td>' + fmt(total) + '</td></tr></tfoot></table>' +
      '<p class="fam-note">展开只列主要花材，其余零散色计入色系合计；想看每个颜色去下面「总榜」。</p>';

    $('#kpis').innerHTML = html;
  }

  function bindFamToggle() {
    var card = $('#kpis');
    if (!card) return;
    card.addEventListener('click', function (e) {
      var tr = e.target.closest ? e.target.closest('.fam-row[data-fam]') : null;
      if (!tr || !tr.classList.contains('is-toggle')) return;
      var key = tr.getAttribute('data-fam');
      famOpen[key] = !famOpen[key];
      var open = famOpen[key];
      tr.classList.toggle('is-open', open);
      $$('.fam-sub[data-fam="' + key + '"]', card).forEach(function (sub) { sub.hidden = !open; });
    });
  }

  /* ---------------- 总榜：按颜色分组（寻梦 / 花盛锦 分平台列），点开看 A/B/C ---------------- */
  function renderTotalTable(agg) {
    if (!agg) return;
    var table = $('#totalTable');
    var activeAccounts = state.accounts.filter(function (a) { return a.rows.length > 0; });

    if (!agg.items.length) {
      table.innerHTML = '<tbody><tr><td class="muted" style="padding:16px">还没有数据，先上传截图或载入示例。</td></tr></tbody>';
      return;
    }

    /* color -> { A: {qty, per}, ... , total, per } */
    var map = {};
    agg.items.forEach(function (it) {
      if (!map[it.color]) map[it.color] = { total: 0, per: {}, grades: { A: null, B: null, C: null } };
      var c = map[it.color];
      c.total += it.qty;
      c.grades[it.grade] = it;
      Object.keys(it.per).forEach(function (k) { c.per[k] = (c.per[k] || 0) + it.per[k]; });
    });

    var colors = Object.keys(map);
    colors.sort(function (a, b) { return map[b].total - map[a].total; });

    /* 列顺序：颜色 | 各寻梦账号 | 寻梦小计 | 各花盛锦账号 | 花盛锦小计 | 合计
       （空账号不出列；某个平台一个账号都没有就整组不出）
       竖屏默认只出平台小计两列，一屏四列就看得完；想看逐账号再切上方分段 */
    var mode = state.totalMode || 'all';
    var groups = PLATFORMS.map(function (pf) {
      return {
        pf: pf,
        accs: activeAccounts.filter(function (a) { return (a.platform || 'xm') === pf.key; })
      };
    }).filter(function (g) {
      if (!g.accs.length) return false;
      if (mode === 'all' || mode === 'platform') return true;
      return g.pf.key === mode;
    });

    var cols = [];
    groups.forEach(function (g) {
      if (mode !== 'platform') {
        g.accs.forEach(function (a) { cols.push({ type: 'acc', acc: a, group: g }); });
      }
      cols.push({ type: 'sub', group: g });
    });

    function colValue(col, perMap) {
      if (col.type === 'acc') return perMap[col.acc.id] || 0;
      var s = 0;
      col.group.accs.forEach(function (a) { s += perMap[a.id] || 0; });
      return s;
    }

    function colHead(col) {
      if (col.type !== 'acc') return '<th class="col-sub">' + esc(col.group.pf.label) + '</th>';
      /* 店名太长放不进窄列：后缀「寻 / 盛」单独排第二行 */
      var np = nameParts(col.acc.name);
      var tag = np.sfx ? '<i class="col-acc__pf">' + np.sfx + '</i>' : '';
      return '<th class="col-acc">' + esc(np.base) + tag + '</th>';
    }
    function colCell(col, perMap, dashZero) {
      var v = colValue(col, perMap);
      var cls = 'col-' + col.type + (v ? '' : ' zero');
      return '<td class="' + cls + '">' + (v ? fmt(v) : (dashZero ? '–' : '0')) + '</td>';
    }

    var html = '<thead><tr><th>颜色</th>' +
      cols.map(colHead).join('') +
      '<th>合计</th></tr></thead><tbody>';

    colors.forEach(function (color, idx) {
      var row = map[color];
      var open = state.expanded[color];
      var famKey = SaleParse.familyOf ? SaleParse.familyOf(color) : '';

      html += '<tr class="rank-row' + (open ? ' is-open' : '') + '" data-color="' + esc(color) + '">' +
        '<td class="name"><span class="caret">▸</span>' +
          '<span class="dot dot--' + famKey + '"></span>' +
          '<span class="rank">' + (idx + 1) + '</span>' + esc(color) +
        '</td>';
      cols.forEach(function (c) { html += colCell(c, row.per, true); });
      html += '<td class="sum">' + fmt(row.total) + '</td></tr>';

      ['A', 'B', 'C'].forEach(function (g) {
        var it = row.grades[g];
        html += '<tr class="sub-row sub-row--grade" data-sub="' + esc(color) + '"' + (open ? '' : ' hidden') + '>' +
          '<td class="name"><span class="grade-tag ' + g.toLowerCase() + '">' + g + '</span><span class="sub-row__grade">级</span></td>' +
          cols.map(function (c) { return colCell(c, it ? it.per : {}, true); }).join('') +
          '<td class="sum">' + (it ? fmt(it.qty) : '–') + '</td></tr>';
      });
    });

    html += '</tbody><tfoot><tr><td>合计</td>' +
      cols.map(function (col) {
        var s = 0;
        if (col.type === 'acc') s = col.acc.sum || 0;
        else col.group.accs.forEach(function (a) { s += a.sum || 0; });
        return '<td class="col-' + col.type + '">' + fmt(s) + '</td>';
      }).join('') +
      '<td>' + fmt(agg.total) + '</td></tr></tfoot>';

    table.innerHTML = html;
    syncTotalModes();

    $$('.rank-row', table).forEach(function (tr) {
      tr.addEventListener('click', function () {
        var color = tr.dataset.color;
        state.expanded[color] = !state.expanded[color];
        renderTotalTable(currentAgg);
      });
    });

    /* 列多到要横滑时，给一句提示，别让人以为右边的数就是全部 */
    var sc = table.parentElement;
    var hint = $('#slideHint');
    if (sc && hint) {
      var over = sc.scrollWidth - sc.clientWidth > 4;
      hint.hidden = !over;
      sc.classList.toggle('is-slidable', over);
    }
  }

  /* 总榜视图分段：竖屏默认「按平台」，想看逐账号再点 */
  function syncTotalModes() {
    var box = $('#totalModes');
    if (!box) return;
    $$('.seg__btn', box).forEach(function (b) {
      var on = b.getAttribute('data-mode') === (state.totalMode || 'all');
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function setTotalMode(mode) {
    state.totalMode = mode;
    try { localStorage.setItem('hs-total-mode', mode); } catch (e) { /* 忽略 */ }
    syncTotalModes();
    renderTotalTable(currentAgg);
  }

  /* ---------------- 选项卡 ---------------- */
  function renderTabs() {
    var box = $('#tabs');
    box.innerHTML = state.accounts.map(function (a, i) {
      /* 店名带平台后缀（花亿朵·寻），选项卡直接显示全名，和上传区、总榜一致 */
      return '<button type="button" class="tab' + (i === state.activeTab ? ' is-on' : '') + '" data-tab="' + i + '"' +
        ' title="' + esc(a.name) + '：' + (a.rows.length || 0) + ' 条明细">' +
        esc(a.name) + '<span class="tab__count">' + (a.rows.length || 0) + '</span></button>';
    }).join('');

    $$('.tab', box).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeTab = Number(btn.dataset.tab);
        renderTabs();
        renderRefShot();
        renderAccountTable();
      });
    });
  }

  /* 明细表上方的「原图对照」：图片就在页面里缩放、可拖动，
     不遮挡下面的表格，改数字时能一上一下对着看 */
  var refZoom = 1;
  var refOpen = true;

  function renderRefShot(keepView) {
    var box = $('#refShot');
    var img = $('#refShotImg');
    var view = $('#refShotView');
    if (!box || !img) return;

    var file = state.files[state.activeTab];
    if (!file) {
      box.hidden = true;
      img.removeAttribute('src');
      return;
    }

    if (img.dataset.for !== file.name + file.size) {
      if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
      var url = URL.createObjectURL(file);
      img.src = url;
      img.dataset.url = url;
      img.dataset.for = file.name + file.size;
      refOpen = true;
      refZoom = 1;
    }

    box.hidden = false;
    box.classList.toggle('is-collapsed', !refOpen);
    img.style.width = (refOpen ? refZoom * 100 : 100) + '%';
    var zoomLabel = $('#refZoom');
    if (zoomLabel) zoomLabel.textContent = Math.round(refZoom * 100) + '%';
    var toggle = $('#refToggle');
    if (toggle) toggle.textContent = refOpen ? '收起' : '展开对照';
    if (!keepView && view) view.scrollTop = 0;
    /* 缩放后色带要按新的图片尺寸重画 */
    if (lastMark) placeMark(lastMark.pos, lastMark.band);
    else if (refOpen && view) requestAnimationFrame(syncTableToRef);
  }

  function bindRefShot() {
    var view = $('#refShotView');
    var zin = $('#refIn');
    var zout = $('#refOut');
    var toggle = $('#refToggle');
    if (!view) return;

    function setZoom(z) {
      refZoom = Math.max(1, Math.min(4, Math.round(z * 10) / 10));
      refOpen = true;
      renderRefShot(true);
    }
    if (zin) zin.addEventListener('click', function () { setZoom(refZoom + 0.4); });
    if (zout) zout.addEventListener('click', function () { setZoom(refZoom - 0.4); });
    if (toggle) {
      toggle.addEventListener('click', function () {
        refOpen = !refOpen;
        renderRefShot(true);
      });
    }

    /* 反向联动：点图上的某一行，下面的明细滚到同一行并高亮（点了就两边一起看） */
    var img = $('#refShotImg');
    if (img) {
      img.addEventListener('click', function (e) {
        var rect = img.getBoundingClientRect();
        var ih = rect.height;
        if (!ih) return;
        var y = (e.clientY - rect.top) / ih;
        if (y < 0 || y > 1) return;
        scrollTableTo(y, null);
      });
    }
  }

  /* ---------------- 分账号明细 ---------------- */
  function renderAccountTable() {
    var acc = state.accounts[state.activeTab];
    var table = $('#accountTable');
    if (!acc) return;

    /* 保持原图上的行序，方便一上一下对着改（不再按数量重排） */
    var rows = acc.rows.slice();

    var html = '<datalist id="colorList">' + SaleParse.COLORS.map(function (c) {
      return '<option value="' + c + '"></option>';
    }).join('') + '</datalist>';
    html += '<thead><tr><th>品种</th><th style="width:74px">等级</th><th style="width:90px">数量(扎)</th><th style="width:38px"></th></tr></thead><tbody>';

    if (!rows.length) {
      html += '<tr><td colspan="4" class="muted" style="padding:16px;text-align:center">「' + esc(acc.name) + '」还没有数据</td></tr>';
    } else {
      rows.forEach(function (r) {
        var idx = acc.rows.indexOf(r);
        html += '<tr data-pos="' + (typeof r.pos === 'number' ? r.pos.toFixed(4) : '') + '"' +
          ' data-h="' + (typeof r.h === 'number' ? r.h.toFixed(4) : '') + '">' +
          '<td><input class="cell cell--name' + (r.color === '未识别' ? ' is-todo' : '') + '" list="colorList" data-idx="' + idx + '" data-field="color" value="' + esc(r.color) + '" maxlength="8"' +
            (r.color === '未识别' ? ' title="色名没落进词库，点一下从列表里选"' : '') + '></td>' +
          '<td><select class="cell" data-idx="' + idx + '" data-field="grade">' +
            ['A', 'B', 'C'].map(function (g) {
              return '<option value="' + g + '"' + (r.grade === g ? ' selected' : '') + '>' + g + '</option>';
            }).join('') +
          '</select></td>' +
          '<td><input class="cell' + (r.unresolved ? ' is-todo' : '') + '" inputmode="numeric" type="number" min="0" step="1" ' +
            'data-idx="' + idx + '" data-field="qty" value="' + clampNum(r.qty) + '"' +
            (r.unresolved ? ' title="这个数字机器没把握，请核对一下"' : '') + '></td>' +
          '<td><button type="button" class="row-del" data-del="' + idx + '" aria-label="删除">×</button></td>' +
        '</tr>';
      });
    }

    html += '</tbody><tfoot><tr><td colspan="2">小计 · ' + rows.length + ' 条</td><td>' + fmt(sumOf(acc.rows)) + '</td><td></td></tr></tfoot>';
    table.innerHTML = html;

    bindAccountEvents(acc);

    /* 换账号/重新渲染后，表格回到顶部，对照图也回到第一行 */
    var sc = $('#detailScroll');
    if (sc) sc.scrollTop = 0;
    requestAnimationFrame(syncTableToRef);
  }

  function bindAccountEvents(acc) {
    $$('#accountTable [data-field]').forEach(function (input) {
      var handler = function () {
        var idx = Number(input.dataset.idx);
        var row = acc.rows[idx];
        if (!row) return;
        var f = input.dataset.field;
        if (f === 'qty') {
          row.qty = clampNum(input.value);
          if (row.unresolved) {
            row.unresolved = false;
            input.classList.remove('is-todo');
            input.removeAttribute('title');
          }
        } else if (f === 'grade') row.grade = input.value;
        else {
          row.color = (input.value || '').trim() || row.color;
          // 从「未识别」改成合法色名后，去掉黄色提醒
          var known = SaleParse.COLORS.indexOf(row.color) > -1;
          if (known) {
            input.classList.remove('is-todo');
            input.removeAttribute('title');
            if (row.unresolved) row.unresolved = false;
          } else {
            input.classList.add('is-todo');
          }
        }

        save();
        currentAgg = SaleParse.aggregate(state.accounts);
        renderKpis();
        renderTotalTable(currentAgg);
        var foot = $('#accountTable tfoot td:nth-child(2)');
        if (foot) foot.textContent = fmt(sumOf(acc.rows));
        updateSlot(acc.id);
      };
      input.addEventListener('change', handler);
      if (input.tagName === 'INPUT' && input.dataset.field === 'qty') {
        input.addEventListener('input', handler);
      }
      /* 点到某一行的任一格子，上面的原图就跳到这一行，边看边改 */
      var jump = function () {
        var tr = input.closest('tr');
        var pos = tr ? parseFloat(tr.dataset.pos) : NaN;
        if (!isNaN(pos)) {
          scrollRefTo(pos, parseFloat(tr.dataset.h) || null);
          markRow(tr);
        }
      };
      input.addEventListener('focus', jump);
      if (input.tagName === 'SELECT') input.addEventListener('click', jump);
    });

    $$('#accountTable [data-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.dataset.del);
        acc.rows.splice(idx, 1);
        save();
        recompute();
      });
    });

    /* 点某一行 → 上面原图滚到对应位置，方便核这一行 */
    $$('#accountTable tbody tr', $('#accountTable')).forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('input, select, button')) return;
        var pos = parseFloat(tr.dataset.pos);
        if (!isNaN(pos)) {
          scrollRefTo(pos, parseFloat(tr.dataset.h) || null);
          markRow(tr);
        }
      });
    });
  }

  /* 当前核对到哪一行：表格里高亮这一行，图上同时打色带 */
  function markRow(tr) {
    if (!tr) return;
    $$('#accountTable tbody tr').forEach(function (x) { x.classList.remove('is-line'); });
    tr.classList.add('is-line');
  }

  /* 把对照图滚到某一行（pos 为该行在图中的纵向比例 0~1） */
  var lastMark = null;

  /* 在图上画一条半透明「当前行」色带，眼里能立刻找到对应那一行 */
  function placeMark(pos, band) {
    var view = $('#refShotView');
    var img = $('#refShotImg');
    var mark = $('#refMark');
    if (!view || !img || !mark) return;
    if (pos === null || pos === undefined || isNaN(pos) || !img.getAttribute('src') || !refOpen) {
      mark.hidden = true;
      return;
    }
    function run() {
      var box = img.getBoundingClientRect();
      var ih = box.height;
      if (!ih) return;
      var h = (band || 0.024) * ih * 1.7;
      h = Math.max(20, Math.min(h, ih * 0.14));
      mark.style.width = Math.round(box.width) + 'px';
      mark.style.height = Math.round(h) + 'px';
      mark.style.top = Math.round(pos * ih - h / 2) + 'px';
      mark.hidden = false;
    }
    if (img.complete && img.naturalHeight) run();
    else img.addEventListener('load', run, { once: true });
  }

  function scrollRefTo(pos, band, opts) {
    var view = $('#refShotView');
    var img = $('#refShotImg');
    if (!view || !img || !img.getAttribute('src')) return;
    if (!refOpen) { refOpen = true; renderRefShot(true); }
    lastMark = { pos: pos, band: band };
    opts = opts || {};

    function run() {
      var h = img.getBoundingClientRect().height;
      if (!h) return;
      /* 让这一行落进图框上三分之一处，下面的行还能看到，方便顺着一行行往下核 */
      var target = pos * h - view.clientHeight * 0.34;
      view.scrollTo({ top: Math.max(0, target), behavior: opts.instant ? 'auto' : 'smooth' });
      if (!opts.quiet) {
        view.classList.add('is-focus');
        setTimeout(function () { view.classList.remove('is-focus'); }, 600);
      }
    }

    if (img.complete && img.naturalHeight) run();
    else img.addEventListener('load', run, { once: true });
    placeMark(pos, band);
  }

  /* 表格滚动 → 上图自动跟到同一行（图的滚动条不动，只跟随表格） */
  var syncLock = false;
  /* 反过来点图时要把表格顶到对应行，这次由代码触发的表格滚动不再回推图片，免得图被拽走 */
  var syncMuteUntil = 0;

  /* 点图上的某一行 → 下面的明细表滚到同一行并高亮 */
  function scrollTableTo(pos, band) {
    var sc = $('#detailScroll');
    if (!sc) return;
    var trs = $$('#accountTable tbody tr');
    if (!trs.length) return;

    var best = null, bd = Infinity;
    trs.forEach(function (tr) {
      var p = parseFloat(tr.dataset.pos);
      if (isNaN(p)) return;
      var d = Math.abs(p - pos);
      if (d < bd) { bd = d; best = tr; }
    });
    if (!best) return;

    var head = $('#accountTable thead');
    var headH = head ? head.getBoundingClientRect().height : 0;
    var scRect = sc.getBoundingClientRect();
    var trRect = best.getBoundingClientRect();
    /* 这一行顶到表头下面一点，上下都还能看到相邻几行 */
    var delta = trRect.top - (scRect.top + headH + 4);

    syncMuteUntil = Date.now() + 900;
    sc.scrollTop = Math.max(0, sc.scrollTop + delta);
    markRow(best);

    var bp = parseFloat(best.dataset.pos);
    var bh = parseFloat(best.dataset.h);
    if (!isNaN(bp)) {
      lastMark = { pos: bp, band: isNaN(bh) ? (band || null) : bh };
      placeMark(lastMark.pos, lastMark.band);
    }
  }

  function syncTableToRef() {
    var sc = $('#detailScroll');
    if (!sc || !refOpen) return;
    var rows = $$('#accountTable tbody tr', sc);
    if (!rows.length) return;
    var head = $('#accountTable thead');
    var headH = head ? head.getBoundingClientRect().height : 0;
    var topEdge = sc.getBoundingClientRect().top + headH;

    var active = null;
    var rowH = rows[0].getBoundingClientRect().height || 44;
    /* 取表头下第一行「露出过半」的行，别把压在表头下的半截行当成当前行 */
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getBoundingClientRect().bottom > topEdge + rowH * 0.55) { active = rows[i]; break; }
    }
    if (!active) return;
    var pos = parseFloat(active.dataset.pos);

    rows.forEach(function (tr) { tr.classList.remove('is-line'); });
    /* 没有原图（示例数据/手工补的行）就不做高亮联动 */
    if (isNaN(pos)) { placeMark(null); return; }
    active.classList.add('is-line');
    scrollRefTo(pos, parseFloat(active.dataset.h) || null, { instant: true, quiet: true });
  }

  function bindTableSync() {
    var sc = $('#detailScroll');
    if (!sc) return;
    sc.addEventListener('scroll', function () {
      if (syncLock) return;
      if (Date.now() < syncMuteUntil) return;
      syncLock = true;
      requestAnimationFrame(function () {
        syncLock = false;
        syncTableToRef();
      });
    }, { passive: true });
  }

  /* ---------------- 进度（居中弹窗，完成后自动关闭） ---------------- */
  var progressEl = $('#progress');
  var progressFill = $('#progressFill');
  var progressText = $('#progressText');
  var progressPct = $('#progressPct');
  var progressBar = progressEl ? progressEl.querySelector('.modal__bar') : null;
  var progressEyebrow = progressEl ? progressEl.querySelector('.modal__eyebrow') : null;

  function showProgress(text, pct) {
    var p = Math.max(0, Math.min(1, pct || 0));
    progressEl.hidden = false;
    progressEl.classList.remove('is-done');
    if (progressEyebrow) progressEyebrow.textContent = '识别中';
    document.body.classList.add('is-busy');
    progressText.textContent = text;
    if (progressBar) progressBar.classList.toggle('is-idle', p < 0.02);
    progressFill.style.width = Math.round(p * 100) + '%';
    if (progressPct) progressPct.textContent = Math.round(p * 100) + '%';
  }
  function hideProgress() {
    /* 完成状态停留一下，再直接收起（不做渐隐，避免卡片半透明时露出底下的页面） */
    progressEl.classList.add('is-done');
    if (progressEyebrow) progressEyebrow.textContent = '完成';
    setTimeout(function () {
      progressEl.hidden = true;
      progressEl.classList.remove('is-done');
      progressFill.style.width = '0%';
      if (progressBar) progressBar.classList.remove('is-idle');
      if (progressPct) progressPct.textContent = '0%';
      document.body.classList.remove('is-busy');
    }, 620);
  }

  function notice(msg) {
    var el = $('#notice');
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = msg;
  }

  /* ---------------- 识别流程 ---------------- */
  var running = false;

  function runOcr() {
    if (running) return;
    var jobs = [];
    state.files.forEach(function (f, i) { if (f) jobs.push(i); });

    if (!jobs.length) {
      notice('还没有选择截图。也可以先点「载入示例数据」看看效果。');
      return;
    }
    notice('');

    running = true;
    var btn = $('#btnRun');
    btn.disabled = true;
    btn.textContent = '识别中…';

    var failed = [];
    var pending = [];
    var checks = [];
    var seq = Promise.resolve();
    var engineOk = true;

    /* 先把引擎备好：下载有大进度条和 MB 数，不会看着像卡死 */
    var dlPct = 0;
    if (OCR.warmEngine) {
      showProgress('正在准备识别引擎…', 0);
      seq = OCR.warmEngine(function (p) {
        dlPct = p;
        showProgress('正在准备识别引擎… ' + Math.round(p * 100) + '%', p);
      }, function (msg) {
        showProgress(msg, dlPct);
      }).catch(function (err) {
        engineOk = false;
        failed.push('识别引擎（' + (err && err.message ? err.message : '加载失败') + '）');
      });
    }

    jobs.forEach(function (idx, order) {
      seq = seq.then(function () {
        if (!engineOk) return null;
        var acc = state.accounts[idx];
        var name = acc.name;
        var isHsj = acc.platform === 'hsj';
        showProgress('正在识别「' + name + '」（' + (order + 1) + '/' + jobs.length + '）…', order / jobs.length);

        var parse = isHsj ? OCR.recognizeDelivery : OCR.recognize;
        return parse(state.files[idx], function (p) {
          var overall = (order + p) / jobs.length;
          showProgress('正在识别「' + name + '」' + Math.round(p * 100) + '%', overall);
        }, function (msg) {
          showProgress(msg, order / jobs.length);
        }).then(function (res) {
          if (res.rows && res.rows.length) {
            state.accounts[idx].rows = res.rows.map(function (r) {
              return {
                color: r.color,
                grade: r.grade,
                qty: clampNum(r.qty),
                pos: typeof r.pos === 'number' ? r.pos : null,
                h: typeof r.h === 'number' ? r.h : null,
                unresolved: !!r.unresolved
              };
            });
            var todo = res.rows.filter(function (r) { return r.unresolved; }).length;
            if (todo) pending.push(name + ' ' + todo + ' 行');
            /* 送货单底部自带合计：识别总和跟它对不上就提醒（多半是漏行或数量读错） */
            if (res.declared) {
              var got = sumOf(state.accounts[idx].rows);
              if (got !== res.declared) {
                checks.push(name + '：识别 ' + got + ' 扎，送货单写 ' + res.declared + ' 扎，差 ' +
                  Math.abs(got - res.declared) + ' 扎');
              }
            }
          } else {
            failed.push(name);
          }
        }).catch(function (err) {
          failed.push(name + '（' + (err && err.message ? err.message : '识别失败') + '）');
        });
      });
    });

    seq.then(function () {
      save();
      recompute();

      /* 当前这个账号没数据（比如只传了花盛锦的两张），就自动跳到有数据的第一个账号 */
      if (!state.accounts[state.activeTab] || !state.accounts[state.activeTab].rows.length) {
        for (var ai = 0; ai < state.accounts.length; ai++) {
          if (state.accounts[ai].rows.length) {
            state.activeTab = ai;
            renderTabs();
            renderRefShot();
            renderAccountTable();
            break;
          }
        }
      }
      var totRows = 0; var totSum = 0;
      state.accounts.forEach(function (a) {
        totRows += a.rows.length;
        totSum += sumOf(a.rows);
      });
      showProgress(totRows ? ('已汇总 ' + totRows + ' 条 · ' + totSum + ' 扎') : '没有识别到数据', 1);
      hideProgress();
      running = false;
      btn.disabled = false;
      btn.textContent = '重新识别';

      /* 识别完直接把「明细 + 原图对照」顶到眼前，一屏内就能开始核对 */
      var card = $('#detailCard');
      if (card && !$('#report').hidden) {
        setTimeout(function () {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 260);
      }

      var msgs = [];
      if (failed.length) {
        msgs.push('没能识别出数据：' + failed.join('、') + '。可以换一张更清晰、只保留列表区域的截图再试。');
      }
      if (pending.length) {
        msgs.push(pending.join('、') + ' 有格子标成了黄色：那是机器没把握的数字（可能填了估值），点进去核对一下就能定稿。');
      }
      if (checks.length) {
        msgs.push(checks.join('；') + '。数量可能读错或漏了一行，对照原图核一下。');
      }
      notice(msgs.join(' '));
    });
  }

  /* ---------------- 导出 CSV ---------------- */
  function exportCsv() {
    var agg = currentAgg;
    if (!agg) return;
    var active = state.accounts.filter(function (a) { return a.rows.length; });
    var lines = [];

    lines.push('绣球花材销售汇总');
    lines.push('生成时间,' + new Date().toLocaleString('zh-CN'));
    lines.push('');
    var activeCount = {};
    active.forEach(function (a) { activeCount[a.name] = (activeCount[a.name] || 0) + 1; });
    function colLabel(a) {
      /* 账号名本身已经带「·寻 / ·盛」，正常不会重名；万一用户改成同名，再补平台名 */
      return activeCount[a.name] > 1 ? a.name + '（' + platformMeta(a.platform).label + '）' : a.name;
    }
    lines.push('品种,等级,' + active.map(colLabel).join(',') + ',合计');
    agg.items.forEach(function (it) {
      lines.push([
        it.color, it.grade,
        active.map(function (a) { return it.per[a.id] || 0; }).join(','),
        it.qty
      ].join(','));
    });
    lines.push('合计,,' + active.map(function (a) { return a.sum || 0; }).join(',') + ',' + agg.total);
    lines.push('');
    lines.push('色系,数量(扎)');
    (agg.families || []).forEach(function (f) { lines.push([f.label, f.qty].join(',')); });
    lines.push('');
    lines.push('账号,平台,颜色,等级,数量(扎)');
    state.accounts.forEach(function (a) {
      a.rows.forEach(function (r) {
        lines.push([a.name, platformMeta(a.platform).label, r.color, r.grade, r.qty].join(','));
      });
    });

    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    a.href = url;
    a.download = '绣球销售汇总_' + stamp + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    $('#btnRun').addEventListener('click', runOcr);

    $('#btnDemo').addEventListener('click', function () {
      if (!window.DEMO_ACCOUNTS) return;
      window.DEMO_ACCOUNTS.forEach(function (src, i) {
        if (!state.accounts[i]) return;
        state.accounts[i].name = withSuffix(src.name, platformOf(i));
        state.accounts[i].rows = src.rows.map(function (r) {
          return { color: r.color, grade: r.grade, qty: r.qty };
        });
        clearSlot(i);
      });
      var nameInputs = $$('.slot__name', slotsEl);
      nameInputs.forEach(function (input, i) { input.value = state.accounts[i].name; });
      save();
      recompute();
      notice('已载入示例数据（寻梦 4 个账号 + 花盛锦 2 个账号）。真实使用请点各账号框上传自己的截图。');
    });

    $('#btnReset').addEventListener('click', function () {
      initState();
      try { localStorage.removeItem(STORE_KEY); } catch (e) {}
      buildSlots();
      notice('');
      $('#report').hidden = true;
      $('#btnExport').hidden = true;
      progressEl.hidden = true;
      syncUploadMini();
      var runBtn = $('#btnRun');
      runBtn.textContent = '开始识别并汇总';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    $('#btnAddRow').addEventListener('click', function () {
      var acc = state.accounts[state.activeTab];
      acc.rows.push({ color: '新颜色', grade: 'A', qty: 0 });
      save();
      recompute();
    });

    $('#btnExport').addEventListener('click', exportCsv);
    $('#btnExportMini').addEventListener('click', exportCsv);

    /* 总榜视图分段（按平台 / 寻梦 / 花盛锦 / 全部） */
    var modeBox = $('#totalModes');
    if (modeBox) {
      modeBox.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.seg__btn') : null;
        if (!b) return;
        setTotalMode(b.getAttribute('data-mode'));
      });
    }
    $('#btnReopen').addEventListener('click', function () {
      $('#uploadCard').classList.remove('is-mini');
      $('#uploadMini').hidden = true;
      $('#uploadCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    bindRefShot();
    bindTableSync();
    bindFamToggle();
  }

  /* ---------------- 横屏：进来就全屏 + 锁横屏 ---------------- */
  function canLock() {
    try { return !!(screen.orientation && screen.orientation.lock); } catch (e) { return false; }
  }

  /* 全屏 + 锁横屏（必须由点击等手势触发） */
  function goLandscape() {
    var el = document.documentElement;
    var req = el.requestFullscreen || el.webkitRequestFullscreen;
    function lock() {
      if (!canLock()) return Promise.resolve(false);
      try {
        return screen.orientation.lock('landscape').then(function () { return true; }, function () { return false; });
      } catch (e) { return Promise.resolve(false); }
    }
    var p = null;
    if (req) {
      try { p = req.call(el); } catch (e) { p = null; }
    }
    if (p && p.then) return p.then(lock, lock);
    return lock();
  }

  function initOrientation() {
    var overlay = $('#rotateOverlay');
    var btnGo = $('#btnLandscape');
    var btnSkip = $('#btnStayPortrait');
    var text = $('#rotateText');

    function portraitPhone() {
      return window.innerHeight > window.innerWidth && window.innerWidth < 620;
    }
    /* 只在手机上问，电脑上窗口拉窄不打扰 */
    function touchDevice() {
      try { return window.matchMedia('(hover: none) and (pointer: coarse)').matches; } catch (e) { return false; }
    }
    function sync() {
      if (!overlay) return;
      var want = localStorage.getItem('hs-rotate-off') !== '1';
      var auto = localStorage.getItem('hs-auto-landscape') === '1';
      /* 已经答应过横屏、而且浏览器支持锁定：不再挡一屏，直接等第一次点按自动锁 */
      var quiet = auto && canLock();
      overlay.hidden = !(touchDevice() && portraitPhone() && want && !quiet);
    }

    /* 选完图片会退出全屏，横屏也就丢了；之后任何一次点按都自动补回来 */
    document.addEventListener('pointerdown', function () {
      if (localStorage.getItem('hs-auto-landscape') !== '1') return;
      if (localStorage.getItem('hs-rotate-off') === '1') return;
      if (!document.fullscreenElement || portraitPhone()) goLandscape();
    }, true);

    /* 选完图片立刻试一次（有些浏览器允许，不行就等下一次点按） */
    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.type === 'file' && localStorage.getItem('hs-auto-landscape') === '1') goLandscape();
    }, true);

    /* 已经全屏过（比如从封面点进来），直接补一次锁横屏 */
    try {
      if (sessionStorage.getItem('hs-want-landscape') === '1') {
        sessionStorage.removeItem('hs-want-landscape');
        if (canLock()) screen.orientation.lock('landscape').catch(function () { /* 忽略 */ });
      }
    } catch (e) { /* 忽略 */ }

    /* iPhone 之类不支持锁定：改成请用户手动横过来 */
    if (text && !canLock()) {
      text.textContent = '总榜是横向排的。当前浏览器不支持自动锁横屏，请关掉系统的「竖屏锁定」再把手机横过来。';
      if (btnGo) btnGo.textContent = '试试全屏';
    }

    if (btnGo) {
      btnGo.addEventListener('click', function () {
        btnGo.disabled = true;
        goLandscape().then(function (ok) {
          btnGo.disabled = false;
          try { sessionStorage.setItem('hs-entered', '1'); } catch (e) { /* 忽略 */ }
          if (ok) {
            try { localStorage.setItem('hs-auto-landscape', '1'); } catch (e) { /* 忽略 */ }
            if (overlay) overlay.hidden = true;
          } else {
            sync();
          }
        });
      });
    }
    if (btnSkip) {
      btnSkip.addEventListener('click', function () {
        try { localStorage.setItem('hs-rotate-off', '1'); } catch (e) { /* 忽略 */ }
        if (overlay) overlay.hidden = true;
      });
    }

    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    initState();
    initOrientation();

    var restored = restore();
    buildSlots();
    bind();

    if (restored) {
      var nameInputs = $$('.slot__name', slotsEl);
      nameInputs.forEach(function (input, i) { input.value = state.accounts[i].name; });
      recompute();
      notice('已恢复上次的数据。可重新上传截图覆盖，或直接修改下面的明细。');
    } else {
      currentAgg = SaleParse.aggregate(state.accounts);
      renderTotalTable(currentAgg);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
