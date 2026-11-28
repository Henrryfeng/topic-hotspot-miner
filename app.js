/* 控制器：状态、加载、筛选、视图切换 */
(function () {
  'use strict';
  var TR = window.TR;

  var state = {
    boards: [], indices: [], live: false, loading: true,
    filter: 'all', sort: 'score', query: '', panel: '',
    chart: null, loadedAt: null, timer: null
  };
  TR.state = state;

  TR.data.loadCfg();
  if (TR.ai) TR.ai.load();
  if (TR.strategy) TR.strategy.load();

  function $(id) { return document.getElementById(id); }

  function init() {
    document.body.classList.toggle('no-motion', TR.data.CFG.motion === 0);
    if (TR.scan) TR.scan.boot();
    TR.render.list([], true);
    bind();
    if (TR.setup) TR.setup.init();
    load();
    state.timer = setInterval(function () {
      if (document.hidden || state.loading) return;
      load(true);
    }, 60000);
  }

  /* 自定义配置变更：防抖后重算并重绘 */
  var cfgTimer = null;
  TR.onConfigChange = function () {
    clearTimeout(cfgTimer);
    cfgTimer = setTimeout(function () {
      TR.data.recompute(state.boards);
      document.body.classList.toggle('no-motion', TR.data.CFG.motion === 0);
      if (state.loading) return;
      TR.render.hero(state.boards, state.live);
      TR.render.filters(state);
      renderList();
      if (state.panel === 'radar') drawScatter();
      if (state.panel === 'method') TR.views.method($('viewMethod'));
      if (state.panel === 'validation') {
        TR.views.validation($('viewValidation'), state);
      }
    }, 90);
  };

  function progress(p, text) {
    var wrap = $('progressWrap'), bar = $('progressBar'), t = $('progressText');
    if (wrap) wrap.classList.remove('done');
    if (bar) bar.style.width = p + '%';
    if (t) t.textContent = text;
  }

  function load(silent) {
    if (state.loading && !silent) progress(8, '连接行情…');
    state.loading = true;
    var btn = $('btnRefresh');
    if (btn) btn.classList.add('spin');
    if (!silent) progress(22, '拉取概念板块…');

    TR.data.load().then(function (res) {
      state.boards = res.boards;
      state.indices = res.indices || [];
      state.live = res.live;
      state.loadedAt = new Date();
      state.loading = false;
      /* 刷新时复用已缓存的分时走势，避免卡片曲线闪空 */
      state.boards.forEach(function (b) {
        var t = TR.data.cache['trend_' + b.code];
        if (t) b.trend = t;
      });
      progress(100, '完成');
      renderAll();
      if (TR.scan) {
        TR.scan.log('行情就绪 · ' + state.boards.length + ' 个概念板块 · ' + (res.live ? '实时接口' : '示例快照'), 'ok');
        TR.scan.log('量价特征与题材热度已更新，进入实时扫描…', 'ai');
      }
      if (!res.live) TR.render.toast('实时接口不可用，已切换为示例快照');
    }).catch(function () {
      state.loading = false;
      progress(100, '失败');
      var wrap = $('themeList');
      if (wrap) wrap.innerHTML = '<div class="empty err-box"><b>行情加载失败</b><br/>请检查网络后点击右上角刷新重试。</div>';
      if ($('listMeta')) $('listMeta').textContent = '加载失败';
      TR.render.toast('行情加载失败');
    }).then(function () {
      if (btn) btn.classList.remove('spin');
    });
  }

  function renderAll() {
    TR.render.indices(state.indices);
    TR.render.hero(state.boards, state.live);
    TR.render.filters(state);
    TR.render.sorts(state);
    renderStamp();
    renderList();
    if (state.panel === 'radar') drawScatter();
    if (TR.dig) TR.dig.boot(state);
    if (TR.theater) TR.theater.show(state);
    if (TR.scan) TR.scan.onData(state);
    if (TR.feed) TR.feed.onData(state);
    if (state.panel === 'validation') TR.views.validation($('viewValidation'), state);
  }

  function renderStamp() {
    var d = state.loadedAt || new Date();
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var stamp = $('stamp');
    if (stamp) stamp.textContent = (state.live ? '更新 ' : '示例 ') + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    var dot = $('liveDot'), txt = $('liveText');
    if (dot) dot.classList.toggle('off', !state.live);
    if (txt) txt.textContent = state.live ? 'LIVE · 60S' : 'DEMO 快照';
  }

  function filtered() {
    var q = state.query.trim().toLowerCase();
    var list = state.boards.filter(function (b) {
      if (state.filter !== 'all' && b.phase !== state.filter) return false;
      if (!q) return true;
      return b.name.toLowerCase().indexOf(q) >= 0 || b.code.toLowerCase().indexOf(q) >= 0;
    });
    list.sort(function (a, b) {
      if (state.sort === 'heat') return b.heat - a.heat;
      if (state.sort === 'gap') return b.gap - a.gap;
      if (state.sort === 'main') return b.main - a.main;
      return b.score - a.score;
    });
    return list;
  }

  function renderList() {
    if (state.loading) return;
    var list = filtered();
    TR.render.list(list, false, state.sort);
    observeSparks();
    if (state.live) list.slice(0, 4).forEach(function (b) { queueSpark(b.code); });
  }

  var sparkQueue = [], sparkActive = 0, sparkObserver = null;

  function queueSpark(code) {
    var b = state.boards.filter(function (x) { return x.code === code; })[0];
    if (!b || b.trend || b._sparkPending) return;
    b._sparkPending = true;
    sparkQueue.push(b);
    pumpSpark();
  }

  function pumpSpark() {
    while (sparkActive < 3 && sparkQueue.length) {
      var b = sparkQueue.shift();
      sparkActive++;
      TR.data.fetchTrend(b.code).then(function (closes) {
        b.trend = closes;
        TR.render.updateSpark(b.code, closes);
      }).catch(function () {}).then(function () {
        b._sparkPending = false;
        sparkActive--;
        pumpSpark();
      });
    }
  }

  function observeSparks() {
    if (!state.live) return;
    var nodes = Array.prototype.slice.call(document.querySelectorAll('.spark[data-spark]'))
      .filter(function (el) { return !el.querySelector('svg'); });
    if (!nodes.length) return;
    if (!('IntersectionObserver' in window)) {
      nodes.slice(0, 10).forEach(function (el) { queueSpark(el.dataset.spark); });
      return;
    }
    if (!sparkObserver) {
      sparkObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          sparkObserver.unobserve(en.target);
          queueSpark(en.target.dataset.spark);
        });
      }, { rootMargin: '160px 0px' });
    }
    nodes.forEach(function (el) { sparkObserver.observe(el); });
  }

  function drawScatter() {
    var el = $('scatterChart');
    if (!el || !window.echarts) return;
    if (state.chart) { try { state.chart.dispose(); } catch (e) {} state.chart = null; }
    el.innerHTML = '';
    state.chart = TR.charts.scatter(el, state.boards, openDetail);
  }

  function openDetail(b) {
    TR.render.openDrawer(b, { live: state.live });
  }

  var PANELS = {
    dig: { title: '热点挖掘', sub: '选题材 · 识别发酵事件 · AI 解读 · 策略回测' },
    radar: { title: '题材榜', sub: '热度 × 差额 四象限 · 最多 10 条' },
    validation: { title: '信号验证', sub: '历史信号的 T+1 / T+3 / T+5 表现' },
    method: { title: '方法说明', sub: '口径、公式与局限' },
    feed: { title: '消息雷达', sub: 'A/B/C 分级 · 历史回溯 · 实时监控 · 效果推演' }
  };

  function secOf(kind) { return $('view' + kind.charAt(0).toUpperCase() + kind.slice(1)); }

  function openPanel(kind) {
    var meta = PANELS[kind];
    var mask = $('panelMask'), body = $('panelBody'), sec = secOf(kind);
    if (!meta || !mask || !body || !sec) return;
    if (state.panel === kind) return;
    if (state.panel) stashPanel();
    var t = $('panelTitle'), s = $('panelSub');
    if (t) t.textContent = meta.title;
    if (s) s.textContent = meta.sub;
    sec.hidden = false;
    body.appendChild(sec);
    body.scrollTop = 0;
    mask.hidden = false;
    /* 每次打开重播滑入动效 */
    var box = mask.querySelector('.panel-box');
    if (box) {
      box.setAttribute('data-kind', kind);
      box.style.animation = 'none'; void box.offsetWidth; box.style.animation = '';
    }
    document.body.style.overflow = 'hidden';
    state.panel = kind;
    if (kind === 'radar') { renderList(); setTimeout(drawScatter, 50); }
    if (kind === 'dig' && TR.dig) TR.dig.boot(state);
    if (kind === 'feed' && TR.feed) TR.feed.panel();
    if (kind === 'validation') TR.views.validation(sec, state);
    if (kind === 'method') TR.views.method(sec);
  }

  function stashPanel() {
    if (!state.panel) return;
    var sec = secOf(state.panel), main = document.querySelector('main');
    if (sec && main) { sec.hidden = true; main.appendChild(sec); }
    state.panel = '';
  }

  function closePanel() {
    stashPanel();
    var mask = $('panelMask');
    if (mask) mask.hidden = true;
    document.body.style.overflow = '';
  }

  TR.openPanel = openPanel;
  TR.closePanel = closePanel;
  /* 兼容旧调用：theater 表示收起弹层回到剧场 */
  TR.switchView = function (v) { if (v === 'theater') closePanel(); else openPanel(v); };

  function bind() {
    var filters = $('filters');
    if (filters) filters.addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      state.filter = chip.dataset.filter;
      TR.render.filters(state);
      renderList();
    });

    var sortRow = $('sortRow');
    if (sortRow) sortRow.addEventListener('click', function (e) {
      if (e.target.closest('#btnCfg')) { TR.render.openSettings(); return; }
      var seg = e.target.closest('.seg');
      if (!seg || !seg.dataset.sort) return;
      state.sort = seg.dataset.sort;
      TR.render.sorts(state);
      renderList();
    });

    var listWrap = $('themeList');
    if (listWrap) listWrap.addEventListener('click', function (e) {
      var card = e.target.closest('.card');
      if (!card) return;
      var b = state.boards.filter(function (x) { return x.code === card.dataset.code; })[0];
      if (b) openDetail(b);
    });

    var tools = $('thTools');
    if (tools) tools.addEventListener('click', function (e) {
      var t = e.target.closest('.th-tool');
      if (t) openPanel(t.dataset.panel);
    });

    var mask = $('panelMask');
    if (mask) mask.addEventListener('click', function (e) { if (e.target === mask) closePanel(); });
    var closeBtn = $('panelClose');
    if (closeBtn) closeBtn.addEventListener('click', closePanel);

    var refresh = $('btnRefresh');
    if (refresh) refresh.addEventListener('click', function () {
      if (state.loading) return;
      TR.render.toast('正在刷新行情…');
      load(true);
    });

    var gear = $('btnGear');
    if (gear) gear.addEventListener('click', function () { TR.render.openSettings(); });

    if (TR.scan) TR.scan.bind();
    var aiRep = $('aiReport');
    if (aiRep && TR.scan && TR.scan.report) {
      aiRep.addEventListener('click', function () { TR.scan.report(); });
    }
    var scanGo = $('scanGo');
    if (scanGo) scanGo.addEventListener('click', function () {
      if (state.loading || !state.boards.length) { TR.render.toast('行情加载中，请稍候'); return; }
      if (TR.scan) {
        TR.scan.scanOnce(false);
        TR.scan.log('AI 一键挖掘热点 · 目标题材池 ' + Math.min(10, TR.data.CFG.digN || 8) + ' 个', 'hot');
      }
      scanGo.disabled = true;
      setTimeout(function () {
        openPanel('dig');
        if (TR.dig) TR.dig.dig();
        scanGo.disabled = false;
      }, 760);
    });

    var searchBtn = $('btnSearch'), searchWrap = $('searchWrap'), searchInput = $('searchInput'), cancel = $('searchCancel');
    if (searchBtn && searchWrap) searchBtn.addEventListener('click', function () {
      searchWrap.classList.toggle('on');
      if (searchWrap.classList.contains('on') && searchInput) setTimeout(function () { searchInput.focus(); }, 60);
    });
    if (searchInput) {
      var timer = null;
      searchInput.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          state.query = searchInput.value;
          renderList();
          if (state.query.trim()) openPanel('radar');
        }, 180);
      });
    }
    if (cancel && searchInput) cancel.addEventListener('click', function () {
      searchInput.value = '';
      state.query = '';
      searchWrap.classList.remove('on');
      renderList();
    });

    var overlay = $('overlay');
    if (overlay) overlay.addEventListener('click', function (e) {
      if (e.target === overlay) TR.render.closeDrawer();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (state.panel) { closePanel(); return; }
      TR.render.closeDrawer();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
