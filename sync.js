/* 跨设备同步 + 存档可见化
   进度仍写本机 localStorage；连上 GitHub 后额外同步到你账号下的私有 gist，
   两台电脑打开同一个网址会自动合并进度。
   令牌只存在本机 localStorage（键 c4d-oc-quest-sync），不写进代码、不进仓库。 */
(function () {
  'use strict';

  var CFG_KEY = 'c4d-oc-quest-sync';
  var FILE = 'progress.json';
  var GIST_DESC = 'c4d-oc-quest 进度（自动同步，勿改名）';
  var API = 'https://api.github.com';

  var cfg = readCfg();
  var hooks = null;
  var storageOK = true;
  var pushTimer = null;
  var busy = false;
  var lastSyncAt = 0;
  var lastError = '';

  function readCfg() {
    try {
      var o = JSON.parse(window.localStorage.getItem(CFG_KEY) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }
  function writeCfg(c) {
    try { window.localStorage.setItem(CFG_KEY, JSON.stringify(c)); return true; }
    catch (e) { return false; }
  }

  /* ───────── 合并 ───────── */
  function num(x) { return typeof x === 'number' && isFinite(x) ? x : 0; }

  function merge(a, b) {
    a = a || {}; b = b || {};
    var out = {
      v: 1,
      done: {},
      reviews: {},
      ach: {},
      view: (num(b.updatedAt) > num(a.updatedAt) ? b.view : a.view) || 'today',
      week: (num(b.updatedAt) > num(a.updatedAt) ? b.week : a.week) || 1,
      updatedAt: Math.max(num(a.updatedAt), num(b.updatedAt))
    };
    [a.done, b.done].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) {
        var t = num(m[k]) || 1;
        out.done[k] = out.done[k] ? Math.min(out.done[k], t) : t;
      });
    });
    [a.reviews, b.reviews].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) {
        var s = String(m[k] == null ? '' : m[k]);
        if (!s.trim()) return;
        if (!out.reviews[k] || s.length > String(out.reviews[k]).length) out.reviews[k] = s;
      });
    });
    [a.ach, b.ach].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) { out.ach[k] = 1; });
    });
    return out;
  }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /* ───────── GitHub API ───────── */
  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({
      'Authorization': 'Bearer ' + cfg.token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }, opts.headers || {});
    return fetch(API + path, opts).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) {
          throw new Error('GitHub ' + r.status + '：' + String(t).slice(0, 180));
        });
      }
      return r.json();
    });
  }

  function ensureGist() {
    if (cfg.gistId) return Promise.resolve(cfg.gistId);
    return api('/gists?per_page=100').then(function (list) {
      var hit = (list || []).filter(function (g) { return g.description === GIST_DESC; })[0];
      if (hit) return hit.id;
      var files = {};
      files[FILE] = { content: JSON.stringify(hooks.getState()) };
      return api('/gists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: GIST_DESC, public: false, files: files })
      }).then(function (g) { return g.id; });
    }).then(function (id) {
      cfg.gistId = id;
      writeCfg(cfg);
      return id;
    });
  }

  function pull() {
    return ensureGist().then(function (id) {
      return api('/gists/' + id);
    }).then(function (g) {
      var f = g.files && g.files[FILE];
      if (!f) return null;
      if (f.truncated && f.raw_url) {
        return fetch(f.raw_url).then(function (r) { return r.text(); });
      }
      return f.content;
    }).then(function (txt) {
      if (!txt) return null;
      try { return JSON.parse(txt); } catch (e) { return null; }
    });
  }

  function push(state) {
    return ensureGist().then(function (id) {
      var files = {};
      files[FILE] = { content: JSON.stringify(state) };
      return api('/gists/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: GIST_DESC, files: files })
      });
    });
  }

  /* ───────── 同步流程 ───────── */
  function doSync(opts) {
    opts = opts || {};
    if (!cfg.token || !hooks || busy) return Promise.resolve();
    busy = true;
    setStatus('syncing', '同步中…');
    return pull().then(function (remote) {
      var local = hooks.getState();
      if (remote) {
        var merged = merge(local, remote);
        if (!same(merged, local)) {
          hooks.setState(merged);
          hooks.persist(merged);
          hooks.render();
        }
        if (!same(merged, remote)) return push(merged).then(function () { return merged; });
        return merged;
      }
      return push(local).then(function () { return local; });
    }).then(function () {
      busy = false;
      lastSyncAt = Date.now();
      lastError = '';
      setStatus('ok', '已同步');
      paintCfgPanel();
    }).catch(function (e) {
      busy = false;
      lastError = String(e && e.message || e);
      setStatus('err', '同步失败');
      paintCfgPanel();
    });
  }

  function schedulePush() {
    if (!cfg.token) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      var st = hooks.getState();
      push(st).then(function () {
        lastSyncAt = Date.now();
        lastError = '';
        setStatus('ok', '已同步');
        paintCfgPanel();
      }).catch(function (e) {
        lastError = String(e && e.message || e);
        setStatus('err', '同步失败');
        paintCfgPanel();
      });
    }, 1200);
  }

  /* ───────── 界面 ───────── */
  var CSS = '' +
    '.qs-pill{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:999px;' +
      'border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:#e7e3ff;font-size:12.5px;' +
      'cursor:pointer;white-space:nowrap;font-family:inherit}' +
    '.qs-pill:hover{background:rgba(255,255,255,.12)}' +
    '.qs-pill.ok{border-color:rgba(80,220,160,.45);color:#9df0c6}' +
    '.qs-pill.err{border-color:rgba(255,90,90,.5);color:#ffb3b3}' +
    '.qs-pill.wait{border-color:rgba(255,190,80,.45);color:#ffe0a3}' +
    '.qs-dot{width:7px;height:7px;border-radius:50%;background:#9aa;flex:none}' +
    '.qs-pill.ok .qs-dot{background:#3ee08f}.qs-pill.err .qs-dot{background:#ff5a5a}' +
    '.qs-pill.wait .qs-dot{background:#ffbe50}.qs-pill.syncing .qs-dot{background:#6cf;animation:qsp .9s infinite}' +
    '@keyframes qsp{0%,100%{opacity:.25}50%{opacity:1}}' +
    '.qs-banner{margin:10px auto 0;max-width:1080px;padding:11px 14px;border-radius:12px;font-size:13px;line-height:1.6;' +
      'border:1px solid rgba(255,90,90,.45);background:rgba(255,60,60,.12);color:#ffd7d7}' +
    '.qs-banner b{color:#fff}' +
    '.qs-mask{position:fixed;inset:0;background:rgba(8,6,18,.72);z-index:80;display:flex;align-items:center;justify-content:center;padding:18px}' +
    '.qs-panel{width:min(520px,100%);max-height:86vh;overflow:auto;border-radius:16px;padding:20px;' +
      'background:#171325;border:1px solid rgba(255,255,255,.14);box-shadow:0 24px 60px rgba(0,0,0,.55);color:#e8e4ff}' +
    '.qs-panel h3{margin:0 0 4px;font-size:17px}.qs-panel p{margin:8px 0;font-size:13px;line-height:1.65;color:#b9b3d6}' +
    '.qs-panel input[type=password],.qs-panel input[type=text]{width:100%;height:38px;margin:6px 0 4px;padding:0 10px;border-radius:9px;' +
      'border:1px solid rgba(255,255,255,.18);background:rgba(0,0,0,.28);color:#fff;font-size:13px;font-family:inherit}' +
    '.qs-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}' +
    '.qs-btn{height:34px;padding:0 14px;border-radius:9px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.07);' +
      'color:#e8e4ff;font-size:13px;cursor:pointer;font-family:inherit}' +
    '.qs-btn:hover{background:rgba(255,255,255,.14)}' +
    '.qs-btn.primary{background:linear-gradient(135deg,#7c5cff,#4aa8ff);border-color:transparent;color:#fff;font-weight:600}' +
    '.qs-msg{margin-top:10px;font-size:12.5px;color:#9bb0ff;word-break:break-all}' +
    '.qs-msg.err{color:#ff9d9d}';

  var bannerEl = null, pillEl = null, maskEl = null;

  function injectUi() {
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    var bar = document.querySelector('.topbar .brand');
    pillEl = document.createElement('button');
    pillEl.className = 'qs-pill wait';
    pillEl.type = 'button';
    pillEl.innerHTML = '<span class="qs-dot"></span><span class="qs-txt">检查存档…</span>';
    pillEl.addEventListener('click', openPanel);
    if (bar) bar.appendChild(pillEl);
  }

  function setStatus(kind, text) {
    if (!pillEl) return;
    pillEl.className = 'qs-pill ' + kind;
    var t = pillEl.querySelector('.qs-txt');
    if (t) t.textContent = text;
  }

  function showBanner(html) {
    if (!bannerEl) {
      bannerEl = document.createElement('div');
      bannerEl.className = 'qs-banner';
      var main = document.querySelector('main.view') || document.body;
      main.parentNode.insertBefore(bannerEl, main);
    }
    bannerEl.innerHTML = html;
    bannerEl.style.display = '';
  }
  function hideBanner() { if (bannerEl) bannerEl.style.display = 'none'; }

  function openPanel() {
    if (maskEl) return;
    maskEl = document.createElement('div');
    maskEl.className = 'qs-mask';
    maskEl.innerHTML = '' +
      '<div class="qs-panel">' +
        '<h3>跨设备同步</h3>' +
        '<p>进度存在你 GitHub 账号下的<b style="color:#fff">私有 gist</b> 里，只有你自己看得到。' +
        '两台电脑打开同一个网址，进度自动合并。</p>' +
        '<p style="color:#8f89ab">令牌只保存在这台电脑的浏览器里，不会写进网页源码。</p>' +
        '<input type="password" id="qsToken" placeholder="粘贴 GitHub 令牌（ghp_ 或 github_pat_ 开头）" autocomplete="off">' +
        '<div class="qs-row">' +
          '<button class="qs-btn primary" data-qs="connect">连接并立即同步</button>' +
          '<button class="qs-btn" data-qs="now">立即同步</button>' +
          '<button class="qs-btn" data-qs="disconnect">断开</button>' +
        '</div>' +
        '<div class="qs-row">' +
          '<button class="qs-btn" data-qs="export">导出备份文件</button>' +
          '<button class="qs-btn" data-qs="import">导入备份</button>' +
        '</div>' +
        '<div class="qs-msg" id="qsMsg"></div>' +
        '<div class="qs-row" style="justify-content:flex-end"><button class="qs-btn" data-qs="close">关闭</button></div>' +
      '</div>';
    document.body.appendChild(maskEl);
    var inp = maskEl.querySelector('#qsToken');
    if (cfg.token) inp.value = cfg.token;
    paintCfgPanel();

    maskEl.addEventListener('click', function (e) {
      if (e.target === maskEl) { closePanel(); return; }
      var b = e.target.closest ? e.target.closest('[data-qs]') : null;
      if (!b) return;
      var act = b.getAttribute('data-qs');
      if (act === 'close') return closePanel();
      if (act === 'connect') {
        var v = (inp.value || '').trim();
        if (!v) return say('先把令牌粘进来。', true);
        cfg.token = v; cfg.gistId = ''; delete cfg.gistId;
        if (!writeCfg(cfg)) return say('这台电脑不允许存配置（本地存档被禁用）。', true);
        say('正在连接 GitHub…', false);
        doSync().then(function () { say(lastError ? lastError : '连接成功，已同步。', !!lastError); });
        return;
      }
      if (act === 'now') { say('同步中…', false); doSync().then(function () { say(lastError || '已同步。', !!lastError); }); return; }
      if (act === 'disconnect') {
        delete cfg.token; delete cfg.gistId;
        writeCfg(cfg);
        setStatus('wait', '未连接');
        say('已断开，进度仍在本机。', false);
        return;
      }
      if (act === 'export') return exportBackup();
      if (act === 'import') return importBackup();
    });
  }
  function closePanel() { if (maskEl) { maskEl.remove(); maskEl = null; } }
  function say(msg, isErr) {
    var el = maskEl && maskEl.querySelector('#qsMsg');
    if (!el) return;
    el.className = 'qs-msg' + (isErr ? ' err' : '');
    el.textContent = msg;
  }
  function paintCfgPanel() {
    if (!maskEl) return;
    var inp = maskEl.querySelector('#qsToken');
    if (inp && cfg.token && !inp.value) inp.value = cfg.token;
    var msg = maskEl.querySelector('#qsMsg');
    if (!msg) return;
    if (lastError) { msg.className = 'qs-msg err'; msg.textContent = lastError; }
    else if (lastSyncAt) { msg.className = 'qs-msg'; msg.textContent = '上次同步：' + new Date(lastSyncAt).toLocaleString(); }
  }

  function exportBackup() {
    var data = JSON.stringify(hooks.getState(), null, 2);
    var blob = new Blob([data], { type: 'application/json' });
    var a = document.createElement('a');
    var d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = 'c4d-oc-quest-' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    say('备份已导出到下载文件夹。', false);
  }

  function importBackup() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var o = JSON.parse(String(fr.result));
          var merged = merge(hooks.getState(), o);
          hooks.setState(merged);
          hooks.persist(merged);
          hooks.render();
          say('已导入并合并：' + Object.keys(merged.done).length + ' 关打卡。', false);
          if (cfg.token) schedulePush();
        } catch (e) { say('这个文件读不了：' + e.message, true); }
      };
      fr.readAsText(f);
    });
    inp.click();
  }

  /* ───────── 对外接口 ───────── */
  window.QS = {
    init: function (h) {
      hooks = h;
      injectUi();

      // 存档能不能写，先探一次（预览窗口里常被禁）
      try {
        window.localStorage.setItem('c4d-oc-quest-probe', '1');
        window.localStorage.removeItem('c4d-oc-quest-probe');
        storageOK = true;
      } catch (e) {
        storageOK = false;
      }

      if (!storageOK) {
        setStatus('err', '无法存档');
        showBanner('<b>这台机器不让网页保存进度</b> —— 现在关掉页面，进度就没了。<br>' +
          '如果你是在 DSH 预览窗口里看的，请把 <b>网址</b> 复制到 Chrome 里打开（或双击 index.html 用 Chrome 打开）；' +
          '在 Chrome 里存档是正常的。');
      } else {
        setStatus(cfg.token ? 'wait' : '', cfg.token ? '待同步' : '未连接');
        hideBanner();
      }

      if (cfg.token && storageOK) {
        doSync();
        setInterval(function () { if (!busy && document.visibilityState !== 'hidden') doSync(); }, 90000);
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') doSync();
        });
      }

      window.addEventListener('pagehide', function () {
        if (cfg.token && storageOK) {
          try {
            var body = JSON.stringify({ files: (function () { var f = {}; f[FILE] = { content: JSON.stringify(hooks.getState()) }; return f; })() });
            // 用 sendBeacon 关不掉 fetch 的自定义头，只能同步发一次短请求尽力而为
            fetch(API + '/gists/' + cfg.gistId, {
              method: 'PATCH', keepalive: true,
              headers: { 'Authorization': 'Bearer ' + cfg.token, 'Content-Type': 'application/json', 'Accept': 'application/vnd.github+json' },
              body: body
            });
          } catch (e) { /* 尽力而为 */ }
        }
      });
    },

    onSave: function (state) {
      if (!storageOK) return;
      if (cfg.token) schedulePush();
    },

    onSaveFail: function (e) {
      storageOK = false;
      setStatus('err', '无法存档');
      showBanner('<b>保存失败了</b> —— 这台机器不让你写浏览器存档，进度只在这一个页面里有效。<br>' +
        '请改用 Chrome 打开网址（不是预览窗口），或者点右上角「跨设备同步」连上 GitHub。' +
        (e && e.name ? ' <span style="opacity:.7">(' + e.name + ')</span>' : ''));
    },

    merge: merge
  };
})();