/* 扫描层：AI 实时扫描动效、终端日志流、K 线弹幕、启动动画 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};
  var TR = global.TR;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function motionOn() {
    var cfg = TR.data && TR.data.CFG;
    return !(cfg && cfg.motion === 0);
  }

  var st = { scanning: false, pct: 0, lastAt: 0, boards: [], booted: false };

  /* ---------- 终端日志流（全宽横向电报） ---------- */
  var TERM_MAX = 70;
  var wireN = 0;
  function now() {
    var t = new Date();
    function p(v) { return v < 10 ? '0' + v : String(v); }
    return p(t.getHours()) + ':' + p(t.getMinutes()) + ':' + p(t.getSeconds());
  }

  function typeText(el, text, host) {
    if (!el) return;
    if (!motionOn() || text.length > 90) { el.textContent = text; return; }
    var i = 0;
    el.textContent = '';
    (function tick() {
      i += 1;
      el.textContent = text.slice(0, i);
      if (host) host.scrollLeft = host.scrollWidth;
      if (i < text.length) el._tm = setTimeout(tick, 11);
    })();
  }

  function log(text, cls) {
    var host = $('termBody');
    if (!host) return;
    var row = document.createElement('div');
    row.className = 'term-line' + (cls ? ' ' + cls : '');
    row.innerHTML = '<i>' + now() + '</i><span></span>';
    host.appendChild(row);
    typeText(row.querySelector('span'), String(text), host);
    while (host.children.length > TERM_MAX) {
      var first = host.firstChild;
      var sp = first.querySelector && first.querySelector('span');
      if (sp && sp._tm) clearTimeout(sp._tm);
      host.removeChild(first);
    }
    host.scrollLeft = host.scrollWidth;
    wireN += 1;
    var cnt = $('wireCount');
    /* 统计的是终端日志行数（含系统状态与消息），与消息矩阵的 A/B/C 条数不是同一口径 */
    if (cnt) cnt.textContent = wireN + ' 行';
  }

  /* ---------- AI 思考流 ---------- */
  var THINK = [
    '扫描全市场概念 · 比对资金与热度差额…',
    '识别放量、跳空、新高与滞涨结构…',
    '把 A 级消息挂回题材 K 线验证…',
    '排序待引爆题材 · 计算赔率与回撤…',
    '对齐消息强度分位 · 校准 A/B/C 阈值…'
  ];
  var thinkTimer = null, thinkI = 0;

  function playThink() {
    var el = $('aiThink');
    if (!el || thinkTimer) return;
    thinkTimer = setInterval(function () {
      if (document.hidden) return;
      thinkI = (thinkI + 1) % THINK.length;
      el.textContent = THINK[thinkI];
      el.style.animation = 'none';
      void el.offsetWidth;
      el.style.animation = '';
    }, 3800);
  }

  /* ---------- AI 一键速报 ---------- */
  /* 汇总当前市场统计与消息分级，作为速报的唯一数据来源 */
  function marketStats() {
    var boards = (TR.state && TR.state.boards) || [];
    var n = boards.length;
    var up = 0, sum = 0;
    boards.forEach(function (b) { if (b.chg > 0) up++; sum += (+b.chg || 0); });
    var upRatio = n ? up / n * 100 : 0;
    var avg = n ? sum / n : 0;
    var temp = Math.max(0, Math.min(100, 18 + upRatio * 0.62 + avg * 6.2));
    var sorted = boards.slice().sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    var top = sorted[0] || null;
    var seeds = boards.filter(function (b) { return b.phase === 'seed'; }).length;
    var riskN = boards.filter(function (b) { return b.phase === 'risk'; }).length;

    var f = TR.feed && TR.feed.state;
    var rec = f ? f.corpus.slice(0, f.cursor) : [];
    var cnt = { A: 0, B: 0, C: 0 }, hit = {};
    rec.forEach(function (m) {
      cnt[m.level] = (cnt[m.level] || 0) + 1;
      if (m.level === 'A') hit[m.theme] = (hit[m.theme] || 0) + 1;
    });
    var hitTop = Object.keys(hit).sort(function (a, b) { return hit[b] - hit[a]; })[0] || '';
    var poolN = document.querySelectorAll('#fzPool .fz-blk').length;
    var hotMsg = rec.filter(function (m) { return m.level === 'A'; }).slice(-4)
      .map(function (m) { return m.theme; });

    return {
      n: n, upRatio: +upRatio.toFixed(0), avg: +avg.toFixed(2), temp: +temp.toFixed(0),
      top: top ? { name: top.name, score: Math.round(top.score || 0), heat: Math.round(top.heat || 0), chg: +(+top.chg || 0).toFixed(2), phase: top.phase } : null,
      seeds: seeds, riskN: riskN,
      msgs: cnt, pool: poolN, hitTop: hitTop, hotMsg: hotMsg
    };
  }

  function localReport(s) {
    var lines = [];
    if (s.top) {
      lines.push({ t: '主线', x: s.top.name + ' 综合 ' + s.top.score + ' · 热度 ' + s.top.heat +
        ' · ' + (s.top.chg > 0 ? '+' : '') + s.top.chg + '%' });
    }
    lines.push({ t: '情绪', x: s.n + ' 个概念 ' + s.upRatio + '% 上涨 · 均涨 ' +
      (s.avg >= 0 ? '+' : '') + s.avg + '% · 温度 ' + s.temp });
    lines.push({ t: '消息', x: 'A级 ' + s.msgs.A + ' / B级 ' + s.msgs.B + ' / C级 ' + s.msgs.C +
      ' 条 · 共 ' + (s.msgs.A + s.msgs.B + s.msgs.C) + ' 条 · 优质积木 ' + s.pool + ' 块' });
    if (s.hitTop) lines.push({ t: '共振', x: s.hitTop + ' 消息密度最高 · 优先回看其量价' });
    if (s.seeds) lines.push({ t: '埋伏', x: s.seeds + ' 个板块待引爆 · 关注放量启动' });
    if (s.riskN) lines.push({ t: '风险', x: s.riskN + ' 个板块高位 · 高潮后防回落' });
    return {
      headline: '情绪 ' + s.temp + ' 分 · ' + (s.top ? s.top.name + '领跑' : '暂无主线'),
      lines: lines.slice(0, 5)
    };
  }

  function renderReport(rep, meta) {
    var host = $('wireReport');
    if (!host) return;
    var html = '<div class="wr-head"><b>AI 速报</b><em>' + esc(meta) + '</em><button id="wrClose">收起</button></div>';
    if (rep.headline) html += '<div class="wr-lead">' + esc(rep.headline) + '</div>';
    (rep.lines || []).forEach(function (l, i) {
      html += '<div class="wr-line' + (i === 0 ? ' hot' : '') + '" style="animation-delay:' + (i * 60) + 'ms">' +
        '<b>' + esc(l.t) + '</b><span>' + esc(l.x) + '</span></div>';
    });
    host.innerHTML = html;
    host.classList.add('on');
    var cl = $('wrClose');
    if (cl) cl.addEventListener('click', function () { host.classList.remove('on'); });
  }

  var repBusy = false;
  function report() {
    if (repBusy) return;
    var s = marketStats();
    var btn = $('aiReport'), host = $('wireReport');
    if (!s.n) { log('行情尚未就绪，稍候再生成速报', 'warn'); return; }
    repBusy = true;
    if (btn) { btn.disabled = true; btn.textContent = '分析中…'; }
    if (host) {
      host.classList.add('on');
      host.innerHTML = '<div class="wr-head"><b>AI 速报</b><em>正在归纳主线与消息强度…</em></div>';
    }
    log('AI 速报：归纳主线 / 情绪 / 消息强度…', 'ai');

    function done(rep, src, note) {
      repBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'AI 一键速报'; }
      var meta = now() + ' · ' + s.n + ' 概念 · ' + (src === 'ai' ? 'DeepSeek' : '本地引擎') + (note ? ' · ' + note : '');
      renderReport(rep, meta);
      log('速报生成：' + rep.headline, 'ok');
    }

    if (TR.ai && TR.ai.hasKey && TR.ai.hasKey() && TR.ai.report) {
      TR.ai.report(s).then(function (rep) { done(rep, 'ai'); })
        .catch(function (e) {
          done(localReport(s), 'local', e && e.code === 'timeout' ? 'AI 超时' : 'AI 不可用');
        });
    } else {
      setTimeout(function () { done(localReport(s), 'local', '未配置 Key'); }, 460);
    }
  }

  /* ---------- K 线弹幕 ---------- */
  function dm(items) {
    var host = $('dmLayer');
    if (!host) return;
    if (!items || !items.length) { host.innerHTML = ''; return; }
    var tracks = 2, out = '';
    for (var k = 0; k < tracks; k++) {
      var seg = items.filter(function (_, i) { return i % tracks === k; });
      if (!seg.length) seg = items;
      var html = seg.map(function (d) {
        return '<span class="dm-item s' + (d.lvl || 1) + '"><b>' + esc(d.tag) + '</b>' +
          esc(d.text) + '</span>';
      }).join('');
      out += '<div class="dm-track t' + k + '" style="animation-duration:' + (k ? 46 : 34) + 's">' +
        html + html + '</div>';
    }
    host.innerHTML = out;
  }

  /* ---------- 扫描面板 ---------- */
  function renderHits(list) {
    var host = $('scanHits');
    if (!host) return;
    var hits = list.filter(function (b) { return b.chg > -1.5; })
      .sort(function (a, b) { return b.score - a.score; }).slice(0, 5);
    host.innerHTML = hits.map(function (b, i) {
      return '<button class="scan-hit' + (b.chg < 0 ? ' neg' : '') + '" data-code="' + esc(b.code) + '"' +
        ' style="animation-delay:' + (i * 70) + 'ms">' +
        '<b>' + esc(b.name) + '</b><u>' + esc(b.phase === 'seed' ? '待引爆' : b.phase === 'res' ? '主攻' : b.phase === 'risk' ? '高位' : '观察') + '</u>' +
        '<i>' + (b.chg > 0 ? '+' : '') + Number(b.chg).toFixed(2) + '%</i></button>';
    }).join('');
    return hits;
  }

  function setRows(list) {
    var hitEl = $('scanHit'), heatEl = $('scanHeat'), topEl = $('scanTop');
    var avg = list.reduce(function (a, b) { return a + (b.heat || 0); }, 0) / (list.length || 1);
    var top = list.slice().sort(function (a, b) { return b.score - a.score; })[0];
    var hitN = list.filter(function (b) { return b.chg > -1.5; }).length;
    if (hitEl) hitEl.textContent = hitN + ' 个';
    if (heatEl) heatEl.textContent = avg.toFixed(0);
    if (topEl) topEl.textContent = top ? top.name : '--';
  }

  function scanOnce(silent) {
    var list = (TR.state && TR.state.boards) || [];
    if (!list.length || st.scanning) return;
    st.scanning = true;
    var bar = $('scanBar'), num = $('scanNum'), pctEl = $('scanPct'), note = $('scanNote');
    var t0 = (global.performance && performance.now) ? performance.now() : Date.now();
    var dur = silent ? 1500 : 2600;
    function clock() { return (global.performance && performance.now) ? performance.now() : Date.now(); }
    function frame() {
      var p = Math.min(1, (clock() - t0) / dur);
      st.pct = Math.round(p * 100);
      if (pctEl) pctEl.textContent = st.pct + '%';
      if (bar) bar.style.width = st.pct + '%';
      if (num) num.textContent = Math.round(p * list.length) + '/' + list.length;
      if (p < 1) requestAnimationFrame(frame);
      else done();
    }
    function done() {
      st.scanning = false;
      st.lastAt = Date.now();
      var hits = renderHits(list) || [];
      setRows(list);
      if (note) {
        note.textContent = '已扫描 ' + list.length + ' 个概念，' + hits.length +
          ' 个题材出现量价共振；点上方按钮可直接进入挖掘与回测。';
      }
      log('扫描完成：' + list.length + ' 个概念 · 命中 ' + hits.length + ' 个共振题材', 'ok');
      if (hits[0]) log('最强题材 ' + hits[0].name + ' 综合分 ' + Math.round(hits[0].score) +
        ' · 热度 ' + Math.round(hits[0].heat || 0), 'hot');
    }
    requestAnimationFrame(frame);
  }

  function onData(state) {
    var list = (state && state.boards) || [];
    if (!list.length) return;
    st.boards = list;
    /* 60 秒刷新时不必每次都播放整段扫描 */
    scanOnce(Date.now() - st.lastAt < 20000);
    renderOpp();
  }

  /* ---------- 机会总结屏 ---------- */
  var oppSt = { hist: [], last: 0, timer: null };
  var GRADE_META = {
    S: { c: '#ffd76a', t: '主线与消息共振，结构最强' },
    A: { c: '#ff3b5c', t: '主线清晰，量价与资金同步' },
    B: { c: '#00e5ff', t: '机会中性偏暖，等放量确认' },
    C: { c: '#8fa3c8', t: '机会偏少，轮动偏快' },
    D: { c: '#59688a', t: '机会稀缺，多看少动' }
  };

  function setTxt(id, v) { var el = $(id); if (el) el.textContent = v; }

  function gradeOf(v) {
    return v >= 82 ? 'S' : v >= 70 ? 'A' : v >= 58 ? 'B' : v >= 46 ? 'C' : 'D';
  }

  function computeOpp() {
    var boards = (TR.state && TR.state.boards) || [];
    if (!boards.length) return null;
    var up = 0, sum = 0;
    boards.forEach(function (b) { if (b.chg > 0) up++; sum += (+b.chg || 0); });
    var n = boards.length;
    var upRatio = up / n * 100;
    var avg = sum / n;
    var temp = Math.max(0, Math.min(100, 18 + upRatio * 0.62 + avg * 6.2));
    var sorted = boards.slice().sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    var lead = sorted[0] || null;

    var f = TR.feed && TR.feed.state;
    var rec = f ? f.corpus.slice(0, f.cursor) : [];
    var aN = 0, bN = 0;
    rec.forEach(function (m) { if (m.level === 'A') aN++; else if (m.level === 'B') bN++; });
    var pool = document.querySelectorAll('#fzPool .fz-blk').length;
    var msgHeat = Math.min(100, aN * 10 + bN * 3 + pool * 1.1);

    var leadScore = lead ? (+lead.score || 0) : 0;
    var score = Math.round(upRatio * 0.33 + leadScore * 0.32 + temp * 0.17 + msgHeat * 0.18);
    score = Math.max(0, Math.min(99, score));
    return {
      score: score, grade: gradeOf(score), temp: Math.round(temp), lead: lead,
      top: sorted.slice(0, 3), upRatio: Math.round(upRatio),
      aN: aN, bN: bN, pool: pool
    };
  }

  function renderOpp() {
    var o = computeOpp();
    if (!o) return;
    var meta = GRADE_META[o.grade];
    var ring = $('oppRing'), core = $('oppCore'), g = $('oppGrade');
    if (ring) {
      ring.style.setProperty('--op', o.score);
      ring.style.setProperty('--c', meta.c);
    }
    if (g && g.textContent !== o.grade) {
      g.textContent = o.grade;
      if (core && motionOn()) {
        core.classList.remove('pop');
        void core.offsetWidth;
        core.classList.add('pop');
      }
    }
    setTxt('oppScore', o.score);
    setTxt('oppTemp', o.temp);
    setTxt('oppMain', o.lead ? o.lead.name : '--');
    setTxt('oppAt', now());

    var d = oppSt.last ? o.score - oppSt.last : 0;
    var delta = $('oppDelta');
    if (delta) {
      delta.textContent = d > 0 ? '↑ +' + d : d < 0 ? '↓ ' + d : '持平';
      delta.className = d > 0 ? 'up' : d < 0 ? 'down' : '';
    }
    oppSt.last = o.score;

    oppSt.hist.push(o.score);
    if (oppSt.hist.length > 22) oppSt.hist.shift();
    var spark = $('oppSpark');
    if (spark) {
      spark.innerHTML = oppSt.hist.map(function (v) {
        return '<i class="' + (v >= 70 ? 's' : '') + '" style="height:' + Math.max(8, Math.min(100, v)) + '%"></i>';
      }).join('');
    }

    var vd = $('oppVerdict');
    if (vd) {
      vd.innerHTML = '<b>' + o.grade + ' 级</b> · ' + meta.t +
        (o.lead ? '，领先 <b>' + esc(o.lead.name) + '</b>' : '，等待主线') + '。';
    }
    var ranks = $('oppRanks');
    if (ranks) {
      ranks.innerHTML = o.top.map(function (b, i) {
        var chg = +(+b.chg || 0);
        return '<div class="opp-rank"><b>' + (i + 1) + '</b><span>' + esc(b.name) + '</span>' +
          '<i>' + Math.round(b.score || 0) + '</i><em class="' + (chg >= 0 ? 'c-up' : 'c-down') + '">' +
          (chg > 0 ? '+' : '') + chg.toFixed(2) + '%</em></div>';
      }).join('');
    }
  }

  function startOpp() {
    renderOpp();
    if (oppSt.timer) return;
    oppSt.timer = setInterval(function () {
      if (document.hidden) return;
      renderOpp();
    }, 5000);
  }

  /* ---------- 启动动画 ---------- */
  function boot() {
    playThink();
    startOpp();
    var el = $('boot');
    if (!el || st.booted) return;
    st.booted = true;
    var bar = $('bootBar'), txt = $('bootTxt');
    var msgs = ['初始化题材扫描引擎…', '加载概念板块快照…', '构建量价事件特征…', '准备 AI 推演通道…'];
    var t0 = Date.now(), dur = 1500;
    function frame() {
      var p = Math.min(1, (Date.now() - t0) / dur);
      if (bar) bar.style.width = (p * 100) + '%';
      if (txt) txt.textContent = msgs[Math.min(3, Math.floor(p * 4))];
      if (p < 1) requestAnimationFrame(frame);
      else if (motionOn()) {
        el.classList.add('done');
        setTimeout(function () { el.style.display = 'none'; }, 520);
      } else { el.style.display = 'none'; }
    }
    requestAnimationFrame(frame);
  }

  function bind() {
    var host = $('scanHits');
    if (host && !host._b) {
      host._b = true;
      host.addEventListener('click', function (e) {
        var btn = e.target.closest('.scan-hit');
        if (!btn) return;
        var list = (TR.state && TR.state.boards) || [];
        var b = list.filter(function (x) { return x.code === btn.dataset.code; })[0];
        if (!b) return;
        if (TR.theater && TR.theater.open) TR.theater.open(b);
        if (global.scrollTo) global.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  TR.scan = { log: log, dm: dm, scanOnce: scanOnce, onData: onData, boot: boot, bind: bind, report: report, state: st };
})(window);
