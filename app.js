/* C4D 2023 + Octane 2022 闯关路线 —— 状态 / 路由 / 渲染
   进度存在浏览器 localStorage（键 c4d-oc-quest-v1），刷新、关掉再开都不会丢。 */
(function () {
  'use strict';

  var Q = window.QUEST;
  var view = document.getElementById('view');
  if (!Q) {
    view.innerHTML = '<div class="empty">data.js 没加载到，确认它和 index.html 在同一个文件夹里。</div>';
    return;
  }

  var STORE = 'c4d-oc-quest-v1';
  var XP_TASK = Q.meta.xpPerTask;
  var XP_GATE = Q.meta.xpPerGate;
  var XP_REVIEW = Q.meta.xpPerReview;

  /* ───────── 索引 ───────── */
  var taskById = {}, taskByNo = {}, stageById = {}, weekByNo = {};
  Q.tasks.forEach(function (t) { taskById[t.id] = t; taskByNo[t.no] = t; });
  Q.stages.forEach(function (s) { stageById[s.id] = s; });
  Q.weeks.forEach(function (w) { weekByNo[w.no] = w; });

  /* ───────── 状态 ───────── */
  function blank() {
    return { v: 1, done: {}, reviews: {}, ach: {}, view: 'today', week: 1, updatedAt: 0 };
  }
  function load() {
    var s = blank();
    try {
      var raw = window.localStorage.getItem(STORE);
      if (!raw) return s;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return s;
      if (o.done && typeof o.done === 'object') s.done = o.done;
      if (o.reviews && typeof o.reviews === 'object') s.reviews = o.reviews;
      if (o.ach && typeof o.ach === 'object') s.ach = o.ach;
      if (typeof o.view === 'string') s.view = o.view;
      if (typeof o.week === 'number') s.week = o.week;
      if (typeof o.updatedAt === 'number') s.updatedAt = o.updatedAt;
    } catch (e) { /* 存档坏了就当新档 */ }
    return s;
  }
  function save() {
    state.updatedAt = Date.now();
    try {
      window.localStorage.setItem(STORE, JSON.stringify(state));
      if (window.QS) window.QS.onSave(state);
    } catch (e) {
      if (window.QS) window.QS.onSaveFail(e);
    }
  }

  var state = load();
  var drafts = {};      // 没点「存复盘」的输入，别被重绘冲掉
  var resetArmed = false;

  /* ───────── 计算 ───────── */
  function isDone(id) { return !!state.done[id]; }

  function doneCount() {
    var n = 0;
    for (var i = 0; i < Q.tasks.length; i++) if (isDone(Q.tasks[i].id)) n++;
    return n;
  }
  function reviewCount() {
    var n = 0;
    for (var i = 0; i < Q.weeks.length; i++) {
      if (String(state.reviews[Q.weeks[i].no] || '').trim().length > 0) n++;
    }
    return n;
  }
  function xp() {
    var n = 0;
    for (var i = 0; i < Q.tasks.length; i++) {
      var t = Q.tasks[i];
      if (!isDone(t.id)) continue;
      n += XP_TASK;
      if (t.gate) n += XP_GATE;
    }
    return n + reviewCount() * XP_REVIEW;
  }
  function levelOf(x) {
    var cur = Q.levels[0];
    for (var i = 0; i < Q.levels.length; i++) if (x >= Q.levels[i].xp) cur = Q.levels[i];
    return cur;
  }
  function nextLevel(x) {
    for (var i = 0; i < Q.levels.length; i++) if (Q.levels[i].xp > x) return Q.levels[i];
    return null;
  }
  function currentTask() {
    for (var i = 0; i < Q.tasks.length; i++) if (!isDone(Q.tasks[i].id)) return Q.tasks[i];
    return null;
  }
  function weekProgress(no) {
    var w = weekByNo[no], d = 0;
    if (!w) return { done: 0, total: 0 };
    for (var i = 0; i < w.tasks.length; i++) if (isDone(w.tasks[i])) d++;
    return { done: d, total: w.tasks.length };
  }
  function stageProgress(id) {
    var s = stageById[id], d = 0;
    if (!s) return { done: 0, total: 0 };
    for (var i = 0; i < s.taskIds.length; i++) if (isDone(s.taskIds[i])) d++;
    return { done: d, total: s.count };
  }
  function studiedHours() {
    var m = 0;
    for (var i = 0; i < Q.tasks.length; i++) if (isDone(Q.tasks[i].id)) m += Q.tasks[i].estMin;
    return m / 60;
  }
  function weekTotals(no) {
    var w = weekByNo[no], sec = 0, min = 0;
    if (!w) return { videoMin: 0, estMin: 0 };
    for (var i = 0; i < w.tasks.length; i++) {
      var t = taskById[w.tasks[i]];
      sec += t.videoSec || 0;
      min += t.estMin || 0;
    }
    return { videoMin: Math.round(sec / 60), estMin: min };
  }

  function achPass(a) {
    var t = a.test, i;
    switch (t.type) {
      case 'count': return doneCount() >= t.n;
      case 'range':
        for (i = t.from; i <= t.to; i++) if (!taskByNo[i] || !isDone(taskByNo[i].id)) return false;
        return true;
      case 'task': return !!taskByNo[t.no] && isDone(taskByNo[t.no].id);
      case 'stage': { var p = stageProgress(t.stage); return p.total > 0 && p.done >= p.total; }
      case 'all': return doneCount() >= Q.tasks.length;
      case 'reviews': return reviewCount() >= t.n;
      case 'level': return levelOf(xp()).lv >= t.n;
    }
    return false;
  }
  function achUnlocked() {
    var n = 0;
    for (var i = 0; i < Q.achievements.length; i++) if (achPass(Q.achievements[i])) n++;
    return n;
  }

  /* ───────── 小工具 ───────── */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function minLabel(sec) {
    var m = Math.round(sec / 60);
    if (m < 60) return m + ' 分钟';
    var h = Math.floor(m / 60), r = m % 60;
    return h + ' 小时' + (r ? ' ' + r + ' 分' : '');
  }
  function pct(a, b) { return b > 0 ? Math.round(a / b * 100) : 0; }

  /* ───────── 提示条 ───────── */
  var toasts = document.getElementById('toasts');
  function toast(title, body, isAch) {
    var el = document.createElement('div');
    // 注意：修饰类不能叫 ach —— 成就墙卡片的 .ach 是 grid 布局，会把提示条排成两列
    el.className = 'toast' + (isAch ? ' toast-ach' : '');
    el.innerHTML = '<b>' + esc(title) + '</b>' + esc(body || '');
    toasts.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 4200);
  }

  /* ───────── 顶栏 ───────── */
  var TABS = [
    { id: 'today', label: '今日' },
    { id: 'map', label: '地图' },
    { id: 'ach', label: '成就' },
    { id: 'res', label: '资料' }
  ];
  function tabOn(id) { return state.view === id || (state.view === 'week' && id === 'map'); }
  function renderTabs() {
    var html = '';
    TABS.forEach(function (t) {
      html += '<button class="tab' + (tabOn(t.id) ? ' on' : '') + '" data-tab="' + t.id + '">' + t.label + '</button>';
    });
    document.getElementById('tabsTop').innerHTML = html;
    document.getElementById('tabsBottom').innerHTML = html;
  }
  function renderHero() {
    var x = xp(), lv = levelOf(x), nx = nextLevel(x);
    var p = nx ? pct(x - lv.xp, nx.xp - lv.xp) : 100;
    document.getElementById('hero').innerHTML =
      '<div class="lv-badge">' +
        '<div class="lv-num">' + lv.lv + '</div>' +
        '<div class="lv-meta">' +
          '<div class="lv-name">' + esc(lv.name) + '</div>' +
          '<div class="lv-xp">' + x + ' XP · ' + (nx ? '还差 ' + (nx.xp - x) + ' XP 升 ' + nx.lv + ' 级' : '已满级') + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="xp">' +
        '<div class="xp-top"><span>等级 ' + lv.lv + ' / ' + Q.levels.length + '</span><b>' + p + '%</b></div>' +
        '<div class="bar"><i style="width:' + p + '%"></i></div>' +
      '</div>' +
      '<div class="totals">' +
        '<div class="big">' + doneCount() + ' / ' + Q.tasks.length + ' 关</div>' +
        '<div class="small">已学 ' + studiedHours().toFixed(1) + ' 小时 · 复盘 ' + reviewCount() + ' 次</div>' +
      '</div>';
  }

  /* ───────── 任务卡 ───────── */
  function taskChips(t) {
    var h = '';
    if (t.kind === 'video') {
      h += '<span class="chip"><b>' + esc(t.pagesLabel) + '</b></span>';
      h += '<span class="chip"><b>视频</b> ' + minLabel(t.videoSec) + '</span>';
      h += '<span class="chip cyan"><b>' + t.speed + '×</b> 看 ' + t.watchMin + ' 分钟</span>';
    } else {
      h += '<span class="chip violet"><b>纯动手</b> 不看视频</span>';
    }
    h += '<span class="chip amber"><b>预计</b> ' + t.estMin + ' 分钟</span>';
    if (t.gate) h += '<span class="chip red"><b>检查点</b> 过关 +' + XP_GATE + ' XP</span>';
    return h;
  }
  function renderTask(t, isCurrent) {
    var d = isDone(t.id);
    var cls = 'task' + (d ? ' done' : '') + (t.gate ? ' gate' : '') + (isCurrent ? ' current' : '');
    return '<div class="' + cls + '">' +
      '<button class="check' + (d ? ' on' : '') + '" data-toggle="' + t.id + '" aria-label="第 ' + t.no + ' 关完成没">' + (d ? '✓' : '') + '</button>' +
      '<div class="task-body">' +
        '<div class="task-head"><span class="task-no">第 ' + t.no + ' 关</span><span class="task-title">' + esc(t.title) + '</span></div>' +
        '<div class="task-action">' + esc(t.action) + '</div>' +
        '<div class="task-meta">' + taskChips(t) +
          (t.url ? '<a class="task-link" href="' + esc(t.url) + '" target="_blank" rel="noopener">打开教程 ↗</a>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }
  function renderReview(no) {
    var w = weekByNo[no];
    var txt = drafts[no] !== undefined ? drafts[no] : (state.reviews[no] || '');
    var saved = String(state.reviews[no] || '').trim().length > 0;
    return '<div class="card review">' +
      '<h3>第 ' + no + ' 周复盘</h3>' +
      '<p>写三句就够：这一周学会了什么、哪里没跟上、下周先补哪一块。存一次 +' + XP_REVIEW + ' XP。</p>' +
      '<textarea data-review="' + no + '" placeholder="第 ' + no + ' 周「' + esc(w.title) + '」—— 学会了…／还没弄懂…／下周先补…">' + esc(txt) + '</textarea>' +
      '<div class="review-row">' +
        '<span class="review-state">' + (saved ? '已存 · 累计复盘 ' + reviewCount() + ' 次' : '还没存') + '</span>' +
        '<button class="btn small primary" data-save-review="' + no + '">存复盘</button>' +
      '</div>' +
    '</div>';
  }
  function renderWeekBlock(no) {
    var w = weekByNo[no];
    var wp = weekProgress(no);
    var cur = currentTask();
    var html = '<div class="section-head"><h2>第 ' + w.no + ' 周 · ' + esc(w.title) + '</h2>' +
      '<span>已过 ' + wp.done + ' / ' + wp.total + ' 关</span></div><div class="tasklist">';
    for (var i = 0; i < w.tasks.length; i++) {
      var t = taskById[w.tasks[i]];
      html += renderTask(t, !!cur && cur.id === t.id);
    }
    return html + '</div>' + renderReview(no);
  }

  /* ───────── 视图：今日 ───────── */
  function viewToday() {
    var t = currentTask();
    var html = '';
    if (!t) {
      html += '<section class="today">' +
        '<div class="today-top"><span class="today-kicker">全部通关</span></div>' +
        '<h2>79 关打完了，去接单吧</h2>' +
        '<div class="action">三张图都出了，工程也存好了。回头看地图上哪一周最吃力，就拿那一周再练一遍；想换方向就回资料页挑新的教程。</div>' +
        '<div class="actions-row">' +
          '<button class="btn primary" data-go="ach">看成就</button>' +
          '<button class="btn" data-go="map">回地图</button>' +
        '</div></section>';
      return html;
    }
    var w = weekByNo[t.week];
    var s = stageById[t.stage];
    var wp = weekProgress(t.week);

    if (doneCount() === 0) {
      html += '<div class="card" style="margin-bottom:14px">' +
        '<h3 style="font-size:15px;font-weight:700;margin-bottom:6px">怎么玩</h3>' +
        '<p style="font-size:13.5px;color:var(--dim)">每天只干一件事：看下面这一关 → 跟着做一遍 → 回来点「完成这一关」拿 XP。攒够 XP 就升级，每周写一次复盘。13 周后你能自己出三张电商图。</p>' +
      '</div>';
    }

    html += '<section class="today">' +
      '<div class="today-top">' +
        '<span class="today-kicker">今天就打这一关 · 第 ' + w.no + ' 周第 ' + t.day + ' 天</span>' +
        '<span class="chip violet"><b>第 ' + s.no + ' 大关</b> ' + esc(s.name) + '</span>' +
      '</div>' +
      '<h2>' + esc(t.title) + '</h2>' +
      '<div class="chips" style="margin-bottom:12px">' + taskChips(t) + '</div>' +
      '<div class="action">' + esc(t.action) + '</div>' +
      '<div class="actions-row">' +
        '<button class="btn primary" data-toggle="' + t.id + '">完成这一关 +' + (XP_TASK + (t.gate ? XP_GATE : 0)) + ' XP</button>' +
        (t.url ? '<a class="btn" href="' + esc(t.url) + '" target="_blank" rel="noopener">打开教程 ↗</a>' : '') +
        '<button class="btn ghost" data-week="' + w.no + '">本周还有 ' + (wp.total - wp.done) + ' 关</button>' +
      '</div>' +
      '<div class="rhythm">' + rhythm(t) + '</div>' +
      '<div class="dots" style="margin-top:14px">' + dots(w) + '</div>' +
    '</section>';

    return html + renderWeekBlock(t.week);
  }
  function rhythm(t) {
    if (t.kind === 'video') {
      return '<div><b>先看</b><span>' + esc(t.pagesLabel) + ' 共 ' + minLabel(t.videoSec) + '，' + t.speed + '× 约 ' + t.watchMin + ' 分钟</span></div>' +
        '<div><b>再动手</b><span>跟着做一遍，约 15 分钟</span></div>' +
        '<div><b>今天合计</b><span>约 ' + t.estMin + ' 分钟</span></div>';
    }
    return '<div><b>今天任务</b><span>纯动手，不看视频，约 ' + t.estMin + ' 分钟</span></div>' +
      '<div><b>卡住了</b><span>回去翻上一关的视频，或到「资料」页查官方文档</span></div>' +
      '<div><b>做完</b><span>点「完成这一关」打卡</span></div>';
  }
  function dots(w) {
    var cur = currentTask();
    var h = '';
    for (var i = 0; i < w.tasks.length; i++) {
      var id = w.tasks[i];
      var c = 'dot' + (isDone(id) ? ' on' : '') + (cur && cur.id === id ? ' now' : '');
      h += '<span class="' + c + '"></span>';
    }
    return h;
  }

  /* ───────── 视图：地图 ───────── */
  function viewMap() {
    var cur = currentTask();
    var curWeek = cur ? cur.week : Q.weeks[Q.weeks.length - 1].no;
    var html = '<div class="section-head"><h2>闯关地图</h2>' +
      '<span>' + Q.meta.totalStages + ' 大关 · ' + Q.meta.totalWeeks + ' 周 · ' + Q.meta.totalTasks + ' 关 · 点开任意一周看任务</span></div>';
    Q.stages.forEach(function (s) {
      var sp = stageProgress(s.id);
      html += '<section class="stage"><div class="stage-head"><div>' +
        '<div class="stage-no">第 ' + s.no + ' 大关 · ' + s.weeks.length + ' 周 · ' + s.count + ' 关</div>' +
        '<div class="stage-title">' + esc(s.name) + '</div>' +
        '<div class="stage-sub">' + esc(s.sub) + '</div>' +
      '</div><div class="stage-prog">' +
        '<div class="big">' + sp.done + ' / ' + sp.total + '</div>' +
        '<div class="small">视频 ' + minLabel(s.videoSec) + '</div>' +
        '<div class="bar violet" style="margin-top:8px"><i style="width:' + pct(sp.done, sp.total) + '%"></i></div>' +
      '</div></div>';
      html += '<div class="gate-box"><h4>过关标准</h4><ol>';
      s.gate.forEach(function (g) { html += '<li>' + esc(g) + '</li>'; });
      html += '</ol></div><div class="week-grid">';
      s.weeks.forEach(function (wn) {
        var w = weekByNo[wn];
        var wp = weekProgress(wn);
        var cls = 'week' + (wp.done === wp.total ? ' done' : '') + (wn === curWeek ? ' current' : '');
        html += '<button class="' + cls + '" data-week="' + wn + '">' +
          '<div class="week-top"><span class="week-no">第 ' + wn + ' 周</span>' +
          '<span class="week-count">' + wp.done + ' / ' + wp.total + ' 关</span></div>' +
          '<div class="week-title">' + esc(w.title) + '</div>' +
          '<div class="week-focus">' + esc(w.focus) + '</div>' +
          '<div class="bar cyan"><i style="width:' + pct(wp.done, wp.total) + '%"></i></div>' +
        '</button>';
      });
      html += '</div></section>';
    });
    return html;
  }

  /* ───────── 视图：某一周 ───────── */
  function viewWeek() {
    var no = state.week;
    if (!weekByNo[no]) no = 1;
    var w = weekByNo[no];
    var s = stageById[w.stage];
    var wp = weekProgress(no);
    var tot = weekTotals(no);
    var prev = no > 1 ? no - 1 : null;
    var next = no < Q.weeks.length ? no + 1 : null;
    return '<div class="back" style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn small ghost" data-go="map">← 回地图</button>' +
        (prev ? '<button class="btn small ghost" data-week="' + prev + '">上一周</button>' : '') +
        (next ? '<button class="btn small ghost" data-week="' + next + '">下一周</button>' : '') +
      '</div>' +
      '<div class="card"><div class="chips">' +
        '<span class="chip violet"><b>第 ' + s.no + ' 大关</b> ' + esc(s.name) + '</span>' +
        '<span class="chip amber"><b>本周</b> ' + wp.done + ' / ' + wp.total + ' 关</span>' +
        '<span class="chip"><b>视频</b> ' + tot.videoMin + ' 分钟</span>' +
        '<span class="chip cyan"><b>合计</b> 约 ' + minLabel(tot.estMin * 60) + '</span>' +
      '</div><p style="margin-top:10px;font-size:13.5px;color:var(--dim)">' + esc(w.focus) + '</p></div>' +
      renderWeekBlock(no);
  }

  /* ───────── 视图：成就 ───────── */
  function viewAch() {
    var got = achUnlocked();
    var html = '<div class="section-head"><h2>成就墙</h2><span>已解锁 ' + got + ' / ' + Q.achievements.length + '</span></div><div class="ach-grid">';
    Q.achievements.forEach(function (a) {
      var on = achPass(a);
      html += '<div class="ach ' + (on ? 'on' : 'locked') + '">' +
        '<div class="ach-ico">' + esc(a.id.slice(1)) + '</div>' +
        '<div><div class="ach-name">' + esc(a.name) + '</div>' +
        '<div class="ach-desc">' + esc(a.desc) + '</div></div>' +
      '</div>';
    });
    return html + '</div>';
  }

  /* ───────── 视图：资料 ───────── */
  function viewRes() {
    var r = Q.resources;
    var html = '';
    html += '<div class="section-head"><h2>本机限制</h2><span>' + r.limits.length + ' 条 · 都是这台机器的实际情况</span></div><div class="res-list">';
    r.limits.forEach(function (x) {
      html += '<div class="res"><div class="res-head"><span class="res-name">' + esc(x.t) + '</span></div>' +
        '<div class="res-note">' + esc(x.d) + '</div></div>';
    });
    html += '</div>';

    html += '<div class="section-head"><h2>教程</h2><span>前 ' +
      r.tutorials.filter(function (x) { return x.free; }).length + ' 套免费 · 后 ' +
      r.tutorials.filter(function (x) { return !x.free; }).length + ' 套充电专属</span></div><div class="res-list">';
    r.tutorials.forEach(function (x) {
      html += '<div class="res"><div class="res-head"><span class="res-name">' + esc(x.name) + '</span>' +
        '<span class="chip"><b>UP</b> ' + esc(x.up) + '</span>' +
        '<span class="chip"><b>规模</b> ' + esc(x.scale) + '</span>' +
        '<span class="chip ' + (x.free ? 'cyan' : 'red') + '"><b>' + (x.free ? '免费' : '充电专属') + '</b></span>' +
        '</div><div class="res-note">' + esc(x.note) + '</div>' +
        '<div class="res-url"><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.url) + '</a></div></div>';
    });
    html += '</div>';

    html += '<div class="section-head"><h2>素材与文档</h2><span>' + r.assets.length + ' 个 · 授权都写清楚了</span></div><div class="res-list">';
    r.assets.forEach(function (x) {
      html += '<div class="res"><div class="res-head"><span class="res-name">' + esc(x.name) + '</span>' +
        '<span class="chip amber"><b>授权</b> ' + esc(x.license) + '</span></div>' +
        '<div class="res-note">' + esc(x.note) + '</div>' +
        '<div class="res-url"><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.url) + '</a></div></div>';
    });
    html += '</div>';

    html += '<div class="card danger-zone"><h3>重置进度</h3>' +
      '<p>把 ' + doneCount() + ' 关打卡和 ' + reviewCount() + ' 次复盘全部清掉，从第 1 关重来。写过的复盘文字也会没，慎点。</p>' +
      '<button class="btn small" data-reset="1">' + (resetArmed ? '再点一次，确认清空' : '清空进度') + '</button></div>';
    return html;
  }

  /* ───────── 渲染 ───────── */
  function render() {
    document.getElementById('brandTitle').textContent = Q.meta.title;
    document.getElementById('brandSub').textContent = Q.meta.subtitle;
    renderTabs();
    renderHero();
    var html;
    switch (state.view) {
      case 'map': html = viewMap(); break;
      case 'week': html = viewWeek(); break;
      case 'ach': html = viewAch(); break;
      case 'res': html = viewRes(); break;
      default: html = viewToday();
    }
    view.innerHTML = html;
  }
  function setView(v, week) {
    resetArmed = false;
    state.view = v;
    if (typeof week === 'number') state.week = week;
    save();
    render();
    window.scrollTo(0, 0);
  }

  /* 状态变了之后：发升级 / 成就提示，并记下已解锁的成就 */
  function afterChange(prevXp) {
    var x = xp();
    var lv = levelOf(x), plv = levelOf(prevXp);
    if (lv.lv > plv.lv) toast('升级！', '现在 ' + lv.lv + ' 级 · ' + lv.name, true);
    var next = {};
    Q.achievements.forEach(function (a) {
      if (achPass(a)) {
        next[a.id] = 1;
        if (!state.ach[a.id]) toast('成就解锁', a.name, true);
      }
    });
    state.ach = next;
    save();
  }

  function toggleTask(id) {
    var t = taskById[id];
    if (!t) return;
    var prevXp = xp();
    var was = isDone(id);
    if (was) delete state.done[id];
    else state.done[id] = Date.now();
    save();
    if (!was) {
      toast('第 ' + t.no + ' 关完成', '+' + (XP_TASK + (t.gate ? XP_GATE : 0)) + ' XP' + (t.gate ? ' · 检查点过了' : ''));
    }
    render();
    afterChange(prevXp);
  }
  function saveReview(no) {
    var prevXp = xp();
    var txt = drafts[no] !== undefined ? drafts[no] : (state.reviews[no] || '');
    if (String(txt).trim().length > 0) {
      state.reviews[no] = String(txt).trim();
      toast('第 ' + no + ' 周复盘已存', '+' + XP_REVIEW + ' XP');
    } else {
      delete state.reviews[no];
      toast('第 ' + no + ' 周复盘已清空', '');
    }
    delete drafts[no];
    save();
    render();
    afterChange(prevXp);
  }
  function doReset() {
    if (!resetArmed) { resetArmed = true; render(); return; }
    resetArmed = false;
    drafts = {};
    state = blank();
    state.view = 'res';
    save();
    render();
    toast('进度已清空', '从第 1 关重新开始');
  }

  /* ───────── 事件 ───────── */
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-tab],[data-go],[data-week],[data-toggle],[data-save-review],[data-reset]') : null;
    if (!el) return;
    var d = el.getAttribute('data-toggle');
    if (d) { toggleTask(d); return; }
    var w = el.getAttribute('data-week');
    if (w) { setView('week', parseInt(w, 10)); return; }
    var t = el.getAttribute('data-tab');
    if (t) { setView(t); return; }
    var g = el.getAttribute('data-go');
    if (g) { setView(g); return; }
    var sr = el.getAttribute('data-save-review');
    if (sr) { saveReview(parseInt(sr, 10)); return; }
    if (el.getAttribute('data-reset')) { doReset(); }
  });
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    var no = el.getAttribute('data-review');
    if (no) drafts[parseInt(no, 10)] = el.value;
  });

  /* 开工 */
  render();
  if (window.QS) {
    window.QS.init({
      getState: function () { return state; },
      setState: function (s) { state = s; },
      persist: function (s) {
        try { window.localStorage.setItem(STORE, JSON.stringify(s)); return true; }
        catch (e) { return false; }
      },
      render: render
    });
  }
})();
