/* 挖掘页：一键/批量挖掘、AI 解读、策略回测与保留 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};
  var TR = global.TR;

  var st = {
    boards: [], picked: {}, results: [], pool: [], backtests: {},
    running: false, booted: false, keep: [], aiBusy: false
  };
  var KEEP_KEY = 'tr_keep_v1';

  function $(id) { return document.getElementById(id); }
  function toast(t) { TR.render.toast(t); }
  function fmtPct(v) { return (v > 0 ? '+' : '') + Number(v).toFixed(1) + '%'; }

  function loadKeep() {
    try {
      var raw = localStorage.getItem(KEEP_KEY);
      st.keep = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(st.keep)) st.keep = [];
    } catch (e) { st.keep = []; }
  }
  function saveKeep() {
    try { localStorage.setItem(KEEP_KEY, JSON.stringify(st.keep)); } catch (e) {}
    var el = $('keepN');
    if (el) el.textContent = '已保留 ' + st.keep.length;
  }
  function isKept(name) { return st.keep.some(function (x) { return x.name === name; }); }

  /* ---------- 题材选择 ---------- */
  function chips() {
    var host = $('digChips');
    if (!host) return;
    var list = (st.boards || []).filter(function (b) { return TR.data.resolveThs(b.name); }).slice(0, 12);
    host.innerHTML = list.map(function (b) {
      return '<button class="dg-chip' + (st.picked[b.code] ? ' on' : '') + '" data-code="' + b.code + '">' +
        TR.render.esc(b.name) + '<span>' + b.score + '</span></button>';
    }).join('') + '<span class="dg-hint">不选则自动取评分最高的前 ' + (TR.data.CFG.digN || 8) + ' 个（上限 10）</span>';
  }

  function targets() {
    var picked = Object.keys(st.picked);
    var pool = st.boards.filter(function (b) { return TR.data.resolveThs(b.name); });
    if (picked.length) {
      return pool.filter(function (b) { return st.picked[b.code]; }).slice(0, 10);
    }
    return pool.sort(function (a, b) { return b.score - a.score; }).slice(0, Math.min(10, TR.data.CFG.digN || 8));
  }

  /* ---------- 卡片 ---------- */
  function sparkBox(candles, ev) {
    var win = candles.slice(-90);
    var base = candles.length - win.length;
    var closes = win.map(function (x) { return x.c; });
    var min = Math.min.apply(null, closes), max = Math.max.apply(null, closes);
    var span = (max - min) || 1;
    var dots = ev.events.filter(function (e) { return e.i >= base; }).map(function (e) {
      var x = (e.i - base) / (win.length - 1) * 100;
      var y = 34 - 3 - (candles[e.i].c - min) / span * 26;
      return '<i class="dg-dot" style="left:' + x.toFixed(1) + '%;top:' + y.toFixed(1) + 'px;background:' + e.color + '" title="' + e.tag + '"></i>';
    }).join('');
    return '<div class="dg-sparkwrap">' + TR.charts.spark(closes, '#00e5ff') + dots + '</div>';
  }

  /* 该题材在当前策略库下的最优预期（收益预估） */
  function forecast(r) {
    var best = null;
    TR.strategy.lib.list.forEach(function (dsl) {
      var b = TR.strategy.backtest(r.candles, dsl, r.ev);
      if (!b.stats.n) return;
      if (!best || b.stats.score > best.stats.score) best = b;
    });
    r.fc = best ? {
      avg: best.stats.avg, winRate: best.stats.winRate, n: best.stats.n,
      hold: best.dsl.exit.hold, name: best.dsl.name, equity: best.equity
    } : null;
    return r;
  }

  function cardHtml(r) {
    var b = r.b, ev = r.ev, s = ev.stats;
    var fc = r.fc;
    var color = (TR.events.META[(ev.events[ev.events.length - 1] || {}).type] || {}).color || '#42506e';
    var evTags = ev.events.slice(-5).reverse().map(function (e) {
      return '<span class="dg-tag" style="--c:' + e.color + '">' + TR.events.shortDate(e.d) + ' ' + e.tag + '</span>';
    }).join('') || '<span class="dg-tag">无显著事件</span>';
    var matched = r.candles.thsName && r.candles.thsName !== b.name ? r.candles.thsName : b.name;
    var fcHtml = '<div class="dg-fc">' +
      '<div class="dg-fc-main"><b class="' + (!fc || fc.avg >= 0 ? 'up' : 'down') + '">' + (fc ? fmtPct(fc.avg) : '--') +
        '</b><span>预计 ' + (fc ? fc.hold : '-') + ' 日收益</span></div>' +
      '<div class="dg-fc-k"><b>' + (fc ? fc.winRate.toFixed(0) + '%' : '--') + '</b><span>胜率</span></div>' +
      '<div class="dg-fc-k"><b>' + (fc ? fc.n : '--') + '</b><span>样本</span></div>' +
      '<div class="dg-fc-spark">' + (fc && fc.equity && fc.equity.length > 1
        ? TR.charts.spark(fc.equity, fc.avg >= 0 ? '#ff3b5c' : '#1fd6a2') : '') + '</div>' +
    '</div>' +
    (fc ? '<p class="dg-fc-note">最优策略 · ' + TR.render.esc(fc.name) + '</p>' : '');
    return '<article class="dg-card" data-code="' + b.code + '">' +
      '<div class="dg-top"><div class="dg-name"><b>' + TR.render.esc(b.name) + '</b>' +
        '<span>' + b.code + ' · ' + TR.render.esc(matched) + '</span></div>' +
        '<div class="dg-stage" style="--c:' + color + '">' + s.stage + '</div></div>' +
      fcHtml +
      '<div class="dg-spark">' + sparkBox(r.candles, ev) + '</div>' +
      '<div class="dg-kpis">' +
        '<div><b class="' + (s.ret >= 0 ? 'up' : 'down') + '">' + fmtPct(s.ret) + '</b><span>区间涨跌</span></div>' +
        '<div><b>' + ev.events.length + '</b><span>量价事件</span></div>' +
        '<div><b>' + s.maxDD.toFixed(1) + '%</b><span>最大回撤</span></div>' +
        '<div><b>' + s.volSpikes + '</b><span>放量次数</span></div>' +
      '</div>' +
      '<div class="dg-evs">' + evTags + '</div>' +
      '<p class="dg-sum">' + TR.render.esc(ev.summary) + '</p>' +
      '<div class="dg-foot">' +
        '<button class="dg-ai" data-code="' + b.code + '">AI 解读</button>' +
        '<button class="dg-go" data-code="' + b.code + '">K线剧场</button>' +
        '<label class="dg-keepl"><input type="checkbox" class="dg-keep" data-code="' + b.code + '"' + (isKept(b.name) ? ' checked' : '') + '> 保留</label>' +
      '</div>' +
    '</article>';
  }

  function renderResults() {
    var host = $('digList');
    if (!host) return;
    host.innerHTML = st.results.map(cardHtml).join('');
    saveKeep();
  }

  function updateCard(r) {
    var host = $('digList');
    if (!host) return;
    var cur = host.querySelector('[data-code="' + r.b.code + '"].dg-card');
    if (cur) { cur.outerHTML = cardHtml(r); return; }
    renderResults();
  }

  /* ---------- 挖掘 ---------- */
  function progress(p, txt) {
    var bar = $('digBar'), t = $('digTxt');
    if (bar) bar.style.width = p + '%';
    if (t) t.textContent = txt || '';
  }

  function runLimited(tasks, limit) {
    var cursor = 0;
    function worker() {
      if (cursor >= tasks.length) return Promise.resolve();
      var i = cursor++;
      return tasks[i]().then(worker, worker);
    }
    var ws = [];
    for (var i = 0; i < Math.min(limit, tasks.length); i++) ws.push(worker());
    return Promise.all(ws);
  }

  function dig() {
    if (st.running) return;
    var list = targets();
    if (!list.length) { toast('没有可挖掘的题材'); return; }
    st.running = true;
    st.results = [];
    st.backtests = {};
    var btn = $('digGo');
    if (btn) { btn.disabled = true; btn.textContent = '挖掘中…'; }
    renderResults();
    progress(2, '准备拉取 ' + list.length + ' 个板块 K 线…');
    var done = 0;

    var tasks = list.map(function (b) {
      return function () {
        return TR.data.fetchCandles(b, '01').then(function (cs) {
          if (!cs || cs.length < 40) throw new Error('too-short');
          var ev = TR.events.detect(cs);
          var r = forecast({ b: b, candles: cs, ev: ev });
          st.results.push(r);
          done++;
          progress(done / list.length * 92, '已完成 ' + done + '/' + list.length + '：' + b.name);
          if (TR.scan) TR.scan.log('挖掘 ' + b.name + ' · ' + ev.events.length + ' 个量价事件 · 阶段 ' + ev.stats.stage, 'ok');
          updateCard(r);
        }).catch(function () {
          done++;
          progress(done / list.length * 92, '跳过 ' + b.name + '（无可用 K 线）');
          if (TR.scan) TR.scan.log('跳过 ' + b.name + '：K 线样本不足', 'warn');
        });
      };
    });

    runLimited(tasks, 2).then(function () {
      st.results.sort(function (a, b) { return b.b.score - a.b.score; });
      st.pool = st.results.map(function (r) { return { candles: r.candles, ev: r.ev }; });
      renderResults();
      progress(100, '完成：' + st.results.length + ' 个题材 · ' + (st.pool.length ? '可回测' : '无样本'));
      st.running = false;
      if (btn) { btn.disabled = false; btn.textContent = '一键挖掘'; }
      backtestAll(true);
      renderChipsCount();
    });
  }

  function renderChipsCount() {
    var el = $('digSubN');
    if (el) el.textContent = st.results.length ? '本次 ' + st.results.length + ' 个题材' : '';
  }

  /* ---------- 策略 ---------- */
  function btAll() {
    if (!st.pool.length) return [];
    var out = [];
    TR.strategy.lib.list.forEach(function (dsl) {
      var r = TR.strategy.backtestPool(st.pool, dsl);
      st.backtests[dsl.name] = r;
      out.push(r);
    });
    return out;
  }

  function backtestAll(auto) {
    var res = btAll();
    if (st.results.length) {
      st.results.forEach(forecast);
      renderResults();
    }
    if (auto && TR.data.CFG.autoKeep && res.length) {
      var kept = TR.strategy.autoKeep(res, { minTrades: 5, top: 2 });
      if (kept.length) toast('已自动保留 ' + kept.length + ' 条优质策略');
    }
    if (TR.scan && res.length) {
      var top = res.slice().sort(function (a, b) { return b.stats.score - a.stats.score; })[0];
      TR.scan.log('策略回测完成 ' + res.length + ' 条 · 最优「' + top.dsl.name + '」累计 ' + top.stats.total.toFixed(1) + '%', 'hot');
    }
    renderStrategy();
  }

  function stratCard(dsl) {
    var r = st.backtests[dsl.name];
    var kept = TR.strategy.isKept(dsl.name);
    var tags = TR.strategy.label(dsl).map(function (t) { return '<span>' + t + '</span>'; }).join('');
    var resHtml = r
      ? '<div class="st-res">' +
          '<div><b>' + r.stats.n + '</b><span>样本</span></div>' +
          '<div><b>' + r.stats.winRate.toFixed(0) + '%</b><span>胜率</span></div>' +
          '<div><b class="' + (r.stats.avg >= 0 ? 'up' : 'down') + '">' + fmtPct(r.stats.avg) + '</b><span>均值</span></div>' +
          '<div><b class="' + (r.stats.total >= 0 ? 'up' : 'down') + '">' + fmtPct(r.stats.total) + '</b><span>累计</span></div>' +
          '<div><b>' + r.stats.maxDD.toFixed(1) + '%</b><span>回撤</span></div>' +
          '<div><b class="gold">' + r.stats.score.toFixed(1) + '</b><span>得分</span></div>' +
        '</div>' +
        (r.equity && r.equity.length > 1
          ? '<div class="st-eq">' + TR.charts.spark(r.equity, r.stats.total >= 0 ? '#ff3b5c' : '#1fd6a2') +
            '<span>净值 ' + r.equity[r.equity.length - 1].toFixed(1) + ' · 起点 100</span></div>'
          : '')
      : '<p class="note">尚未回测，先挖掘一组题材或点「回测」</p>';
    return '<div class="st-card' + (kept ? ' kept' : '') + '" data-name="' + TR.render.esc(dsl.name) + '">' +
      '<div class="st-top"><b>' + TR.render.esc(dsl.name) + '</b>' +
        '<i class="st-src ' + dsl.src + '">' + (dsl.src === 'ai' ? 'AI 生成' : dsl.src === 'seed' ? '内置' : '自定义') + '</i>' +
        '<button class="st-keep' + (kept ? ' on' : '') + '" data-act="keep">' + (kept ? '已保留' : '保留') + '</button></div>' +
      '<p class="st-desc">' + TR.render.esc(dsl.desc || '') + '</p>' +
      '<div class="st-tags">' + tags + '</div>' + resHtml +
      '<div class="st-foot"><button data-act="bt">回测</button><button data-act="del">删除</button></div>' +
    '</div>';
  }

  function renderStrategy() {
    var host = $('stratList');
    if (!host) return;
    var lib = TR.strategy.lib;
    host.innerHTML = lib.list.map(stratCard).join('') || '<div class="note">策略库为空</div>';
    var aiN = lib.list.filter(function (x) { return x.src === 'ai'; }).length;
    var meta = $('stratMeta');
    if (meta) meta.textContent = lib.list.length + ' 条 · AI ' + aiN + ' 条 · 已保留 ' + Object.keys(lib.kept).length;
  }

  function aiStrats() {
    if (!TR.ai.hasKey()) { toast('请先在设置中填写 DeepSeek API Key'); TR.setup.openSettings(); return; }
    if (st.aiBusy) return;
    if (!st.pool.length) { toast('先点「一键挖掘」拿到样本，再生成策略'); return; }
    st.aiBusy = true;
    var btn = $('stratAi');
    if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
    var evCount = {}, trades = 0;
    st.results.forEach(function (r) {
      r.ev.events.forEach(function (e) { evCount[e.type] = (evCount[e.type] || 0) + 1; });
      trades += r.ev.events.length;
    });
    var avgRet = st.results.reduce(function (a, r) { return a + r.ev.stats.ret; }, 0) / st.results.length;
    TR.ai.strategies({
      name: '多题材池', stage: TR.data.CFG.digN + ' 个题材',
      stats: { themes: st.results.length, avgRet: +avgRet.toFixed(2), events: trades },
      eventStats: evCount,
      seeds: TR.strategy.lib.list.map(function (x) { return x.name; })
    }).then(function (list) {
      list.forEach(function (dsl) { TR.strategy.add(dsl); });
      renderStrategy();
      backtestAll(false);
      toast('AI 生成 ' + list.length + ' 条策略，已回测');
    }).catch(function (e) {
      toast(e.message || 'AI 生成失败');
    }).then(function () {
      st.aiBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'AI 生成策略'; }
    });
  }

  /* ---------- AI 批量解读 ---------- */
  function aiOne(r) {
    return TR.ai.narrate({
      name: r.b.name, stage: r.ev.stats.stage, stats: r.ev.stats,
      events: r.ev.events, lines: r.ev.lines
    }).then(function (out) {
      r.ai = out;
      r.ev.summary = out.summary;
      var card = document.querySelector('.dg-card[data-code="' + r.b.code + '"] .dg-sum');
      if (card) card.textContent = out.summary;
      var btn = document.querySelector('.dg-ai[data-code="' + r.b.code + '"]');
      if (btn) { btn.textContent = 'AI ✓'; btn.classList.add('on'); }
    });
  }

  function aiAll() {
    if (!TR.ai.hasKey()) { toast('请先在设置中填写 DeepSeek API Key'); TR.setup.openSettings(); return; }
    if (!st.results.length) { toast('先点「一键挖掘」'); return; }
    if (st.aiBusy) return;
    st.aiBusy = true;
    var btn = $('digAi');
    if (btn) { btn.disabled = true; btn.textContent = '解读中…'; }
    var todo = st.results.filter(function (r) { return !r.ai; });
    var done = 0;
    function next() {
      if (!todo.length) return Promise.resolve();
      var r = todo.shift();
      return aiOne(r).catch(function () {}).then(function () {
        done++;
        progress(done / (done + todo.length) * 100, 'AI 解读 ' + done + ' 个题材…');
        return next();
      });
    }
    next().then(function () {
      progress(100, 'AI 解读完成');
      st.aiBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'AI 批量解读'; }
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    var chipsHost = $('digChips');
    if (chipsHost) chipsHost.addEventListener('click', function (e) {
      var c = e.target.closest('.dg-chip');
      if (!c) return;
      var code = c.dataset.code;
      if (st.picked[code]) delete st.picked[code];
      else if (Object.keys(st.picked).length >= 10) { toast('最多选 10 个题材'); return; }
      else st.picked[code] = 1;
      c.classList.toggle('on', !!st.picked[code]);
    });
    var go = $('digGo');
    if (go) go.addEventListener('click', dig);
    var ai = $('digAi');
    if (ai) ai.addEventListener('click', aiAll);
    var list = $('digList');
    if (list) list.addEventListener('click', function (e) {
      var aiBtn = e.target.closest('.dg-ai');
      var goBtn = e.target.closest('.dg-go');
      if (aiBtn) {
        var r = st.results.filter(function (x) { return x.b.code === aiBtn.dataset.code; })[0];
        if (!r) return;
        if (!TR.ai.hasKey()) { toast('请先在设置中填写 API Key'); TR.setup.openSettings(); return; }
        aiBtn.disabled = true; aiBtn.textContent = '解读中…';
        aiOne(r).catch(function (err) { toast(err.message || 'AI 解读失败'); aiBtn.disabled = false; aiBtn.textContent = 'AI 解读'; });
      }
      if (goBtn) {
        var rr = st.results.filter(function (x) { return x.b.code === goBtn.dataset.code; })[0];
        if (!rr) return;
        TR.theater.open(rr.b);
        if (TR.switchView) TR.switchView('theater');
      }
    });
    if (list) list.addEventListener('change', function (e) {
      var box = e.target.closest('.dg-keep');
      if (!box) return;
      var r = st.results.filter(function (x) { return x.b.code === box.dataset.code; })[0];
      if (!r) return;
      if (box.checked) {
        if (!isKept(r.b.name)) st.keep.push({ name: r.b.name, code: r.b.code, score: r.b.score, stage: r.ev.stats.stage, ret: +r.ev.stats.ret.toFixed(1), at: Date.now() });
      } else {
        st.keep = st.keep.filter(function (x) { return x.name !== r.b.name; });
      }
      saveKeep();
      toast(box.checked ? '已保留：' + r.b.name : '已取消保留');
    });

    var stratHost = $('stratList');
    if (stratHost) stratHost.addEventListener('click', function (e) {
      var card = e.target.closest('.st-card');
      var act = e.target.closest('[data-act]');
      if (!card || !act) return;
      var name = card.dataset.name;
      if (act.dataset.act === 'keep') {
        var on = !TR.strategy.isKept(name);
        TR.strategy.keep(name, on);
        renderStrategy();
      }
      if (act.dataset.act === 'del') {
        TR.strategy.remove(name);
        delete st.backtests[name];
        renderStrategy();
        toast('已删除策略');
      }
      if (act.dataset.act === 'bt') {
        if (!st.pool.length) { toast('先挖掘一组题材'); return; }
        backtestAll(false);
        toast('回测完成');
      }
    });
    var aiS = $('stratAi');
    if (aiS) aiS.addEventListener('click', aiStrats);
    var seedBtn = $('stratSeed');
    if (seedBtn) seedBtn.addEventListener('click', function () {
      TR.strategy.resetSeeds();
      st.backtests = {};
      renderStrategy();
      if (st.pool.length) backtestAll(false);
      toast('已恢复内置策略');
    });
    var auto = $('autoKeep');
    if (auto) {
      auto.addEventListener('click', function (e) {
        var b = e.target.closest('.seg');
        if (!b) return;
        var v = +b.dataset.val;
        TR.data.saveCfg({ autoKeep: v });
        Array.prototype.forEach.call(auto.querySelectorAll('.seg'), function (x) { x.classList.toggle('on', x === b); });
        toast(v ? '回测后将自动保留前 2 条优质策略' : '已关闭自动保留');
      });
    }
  }

  function boot(state) {
    loadKeep();
    if (!st.booted) { bind(); st.booted = true; }
    if (state && state.boards) {
      st.boards = state.boards;
      chips();
      renderChipsCount();
    }
    renderStrategy();
    var auto = $('autoKeep');
    if (auto) Array.prototype.forEach.call(auto.querySelectorAll('.seg'), function (b) {
      b.classList.toggle('on', +b.dataset.val === (TR.data.CFG.autoKeep ? 1 : 0));
    });
    saveKeep();
    if (TR.setup) TR.setup.refreshBadge();
  }

  TR.dig = { boot: boot, state: st, dig: dig, backtestAll: backtestAll };
})(window);
