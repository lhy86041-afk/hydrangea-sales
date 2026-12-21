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
  var UNDO_KEY = 'hs-undo-clear';

  var state = {
    accounts: [],
    files: [],
    /* 每个账号的原图小样存在 IndexedDB 里，这里只记元信息（文件名/时间），
       刷新后用它在明细旁边把原图取回来 */
    shotMeta: [],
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
    state.shotMeta = [];
    for (var j = 0; j < ACCOUNT_COUNT; j++) state.shotMeta.push(null);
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
          v: 2,
          accounts: state.accounts.map(function (a) {
            return { id: a.id, name: a.name, platform: a.platform, rows: a.rows };
          }),
          /* 只存「哪张图对应哪个账号 + 时间」，图本身在 IndexedDB */
          shots: state.shotMeta.map(function (m) { return m ? { name: m.name, ts: m.ts } : null; })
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
      /* v1 的老存档只有 accounts，照旧读；v2 起多一张 shots 名单 */
      if (Array.isArray(data.shots)) {
        data.shots.forEach(function (m, i) {
          if (m && typeof m.ts === 'number') state.shotMeta[i] = { name: m.name || '', ts: m.ts };
        });
      }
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
    persistShot(i, file);
  }

  /* 原图缩成宽 ≤1000 的 JPEG 存进 IndexedDB：约 150~250KB，
     刷新或第二天打开还能把原图取回来对照，内存里也不用一直挂着 File */
  function persistShot(i, file) {
    if (!window.ShotStore || !file || !/^image\//.test(file.type || '')) return;
    makeShotBlob(file).then(function (blob) {
      if (!blob) return null;
      return ShotStore.put(i, blob, { name: file.name || '', ts: Date.now() });
    }).then(function (meta) {
      if (!meta) return;
      state.shotMeta[i] = { name: meta.name, ts: meta.ts };
      save();
      if (i === state.activeTab) renderRefShot(true);
    }).catch(function () { /* 存不了就只保留本次会话的对照 */ });
  }

  function makeShotBlob(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var MAX_W = 1000;
          var ow = img.naturalWidth || MAX_W;
          var oh = img.naturalHeight || MAX_W;
          var scale = Math.min(1, MAX_W / ow);
          var w = Math.max(1, Math.round(ow * scale));
          var h = Math.max(1, Math.round(oh * scale));
          var cv = document.createElement('canvas');
          cv.width = w;
          cv.height = h;
          var cx = cv.getContext('2d');
          cx.fillStyle = '#fff';           /* 透明截图垫白底，JPEG 才不会把字压成黑块 */
          cx.fillRect(0, 0, w, h);
          cx.drawImage(img, 0, 0, w, h);
          cv.toBlob(function (blob) {
            URL.revokeObjectURL(url);
            resolve(blob || null);
          }, 'image/jpeg', 0.75);
        } catch (e) {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  function clearSlot(i) {
    state.files[i] = null;
    if (thumbUrls[i]) { URL.revokeObjectURL(thumbUrls[i]); thumbUrls[i] = null; }
    state.shotMeta[i] = null;
    if (window.ShotStore) ShotStore.del(i);
    save();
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

  /* 有数据就把上传区收成一行：每天进来先看的是总览，不是上传框。
     注意只看「有没有数」，不看「有没有选中的图片」——刷新后图片没了，数据还在，也不该再摊开一整屏 */
  function syncUploadMini() {
    var hasData = !!(currentAgg && currentAgg.total > 0);
    var card = $('#uploadCard');
    var mini = $('#uploadMini');
    if (card) card.classList.toggle('is-mini', hasData);
    if (!mini) return;
    mini.hidden = !hasData;
    if (hasData) {
      var n = state.accounts.filter(function (a) { return a.rows.length; }).length;
      var text = $('#uploadMiniText');
      if (text) text.textContent = n + ' 个账号 · 合计 ' + fmt(currentAgg.total) + ' 扎';
    } else {
      var old = $('#uploadMiniText');
      if (old) old.textContent = '';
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
          '" data-fam="' + row.key + '" style="--pct:' + pct + '%">' +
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

      mains.forEach(function (m, mi) {
        var isGroup = m.colors.length > 1;
        html += '<tr class="fam-sub fam-sub--' + row.key + (isGroup ? ' fam-sub--group' : '') +
            (mi === mains.length - 1 ? ' fam-sub--last' : '') +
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
      '<td>' + fmt(total) + '</td></tr></tfoot></table>';

    /* 一行自检：四个色系加起来必须等于总合计。对不上只可能是颜色名没落进色库 */
    var famSum = (agg.families || []).reduce(function (s, f) { return s + (f.qty || 0); }, 0);
    var unknown = Math.max(0, total - famSum);
    if (unknown > 0) {
      html += '<p class="fam-check is-warn">色系合计 ' + fmt(famSum) + ' 扎，另有 <b>' + fmt(unknown) + ' 扎</b>' +
        (agg.unclassifiedRows ? '（' + agg.unclassifiedRows + ' 行）' : '') +
        '的颜色名不在色库里，没算进上面四个色系。' +
        '<button type="button" class="mini-btn" data-jump-unknown="1">去明细里改</button></p>';
    } else {
      html += '<p class="fam-check">四个色系合计 ' + fmt(famSum) + ' 扎，与总合计一致。</p>';
    }

    html += '<p class="fam-note">展开只列主要花材，其余零散色计入色系合计；想看每个颜色去下面「总榜」。</p>';

    $('#kpis').innerHTML = html;
  }

  function bindFamToggle() {
    var card = $('#kpis');
    if (!card) return;
    card.addEventListener('click', function (e) {
      /* 「去明细里改」：跳到第一个颜色名不在色库里的账号和那一行 */
      var jump = e.target.closest ? e.target.closest('[data-jump-unknown]') : null;
      if (jump) { jumpToUnknownColor(); return; }

      var tr = e.target.closest ? e.target.closest('.fam-row[data-fam]') : null;
      if (!tr || !tr.classList.contains('is-toggle')) return;
      var key = tr.getAttribute('data-fam');
      var willOpen = !famOpen[key];

      /* 一次只展开一个色系：点开新的就把上一组收起来，
         屏幕上永远只有一组明细，眼睛有落点 */
      if (willOpen) {
        Object.keys(famOpen).forEach(function (other) {
          if (other === key) return;
          famOpen[other] = false;
          var otr = $('.fam-row[data-fam="' + other + '"]', card);
          if (otr) otr.classList.remove('is-open');
          $$('.fam-sub[data-fam="' + other + '"]', card).forEach(function (sub) { sub.hidden = true; });
        });
      }

      famOpen[key] = willOpen;
      tr.classList.toggle('is-open', willOpen);
      $$('.fam-sub[data-fam="' + key + '"]', card).forEach(function (sub) { sub.hidden = !willOpen; });
    });
  }

  /* 找到第一个「颜色名不在色库」的行，切到那个账号并把行滚到眼前、光标放进颜色格 */
  function jumpToUnknownColor() {
    var idx = -1;
    var rowId = -1;
    state.accounts.forEach(function (a, i) {
      if (idx > -1) return;
      a.rows.forEach(function (r, j) {
        if (rowId > -1) return;
        if (r.color && !SaleParse.familyOf(r.color)) { idx = i; rowId = j; }
      });
    });
    if (idx < 0) return;

    state.activeTab = idx;
    renderTabs();
    renderRefShot();
    renderAccountTable();

    var tr = $$('#accountTable tbody tr')[rowId];
    if (!tr) return;
    tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
    var input = $('.cell--name', tr);
    if (input) {
      markRow(tr);
      setTimeout(function () { input.focus(); input.select(); }, 260);
    }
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

    /* 每行颜色名下方一条底纹，长度=它占榜首的比例，扫一眼就知道轻重 */
    var topTotal = map[colors[0]] ? map[colors[0]].total : 0;

    colors.forEach(function (color, idx) {
      var row = map[color];
      var open = state.expanded[color];
      var famKey = SaleParse.familyOf ? SaleParse.familyOf(color) : '';
      var bar = topTotal ? Math.round(row.total / topTotal * 100) : 0;

      html += '<tr class="rank-row' + (open ? ' is-open' : '') + '" data-color="' + esc(color) +
        '" style="--bar:' + bar + '%">' +
        '<td class="name"><span class="caret">▸</span>' +
          '<span class="dot dot--' + (famKey || 'none') + '"></span>' +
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
    if (!box || !img) return;

    var i = state.activeTab;
    var file = state.files[i];
    var meta = state.shotMeta[i];
    /* 缓存键带上原图指纹：同名同大小但内容不同的图不会被误当成同一张 */
    var key = file
      ? 'f:' + file.name + ':' + file.size + ':' + (file.lastModified || 0)
      : (meta ? 's:' + meta.ts : '');

    if (!key) { hideRef(); return; }

    if (img.dataset.for === key) { showRef(keepView); return; }

    if (file) {
      attachShot(key, URL.createObjectURL(file), keepView);
      return;
    }

    /* 刷新/第二天进来：图在 IndexedDB 里，取出来接着对照 */
    if (!window.ShotStore) { hideRef(); return; }
    ShotStore.get(i).then(function (rec) {
      if (i !== state.activeTab) return;          /* 期间切了账号，别把别人的图塞过来 */
      if (state.files[i]) return;                 /* 期间又选了新图，以新图为准 */
      if (!rec || !rec.blob) { hideRef(); return; }
      attachShot(key, URL.createObjectURL(rec.blob), keepView);
    }).catch(function () { hideRef(); });
  }

  function hideRef() {
    var box = $('#refShot');
    var img = $('#refShotImg');
    if (!box || !img) return;
    box.hidden = true;
    img.removeAttribute('src');
    img.dataset.for = '';
    if (img.dataset.url) { URL.revokeObjectURL(img.dataset.url); delete img.dataset.url; }
  }

  function attachShot(key, url, keepView) {
    var img = $('#refShotImg');
    if (!img) { URL.revokeObjectURL(url); return; }
    if (img.dataset.url && img.dataset.url !== url) URL.revokeObjectURL(img.dataset.url);
    img.dataset.url = url;
    img.dataset.for = key;
    img.src = url;
    refOpen = true;
    refZoom = 1;
    showRef(keepView);
  }

  function showRef(keepView) {
    var box = $('#refShot');
    var img = $('#refShotImg');
    var view = $('#refShotView');
    if (!box || !img) return;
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
          var raw = (input.value || '').trim();
          /* 手输的颜色名先过一遍别名表：粉紫 → 海粉紫、深紫色 → 紫色，
             这样两个平台的口径不会被手输带歪；认不出来的保留原文并标黄 */
          var fixed = raw ? (SaleParse.canonicalColor(raw) || raw) : row.color;
          row.color = fixed || row.color;
          if (raw && fixed !== raw) input.value = fixed;
          var known = SaleParse.COLORS.indexOf(row.color) > -1;
          if (known) {
            input.classList.remove('is-todo');
            input.removeAttribute('title');
            if (row.unresolved) row.unresolved = false;
          } else {
            input.classList.add('is-todo');
            input.setAttribute('title', '「' + row.color + '」不在色库里，会算进总账但不会进四个色系；点一下从列表里选一个');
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

  /* ---------------- 清空后的撤销 ---------------- */
  var undoTimer = null;
  var lastUndoFiles = null;

  function showUndo(text) {
    var bar = $('#undoBar');
    if (!bar) return;
    var t = $('#undoText');
    if (t) t.textContent = text;
    bar.hidden = false;
    document.body.classList.add('has-undo');
    clearTimeout(undoTimer);
    undoTimer = setTimeout(clearUndo, 20000);
  }

  function clearUndo() {
    clearTimeout(undoTimer);
    var bar = $('#undoBar');
    if (bar) bar.hidden = true;
    document.body.classList.remove('has-undo');
    try { sessionStorage.removeItem(UNDO_KEY); } catch (e) { /* 忽略 */ }
  }

  function restoreUndo() {
    var raw = null;
    try { raw = sessionStorage.getItem(UNDO_KEY); } catch (e) { /* 忽略 */ }
    if (!raw) return false;
    var snap = null;
    try { snap = JSON.parse(raw); } catch (e) { return false; }
    if (!snap || !Array.isArray(snap.accounts)) return false;

    state.accounts.forEach(function (a, i) {
      var src = snap.accounts[i];
      if (!src) return;
      if (src.name) a.name = withSuffix(src.name, a.platform || src.platform);
      if (Array.isArray(src.rows)) {
        a.rows = src.rows.map(function (r) {
          return {
            color: r.color, grade: r.grade, qty: clampNum(r.qty),
            pos: typeof r.pos === 'number' ? r.pos : null,
            h: typeof r.h === 'number' ? r.h : null
          };
        });
      }
    });

    /* 图片还在内存里：恢复引用并补回缩略图地址 */
    if (lastUndoFiles) {
      state.files = lastUndoFiles.slice();
      state.files.forEach(function (f, i) {
        if (f && !thumbUrls[i]) thumbUrls[i] = URL.createObjectURL(f);
      });
    }
    if (Array.isArray(snap.shots)) {
      snap.shots.forEach(function (m, i) {
        if (m && typeof m.ts === 'number') state.shotMeta[i] = { name: m.name || '', ts: m.ts };
      });
    }

    var nameInputs = $$('.slot__name', slotsEl);
    nameInputs.forEach(function (input, i) { input.value = state.accounts[i].name; });

    save();
    recompute();
    notice('');
    return true;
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
            /* 送货单底部自带合计：读出来的总和跟它对不上时，差额已经补到最可疑的一行，
               这里说清楚补到哪一行，人去核那一行就行 */
            if (res.declared) {
              var got2 = sumOf(state.accounts[idx].rows);
              if (res.reconciled) {
                checks.push(name + '：逐行读出来 ' + res.reconciled.before + ' 扎，送货单写 ' +
                  res.declared + ' 扎，差 ' + Math.abs(res.reconciled.delta) + ' 扎，已补到第 ' +
                  res.reconciled.row + ' 行（标黄，核一下那行）');
              } else if (got2 !== res.declared) {
                checks.push(name + '：识别 ' + got2 + ' 扎，送货单写 ' + res.declared + ' 扎，差 ' +
                  Math.abs(got2 - res.declared) + ' 扎，可能漏行或数量读错');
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

      /* 识别完停在总览上：先看各色系有多少扎，想核对细节再往下滚到明细 */
      var card = $('#kpis');
      if (card && !$('#report').hidden) {
        setTimeout(function () {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }, 260);
      }

      var msgs = [];
      if (failed.length) {
        msgs.push('没能识别出数据：' + failed.join('、') + '。可以换一张更清晰、只保留列表区域的截图再试。');
      }
      if (pending.length) {
        msgs.push(pending.join('、') + ' 有格子标成了黄色：这几格的字形机器没完全看清，数字可能不准，点进去核一下就能定稿。');
      }
      if (checks.length) {
        msgs.push(checks.join('；') + '。');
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

    /* 清空：第一下只是「上膛」，3 秒内再点一次才真清；清完给 20 秒撤销 */
    var resetArm = null;
    $('#btnReset').addEventListener('click', function () {
      var btn = $('#btnReset');
      if (!resetArm) {
        btn.classList.add('is-danger');
        btn.textContent = '再点一次清空';
        resetArm = setTimeout(function () {
          resetArm = null;
          btn.classList.remove('is-danger');
          btn.textContent = '清空';
        }, 3000);
        return;
      }
      clearTimeout(resetArm);
      resetArm = null;
      btn.classList.remove('is-danger');
      btn.textContent = '清空';

      /* 清空前把当前明细整份存进 sessionStorage，撤销时原样放回。
         先收掉上一次的撤销条（它会删掉旧快照），再写这次的快照 */
      clearUndo();
      var snapshot = {
        total: currentAgg ? currentAgg.total : 0,
        shots: state.shotMeta.map(function (m) { return m ? { name: m.name, ts: m.ts } : null; }),
        accounts: state.accounts.map(function (a) {
          return { name: a.name, platform: a.platform, rows: a.rows.map(function (r) { return { color: r.color, grade: r.grade, qty: r.qty, pos: r.pos, h: r.h }; }) };
        })
      };
      try { sessionStorage.setItem(UNDO_KEY, JSON.stringify(snapshot)); } catch (e) { /* 忽略 */ }
      /* 图片本身留在内存里，撤销时连缩略图和原图对照一起回来 */
      lastUndoFiles = state.files.slice();

      initState();
      try { localStorage.removeItem(STORE_KEY); } catch (e) {}
      buildSlots();
      notice('');
      progressEl.hidden = true;
      /* 按「空数据」重算一遍：上传区会摊开成可上传状态，状态条和总览都归零，
         不会留着「0 个账号 · 合计 536 扎」这种自相矛盾的旧数 */
      currentAgg = SaleParse.aggregate(state.accounts);
      renderAll();
      var runBtn = $('#btnRun');
      runBtn.textContent = '开始识别并汇总';
      showUndo('已清空 ' + fmt(snapshot.total) + ' 扎 · 20 秒内可撤销');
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

    var undoBtn = $('#btnUndo');
    if (undoBtn) {
      undoBtn.addEventListener('click', function () {
        var ok = restoreUndo();
        clearUndo();
        if (!ok) notice('没有可撤销的清空记录。');
      });
    }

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

  /* ---------------- 旧版横屏设置清理 ----------------
     数据页现在是竖屏版式，横屏遮罩与「选图自动全屏」都已移除；
     只把老浏览器里残留的几个开关清掉，免得下次换设备还带着旧行为 */
  function cleanupLegacyLandscape() {
    try {
      localStorage.removeItem('hs-auto-landscape');
      localStorage.removeItem('hs-rotate-off');
      sessionStorage.removeItem('hs-want-landscape');
    } catch (e) { /* 忽略 */ }
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    initState();
    cleanupLegacyLandscape();

    var restored = restore();
    buildSlots();
    bind();

    if (restored) {
      /* 刷新回来先落在「有数据的第一个账号」上，别停在一个空白账号里 */
      if (!state.accounts[state.activeTab] || !state.accounts[state.activeTab].rows.length) {
        for (var ai = 0; ai < state.accounts.length; ai++) {
          if (state.accounts[ai].rows.length) { state.activeTab = ai; break; }
        }
      }
      var nameInputs = $$('.slot__name', slotsEl);
      nameInputs.forEach(function (input, i) { input.value = state.accounts[i].name; });
      recompute();
      notice('已恢复上次的数据（原图也在），可以直接对着改；要换图就重新上传。');
    } else {
      currentAgg = SaleParse.aggregate(state.accounts);
      renderKpis();
      renderTotalTable(currentAgg);
      syncUploadMini();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
