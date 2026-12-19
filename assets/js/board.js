/* ============================================================
   board.js — 数据页交互：上传、识别、汇总、编辑
   ============================================================ */
(function () {
  'use strict';

  var ACCOUNT_COUNT = 4;
  var STORE_KEY = 'hydrangea-sales-v1';

  var state = {
    accounts: [],
    files: [],
    activeTab: 0,
    sort: 'qty'
  };

  /* ---------------- 基础工具 ---------------- */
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

  function initState() {
    state.accounts = [];
    for (var i = 0; i < ACCOUNT_COUNT; i++) {
      state.accounts.push({ id: i, name: '账号' + ['一', '二', '三', '四'][i], rows: [] });
    }
    state.files = [null, null, null, null];
    state.activeTab = 0;
  }

  /* ---------------- 本地存储 ---------------- */
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        var payload = {
          accounts: state.accounts.map(function (a) {
            return { id: a.id, name: a.name, rows: a.rows };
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
        if (a.name) state.accounts[i].name = a.name;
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
  var thumbUrls = [null, null, null, null];

  function buildSlots() {
    slotsEl.innerHTML = '';
    state.accounts.forEach(function (acc, i) {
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

      slotsEl.appendChild(wrap);
    });
    bindSlotEvents();
    state.accounts.forEach(function (a, i) { updateSlot(i); });
  }

  function bindSlotEvents() {
    $$('.slot', slotsEl).forEach(function (wrap) {
      var i = Number(wrap.dataset.i);

      var nameInput = $('[data-role="name"]', wrap);
      nameInput.addEventListener('input', function () {
        state.accounts[i].name = nameInput.value.trim() || ('账号' + (i + 1));
        save();
        renderTabs();
        renderTotalTable(currentAgg);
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
    renderGradeBars();
    renderColorBars();
    renderMatrix();
    renderTotalTable(currentAgg);
    renderTabs();
    renderRefShot();
    renderAccountTable();
    $('#report').hidden = !(currentAgg && currentAgg.total > 0);
    $('#btnExport').hidden = !(currentAgg && currentAgg.total > 0);
    state.accounts.forEach(function (a, i) { updateSlot(i); });
  }

  /* ---------------- KPI ---------------- */
  function renderKpis() {
    var agg = currentAgg || SaleParse.aggregate(state.accounts);
    var top = agg.top;
    var cards = [
      { label: 'TOTAL / 总销量', value: fmt(agg.total), unit: '扎', sub: agg.activeAccounts + ' 个账号合计' },
      { label: 'KINDS / 品种数', value: fmt(agg.kinds), unit: '款', sub: '颜色 × 等级组合' },
      { label: 'ACCOUNTS / 账号', value: fmt(agg.activeAccounts), unit: '/ 4', sub: '已纳入统计' },
      {
        label: 'TOP / 最高单品',
        value: top ? fmt(top.qty) : '0',
        unit: '扎',
        sub: top ? (top.color + ' · ' + top.grade + '级') : '暂无数据'
      }
    ];

    $('#kpis').innerHTML = cards.map(function (c) {
      return '<div class="kpi">' +
        '<div class="kpi__label">' + esc(c.label) + '</div>' +
        '<div class="kpi__value">' + esc(c.value) + '<small>' + esc(c.unit) + '</small></div>' +
        '<div class="kpi__sub">' + esc(c.sub) + '</div>' +
      '</div>';
    }).join('');
  }

  /* ---------------- 条形图 ---------------- */
  function renderBars(containerId, items, badgeId, total) {
    var box = $('#' + containerId);
    var badge = $('#' + badgeId);
    if (badge) badge.textContent = '合计 ' + fmt(total) + ' 扎';
    if (!items.length) {
      box.innerHTML = '<p class="muted">暂无数据</p>';
      return;
    }
    var max = items[0].qty || 1;
    box.innerHTML = items.map(function (it) {
      var pct = Math.max(2, Math.round(it.qty / max * 100));
      var cls = it.grade ? ('g-' + it.grade.toLowerCase()) : '';
      return '<div class="bar-row">' +
        '<div class="bar-row__label">' + esc(it.label) + '</div>' +
        '<div class="bar-row__track"><div class="bar-row__fill ' + cls + '" style="width:' + pct + '%"></div></div>' +
        '<div class="bar-row__value">' + fmt(it.qty) + '</div>' +
      '</div>';
    }).join('');
  }

  function renderGradeBars() {
    var agg = currentAgg || SaleParse.aggregate(state.accounts);
    var items = agg.grades.filter(function (g) { return g.qty > 0; }).map(function (g) {
      return { label: g.grade + ' 级', grade: g.grade, qty: g.qty };
    });
    items.sort(function (a, b) { return b.qty - a.qty; });
    renderBars('gradeBars', items, 'gradeTotalBadge', agg.total);
  }

  function renderColorBars() {
    var agg = currentAgg || SaleParse.aggregate(state.accounts);
    var items = agg.colors.slice(0, 12).map(function (c) {
      return { label: c.color, qty: c.qty };
    });
    renderBars('colorBars', items, 'colorTotalBadge', agg.total);
  }

  /* ---------------- 矩阵表 ---------------- */
  function renderMatrix() {
    var agg = currentAgg || SaleParse.aggregate(state.accounts);
    var table = $('#matrixTable');
    var grades = ['A', 'B', 'C'];

    if (!agg.items.length) {
      table.innerHTML = '<tbody><tr><td>暂无数据</td></tr></tbody>';
      return;
    }

    var map = {};
    agg.items.forEach(function (it) {
      if (!map[it.color]) map[it.color] = { A: 0, B: 0, C: 0, total: 0 };
      map[it.color][it.grade] = it.qty;
      map[it.color].total += it.qty;
    });

    var colors = Object.keys(map).sort(function (a, b) { return map[b].total - map[a].total; });

    var html = '<thead><tr><th>颜色</th>' +
      grades.map(function (g) { return '<th>' + g + ' 级</th>'; }).join('') +
      '<th>小计</th></tr></thead><tbody>';

    colors.forEach(function (c) {
      var row = map[c];
      var max = Math.max(row.A, row.B, row.C);
      html += '<tr><td class="rowhead">' + esc(c) + '</td>';
      grades.forEach(function (g) {
        var v = row[g];
        html += '<td class="' + (v === 0 ? 'zero' : (v === max ? 'hi' : '')) + '">' + (v ? fmt(v) : '–') + '</td>';
      });
      html += '<td class="sum">' + fmt(row.total) + '</td></tr>';
    });

    var gradeTotals = { A: 0, B: 0, C: 0 };
    colors.forEach(function (c) { grades.forEach(function (g) { gradeTotals[g] += map[c][g]; }); });

    html += '</tbody><tfoot><tr><td>合计</td>' +
      grades.map(function (g) { return '<td>' + fmt(gradeTotals[g]) + '</td>'; }).join('') +
      '<td>' + fmt(agg.total) + '</td></tr></tfoot>';

    table.innerHTML = html;
  }

  /* ---------------- 总榜 ---------------- */
  function renderTotalTable(agg) {
    if (!agg) return;
    var table = $('#totalTable');
    var activeAccounts = state.accounts.filter(function (a) { return a.rows.length > 0; });

    if (!agg.items.length) {
      table.innerHTML = '<tbody><tr><td class="muted" style="padding:16px">还没有数据，先上传截图或载入示例。</td></tr></tbody>';
      return;
    }

    var items = agg.items.slice();
    if (state.sort === 'grade') {
      items.sort(function (a, b) {
        return a.grade === b.grade ? b.qty - a.qty : a.grade.localeCompare(b.grade);
      });
    } else if (state.sort === 'color') {
      items.sort(function (a, b) {
        return a.color === b.color ? a.grade.localeCompare(b.grade) : a.color.localeCompare(b.color, 'zh');
      });
    }

    var html = '<thead><tr><th>品种 · 等级</th>' +
      activeAccounts.map(function (a) { return '<th>' + esc(a.name) + '</th>'; }).join('') +
      '<th>合计</th></tr></thead><tbody>';

    items.forEach(function (it, idx) {
      html += '<tr><td class="name"><span class="rank">' + (state.sort === 'qty' ? (idx + 1) : '·') + '</span>' +
        '<span class="grade-tag ' + it.grade.toLowerCase() + '">' + it.grade + '</span>' +
        esc(it.color) + '</td>';
      activeAccounts.forEach(function (a) {
        var v = it.per[a.id] || 0;
        html += '<td class="' + (v ? '' : 'zero') + '">' + (v ? fmt(v) : '–') + '</td>';
      });
      html += '<td class="sum">' + fmt(it.qty) + '</td></tr>';
    });

    html += '</tbody><tfoot><tr><td>合计</td>' +
      activeAccounts.map(function (a) { return '<td>' + fmt(a.sum || 0) + '</td>'; }).join('') +
      '<td>' + fmt(agg.total) + '</td></tr></tfoot>';

    table.innerHTML = html;
  }

  /* ---------------- 选项卡 ---------------- */
  function renderTabs() {
    var box = $('#tabs');
    box.innerHTML = state.accounts.map(function (a, i) {
      return '<button type="button" class="tab' + (i === state.activeTab ? ' is-on' : '') + '" data-tab="' + i + '">' +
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

  /* 明细表上方的「原图对照」：当前账号的截图缩略，点一下看大图 */
  function renderRefShot() {
    var box = $('#refShot');
    var img = $('#refShotImg');
    var btn = $('#refShotBtn');
    if (!box || !img) return;
    var file = state.files[state.activeTab];
    if (!file) { box.hidden = true; img.removeAttribute('src'); return; }
    if (img.dataset.for === file.name + file.size) { box.hidden = false; return; }
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    var url = URL.createObjectURL(file);
    img.src = url;
    img.dataset.url = url;
    img.dataset.for = file.name + file.size;
    box.hidden = false;
    if (btn) {
      btn.onclick = function () { openLightbox(url); };
    }
  }

  /* 大图查看层：手机上比开新标签页稳，也不丢页面状态 */
  function openLightbox(url) {
    var lb = $('#lightbox');
    var img = $('#lightboxImg');
    if (!lb || !img) { window.open(url, '_blank'); return; }
    img.src = url;
    lb.hidden = false;
    lb.scrollTop = 0;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    var lb = $('#lightbox');
    if (!lb || lb.hidden) return;
    lb.hidden = true;
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }

  /* ---------------- 分账号明细 ---------------- */
  function renderAccountTable() {
    var acc = state.accounts[state.activeTab];
    var table = $('#accountTable');
    if (!acc) return;

    var rows = acc.rows.slice().sort(function (a, b) { return (b.qty || 0) - (a.qty || 0); });

    var html = '<datalist id="colorList">' + SaleParse.COLORS.map(function (c) {
      return '<option value="' + c + '"></option>';
    }).join('') + '</datalist>';
    html += '<thead><tr><th>品种</th><th style="width:74px">等级</th><th style="width:90px">数量(扎)</th><th style="width:38px"></th></tr></thead><tbody>';

    if (!rows.length) {
      html += '<tr><td colspan="4" class="muted" style="padding:16px;text-align:center">「' + esc(acc.name) + '」还没有数据</td></tr>';
    } else {
      rows.forEach(function (r) {
        var idx = acc.rows.indexOf(r);
        html += '<tr>' +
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

    html += '</tbody><tfoot><tr><td colspan="2">小计</td><td>' + fmt(sumOf(acc.rows)) + '</td><td></td></tr></tfoot>';
    table.innerHTML = html;

    bindAccountEvents(acc);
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
        renderGradeBars();
        renderColorBars();
        renderMatrix();
        renderTotalTable(currentAgg);
        var foot = $('#accountTable tfoot td:nth-child(2)');
        if (foot) foot.textContent = fmt(sumOf(acc.rows));
        updateSlot(acc.id);
      };
      input.addEventListener('change', handler);
      if (input.tagName === 'INPUT' && input.dataset.field === 'qty') {
        input.addEventListener('input', handler);
      }
    });

    $$('#accountTable [data-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.dataset.del);
        acc.rows.splice(idx, 1);
        save();
        recompute();
      });
    });
  }

  /* ---------------- 进度 ---------------- */
  var progressEl = $('#progress');
  var progressFill = $('#progressFill');
  var progressText = $('#progressText');

  function showProgress(text, pct) {
    progressEl.hidden = false;
    progressText.textContent = text;
    progressFill.style.width = Math.round(pct * 100) + '%';
  }
  function hideProgress() {
    setTimeout(function () { progressEl.hidden = true; }, 900);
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
    var seq = Promise.resolve();

    jobs.forEach(function (idx, order) {
      seq = seq.then(function () {
        var name = state.accounts[idx].name;
        showProgress('正在识别「' + name + '」（' + (order + 1) + '/' + jobs.length + '）…', order / jobs.length);

        return OCR.recognize(state.files[idx], function (p) {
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
                unresolved: !!r.unresolved
              };
            });
            var todo = res.rows.filter(function (r) { return r.unresolved; }).length;
            if (todo) pending.push(name + ' ' + todo + ' 行');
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
      showProgress('识别完成', 1);
      hideProgress();
      running = false;
      btn.disabled = false;
      btn.textContent = '重新识别';

      var msgs = [];
      if (failed.length) {
        msgs.push('没能识别出数据：' + failed.join('、') + '。可以换一张更清晰、只保留列表区域的截图再试。');
      }
      if (pending.length) {
        msgs.push(pending.join('、') + ' 有格子标成了黄色：那是机器没把握的数字（可能填了估值），点进去核对一下就能定稿。');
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
    lines.push('品种,等级,' + active.map(function (a) { return a.name; }).join(',') + ',合计');
    agg.items.forEach(function (it) {
      lines.push([
        it.color, it.grade,
        active.map(function (a) { return it.per[a.id] || 0; }).join(','),
        it.qty
      ].join(','));
    });
    lines.push('合计,,' + active.map(function (a) { return a.sum || 0; }).join(',') + ',' + agg.total);
    lines.push('');
    lines.push('账号,颜色,等级,数量(扎)');
    state.accounts.forEach(function (a) {
      a.rows.forEach(function (r) {
        lines.push([a.name, r.color, r.grade, r.qty].join(','));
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
        state.accounts[i].name = src.name;
        state.accounts[i].rows = src.rows.map(function (r) {
          return { color: r.color, grade: r.grade, qty: r.qty };
        });
        clearSlot(i);
      });
      var nameInputs = $$('.slot__name', slotsEl);
      nameInputs.forEach(function (input, i) { input.value = state.accounts[i].name; });
      save();
      recompute();
      notice('已载入示例数据（来自四张截图）。真实使用请点各账号框上传自己的截图。');
    });

    $('#btnReset').addEventListener('click', function () {
      initState();
      try { localStorage.removeItem(STORE_KEY); } catch (e) {}
      buildSlots();
      notice('');
      $('#report').hidden = true;
      $('#btnExport').hidden = true;
      progressEl.hidden = true;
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

    var lb = $('#lightbox');
    if (lb) {
      lb.addEventListener('click', function (e) {
        if (e.target === lb || e.target.id === 'lightboxClose') closeLightbox();
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') closeLightbox();
      });
    }

    $$('#sortSeg .seg__btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        $$('#sortSeg .seg__btn').forEach(function (b) { b.classList.remove('is-on'); });
        btn.classList.add('is-on');
        state.sort = btn.dataset.sort;
        renderTotalTable(currentAgg);
      });
    });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    initState();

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
