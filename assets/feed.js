/* 消息层：A/B/C 分级接收矩阵、掉落动画、历史扫描与效果推演（示例语料） */
(function (global) {
  'use strict';
  global.TR = global.TR || {};
  var TR = global.TR;

  function $(id) { return document.getElementById(id); }
  function setText(id, t) { var el = $(id); if (el) el.textContent = t; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function hhmm(ts) { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function ymd(d) { return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }
  function shortDate(d) { return String(d || '').slice(4, 6) + '/' + String(d || '').slice(6, 8); }
  function pct(v) { return v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'; }

  var CH = ['财联社', '电报', '公告', '研报'];
  var KWS = ['订单', '产能', '国产替代', '排产', '招标', '涨价', '扩产', '渗透率'];
  var LINES = [
    '盘中异动，多股快速拉升，量能较昨日放大 {vr} 倍',
    '产业链调研：{kw}环节排产环比提升，价格小幅上行',
    '机构称{kw}需求超预期，关注核心供应商弹性',
    '龙头公告拟加码{kw}产线，产能规划上调',
    '招标落地：{kw}项目中标金额超预期',
    '资金面：主力净流入居前，融资余额连续三日回升',
    '券商上调行业评级，看好{kw}景气延续',
    '海外大厂上调资本开支，{kw}供应链受益'
  ];

  var st = {
    corpus: [], boards: [], booted: false, live: false, timer: null, seq: 0,
    thA: 82, thB: 62, analyzed: false, playing: false, playTimer: null,
    mode: 'hist', kline: {}, kp: {}, scanToken: 0,
    cursor: 0, flowTimer: null, speed: 1
  };
  var STACK_CAP = 7;
  var POOL_CAP = 72;

  /* 积木节奏：1× / 2× / 4×，数字越大积木出现越快 */
  function flowMs() { return Math.max(220, Math.round(2100 / (st.speed || 1))); }
  function liveMs() { return Math.max(900, Math.round(4200 / (st.speed || 1))); }

  /* 已接收（演练推进到当前位置）的消息切片 */
  function received() { return st.corpus.slice(0, st.cursor); }

  function hashStr(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
    return h;
  }

  function themePool() {
    var pool = (st.boards || []).filter(function (b) { return TR.data.resolveThs(b.name); });
    if (!pool.length) {
      pool = ['CPO概念', '存储芯片', '人形机器人', '固态电池', '低空经济', '算力租赁', '稀土永磁', '半导体设备']
        .map(function (n) { return { name: n, code: 'fz_' + n }; });
    }
    return pool.slice(0, 10);
  }

  function levelOf(score) { return score >= st.thA ? 'A' : score >= st.thB ? 'B' : 'C'; }

  function makeText(theme) {
    var kw = KWS[Math.floor(Math.random() * KWS.length)];
    var line = LINES[Math.floor(Math.random() * LINES.length)];
    return '【' + theme + '】' + line.replace(/\{kw\}/g, kw).replace(/\{vr\}/g, (1.2 + Math.random() * 2.4).toFixed(1));
  }

  function makeScore() { return Math.round(Math.min(98, Math.max(38, 58 + (Math.random() - 0.5) * 64))); }

  function tradingDays(n) {
    var out = [], d = new Date();
    d.setDate(d.getDate() - 1);
    while (out.length < n) {
      var w = d.getDay();
      if (w !== 0 && w !== 6) out.push(ymd(d));
      d.setDate(d.getDate() - 1);
    }
    return out.reverse();
  }

  function buildCorpus() {
    var days = tradingDays(8);
    var pool = themePool();
    var out = [];
    days.forEach(function (date) {
      var n = 4 + Math.floor(Math.random() * 3);
      for (var i = 0; i < n; i++) {
        var theme = pool[Math.floor(Math.random() * pool.length)].name;
        var base = new Date(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8),
          9 + Math.floor(Math.random() * 5), Math.floor(Math.random() * 60));
        var score = makeScore();
        var m = {
          id: 'M' + (++st.seq), ts: base.getTime(), date: date, time: hhmm(base),
          ch: CH[Math.floor(Math.random() * CH.length)], theme: theme,
          score: score, level: levelOf(score), text: makeText(theme)
        };
        out.push(m);
      }
    });
    out.sort(function (a, b) { return a.ts - b.ts; });
    st.corpus = out;
    st.analyzed = false;
    st.kline = {};
    st.kp = {};
    st.cursor = Math.max(0, out.length - 36);
    return out;
  }

  /* ---------- 接收矩阵 ---------- */
  function counts() {
    var c = { A: 0, B: 0, C: 0 };
    received().forEach(function (m) { c[m.level] += 1; });
    return c;
  }

  function cardHtml(m, delay) {
    /* 与积木同源的色相：同一题材卡片与积木颜色一致，整体更鲜艳 */
    var h = hashStr(m.theme) % 360;
    return '<button class="fz-card c' + m.level + '" data-id="' + m.id + '"' +
      ' style="--h:' + h + ';animation-delay:' + (delay || 0) + 'ms">' +
      '<span class="fz-top"><i>' + m.level + '</i><b>' + esc(m.ch) + '</b><time>' + m.time + '</time></span>' +
      '<span class="fz-p">' + esc(m.text) + '</span>' +
      '<span class="fz-foot"><span>' + esc(m.theme) + '</span><em>' + shortDate(m.date) + '</em></span></button>';
  }

  function laneHtml(level) {
    var list = received().filter(function (m) { return m.level === level; })
      .sort(function (a, b) { return b.ts - a.ts; }).slice(0, STACK_CAP);
    return list.map(function (m, i) { return cardHtml(m, i * 50); }).join('') ||
      '<div class="fz-empty">暂无 ' + level + ' 级消息</div>';
  }

  function renderLanes() {
    ['A', 'B', 'C'].forEach(function (lv) {
      var host = $('fzStack' + lv);
      if (host) host.innerHTML = laneHtml(lv);
    });
  }

  function renderCounts() {
    var c = counts();
    setText('fzA', c.A); setText('fzB', c.B); setText('fzC', c.C);
    setText('fzLnA', c.A + ' 条'); setText('fzLnB', c.B + ' 条'); setText('fzLnC', c.C + ' 条');
  }

  function renderTicker() {
    var host = $('fzTrack');
    if (!host) return;
    var list = received().slice(-14);
    var html = list.map(function (m) {
      return '<span class="fz-tk ' + m.level.toLowerCase() + '"><i>' + m.level + '</i>' +
        shortDate(m.date) + ' ' + esc(m.theme) + ' · ' + esc(m.text.replace(/^【[^】]+】/, '')) + '</span>';
    }).join('');
    host.innerHTML = html + html;
  }

  /* ---------- 优质消息积木池 ---------- */
  function qualify(m) { return m.level === 'A' || (m.level === 'B' && m.score >= st.thB + 8); }

  function poolList() {
    return received().filter(qualify).slice(-POOL_CAP);
  }

  function blockHtml(m) {
    var h = hashStr(m.theme) % 360;
    return '<button class="fz-blk c' + m.level + '" style="--h:' + h + '" data-theme="' + esc(m.theme) + '"' +
      ' title="' + esc(m.level + ' · ' + shortDate(m.date) + ' ' + m.time + ' · ' + m.theme + ' · ' + m.text) + '">' +
      m.level + '</button>';
  }

  /* reset=true 重建整池；否则只追加最新一块，避免整池重复播放入场动画 */
  function renderPool(reset, m) {
    var host = $('fzPool');
    if (!host) return;
    if (reset) {
      var list = poolList();
      host.innerHTML = list.map(blockHtml).join('');
      setText('fzPoolN', list.length + ' 块');
      return;
    }
    if (!m || !qualify(m)) return;
    var box = document.createElement('div');
    box.innerHTML = blockHtml(m);
    var el = box.firstChild;
    el.classList.add('new');
    host.appendChild(el);
    while (host.children.length > POOL_CAP) host.removeChild(host.firstChild);
    setText('fzPoolN', host.children.length + ' 块');
    if (TR.scan && host.children.length % 8 === 0) TR.scan.log('优质消息积木 +1 · 累计 ' + host.children.length + ' 块', 'ok');
  }

  function dropMsg(m) {
    var host = $('fzStack' + m.level);
    if (!host) return;
    var empty = host.querySelector('.fz-empty');
    if (empty) host.innerHTML = '';
    host.insertAdjacentHTML('afterbegin', cardHtml(m, 0));
    while (host.children.length > STACK_CAP) host.removeChild(host.lastChild);
    if (host.scrollTop > 0) host.scrollTop = 0;
    renderPool(false, m);
  }

  /* ---------- 效果测量 ---------- */
  function ensureKl(theme) {
    if (st.kline[theme]) return Promise.resolve(st.kline[theme]);
    if (!st.kp[theme]) {
      st.kp[theme] = TR.data.fetchCandles({ name: theme }, '01').then(function (cs) {
        st.kline[theme] = cs || [];
        return st.kline[theme];
      }).catch(function () {
        st.kline[theme] = [];
        return [];
      });
    }
    return st.kp[theme];
  }

  function fwd(m) {
    var cs = st.kline[m.theme];
    if (!cs || !cs.length) return null;
    var i = -1;
    for (var k = 0; k < cs.length; k++) { if (cs[k].d >= m.date) { i = k; break; } }
    if (i < 0 || i >= cs.length - 1) return null;
    var base = cs[i].c;
    function ret(n) {
      return i + n < cs.length ? +(((cs[i + n].c - base) / base) * 100).toFixed(2) : null;
    }
    return { r1: ret(1), r3: ret(3), r5: ret(5) };
  }

  function levelStats(level) {
    var all = st.corpus.filter(function (m) { return m.level === level; });
    var done = all.filter(function (m) { return m.fwd; });
    function avg(k) {
      var a = done.map(function (m) { return m.fwd[k]; }).filter(function (v) { return v != null; });
      return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null;
    }
    var r3 = done.map(function (m) { return m.fwd.r3; }).filter(function (v) { return v != null; });
    return {
      total: all.length, n: r3.length, r1: avg('r1'), r3: avg('r3'), r5: avg('r5'),
      win: r3.length ? r3.filter(function (v) { return v > 0; }).length / r3.length * 100 : null
    };
  }

  /* ---------- 扫描台 ---------- */
  function renderSummary() {
    var host = $('fdSum');
    if (!host) return;
    var c = counts(), a = levelStats('A'), b = levelStats('B'), cc = levelStats('C');
    var r3s = [];
    [a, b, cc].forEach(function (s) { if (s.r3 != null) r3s.push(s.r3); });
    var wins = [a, b, cc].map(function (s) { return s.win; }).filter(function (v) { return v != null; });
    var avgR3 = r3s.length ? r3s.reduce(function (x, y) { return x + y; }, 0) / r3s.length : null;
    var winAvg = wins.length ? wins.reduce(function (x, y) { return x + y; }, 0) / wins.length : null;
    host.innerHTML =
      '<div><b>' + st.corpus.length + '</b><span>消息总数</span></div>' +
      '<div><b class="lv-a">' + c.A + ' / ' + c.B + ' / ' + c.C + '</b><span>A / B / C</span></div>' +
      '<div><b class="' + (avgR3 != null && avgR3 >= 0 ? 'up' : 'down') + '">' + pct(avgR3) + '</b><span>平均 T+3</span></div>' +
      '<div><b>' + (winAvg == null ? '—' : winAvg.toFixed(0) + '%') + '</b><span>T+3 胜率</span></div>';
  }

  function renderLevels() {
    var host = $('fdLevels');
    if (!host) return;
    var maxAbs = 1;
    var rows = ['A', 'B', 'C'].map(function (lv) { return { lv: lv, s: levelStats(lv) }; });
    rows.forEach(function (r) { if (r.s.r3 != null) maxAbs = Math.max(maxAbs, Math.abs(r.s.r3)); });
    host.innerHTML = rows.map(function (r) {
      var s = r.s;
      var w = s.r3 == null ? 0 : Math.max(4, Math.abs(s.r3) / maxAbs * 100);
      return '<div class="fd-lv ' + r.lv.toLowerCase() + '">' +
        '<span class="tag">' + r.lv + '</span>' +
        '<span class="col"><i>' + s.total + '</i><span>条数</span></span>' +
        '<span class="col"><i>' + pct(s.r1) + '</i><span>T+1</span></span>' +
        '<span class="col"><i class="' + (s.r3 != null && s.r3 >= 0 ? 'up' : 'down') + '">' + pct(s.r3) + '</i><span>T+3</span></span>' +
        '<span class="col"><i>' + pct(s.r5) + '</i><span>T+5</span></span>' +
        '<span class="col"><i>' + (s.win == null ? '—' : s.win.toFixed(0) + '%') + '</i><span>胜率</span></span>' +
        '<span class="bar"><i style="width:' + w.toFixed(1) + '%"></i></span>' +
        '</div>';
    }).join('');
  }

  function renderList() {
    var host = $('fdList');
    if (!host) return;
    var list = st.corpus.slice().sort(function (a, b) { return b.ts - a.ts; }).slice(0, 48);
    host.innerHTML = list.map(function (m, i) {
      var f = m.fwd, rv = '', cls = '';
      if (f && f.r3 != null) { rv = pct(f.r3); cls = f.r3 >= 0 ? 'pos' : 'neg'; }
      else if (f && f.r1 != null) { rv = pct(f.r1); cls = f.r1 >= 0 ? 'pos' : 'neg'; }
      else rv = m.live ? '监控中' : '待观察';
      return '<button class="fd-row ' + m.level.toLowerCase() + '" data-id="' + m.id + '"' +
        ' style="animation-delay:' + Math.min(i * 18, 320) + 'ms">' +
        '<span class="lv">' + m.level + '</span>' +
        '<span class="t">' + shortDate(m.date) + ' ' + m.time + '</span>' +
        '<span class="tx">' + esc(m.text) + '</span>' +
        '<span class="th">' + esc(m.theme) + '</span>' +
        '<span class="rv ' + cls + '">' + rv + '</span></button>';
    }).join('');
    setText('fdMeta', '共 ' + st.corpus.length + ' 条 · 阈值 A≥' + st.thA + ' / B≥' + st.thB +
      ' · 已匹配 ' + st.corpus.filter(function (m) { return m.fwd; }).length + ' 条 K 线');
  }

  function scanHistory() {
    if (!st.corpus.length) buildCorpus();
    var token = ++st.scanToken;
    var themes = {};
    st.corpus.forEach(function (m) { themes[m.theme] = 1; });
    var keys = Object.keys(themes).slice(0, 12);
    var loaded = 0;
    setText('fdMeta', '拉取题材 K 线 0/' + keys.length + '…');
    var jobs = keys.map(function (k) {
      return ensureKl(k).then(function () {
        loaded += 1;
        setText('fdMeta', '拉取题材 K 线 ' + loaded + '/' + keys.length + '…');
      });
    });
    return Promise.all(jobs).then(function () {
      if (token !== st.scanToken) return;
      st.corpus.forEach(function (m) { m.fwd = fwd(m); });
      st.analyzed = true;
      renderSummary(); renderLevels(); renderList();
      if (TR.scan) {
        var c = counts();
        TR.scan.log('消息扫描完成 · 共 ' + st.corpus.length + ' 条 · A ' + c.A + ' / B ' + c.B + ' / C ' + c.C, 'ok');
        var a = levelStats('A');
        if (a.r3 != null) TR.scan.log('A 级消息 T+3 平均 ' + pct(a.r3) + ' · 胜率 ' + a.win.toFixed(0) + '%', 'hot');
      }
    });
  }

  /* ---------- 演练 ---------- */
  function stopPlay() {
    st.playing = false;
    clearInterval(st.playTimer);
    st.playTimer = null;
  }

  function play() {
    if (!st.analyzed) {
      setText('fdPlayText', '正在拉取题材 K 线，完成后自动开始演练…');
      scanHistory().then(function () { setTimeout(play, 120); });
      return;
    }
    if (st.playing) { stopPlay(); setText('fdPlayText', '演练已暂停。'); return; }
    var rows = Array.prototype.slice.call(document.querySelectorAll('#fdList .fd-row')).reverse();
    if (!rows.length) {
      setText('fdPlayText', '暂无可演练的消息。');
      return;
    }
    st.playing = true;
    var i = 0;
    setText('fdPlayText', '演练开始：按时间顺序推演消息发布后的走势…');
    st.playTimer = setInterval(function () {
      Array.prototype.forEach.call(rows, function (r) { r.classList.remove('on'); });
      if (i >= rows.length) {
        stopPlay();
        setText('fdPlayText', '演练结束：可对照上方 A/B/C 表现，调整阈值或重新扫描。');
        return;
      }
      var row = rows[i++];
      row.classList.add('on');
      if (row.scrollIntoView) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      var m = null;
      for (var k = 0; k < st.corpus.length; k++) if (st.corpus[k].id === row.dataset.id) { m = st.corpus[k]; break; }
      if (!m) return;
      var f = m.fwd;
      setText('fdPlayText', '[' + m.level + '] ' + shortDate(m.date) + ' ' + m.time + ' · ' + m.theme + ' · ' +
        (f ? '消息后 T+1 ' + pct(f.r1) + ' / T+3 ' + pct(f.r3) + ' / T+5 ' + pct(f.r5) : '后续行情样本不足'));
      if (m.level === 'A' && TR.scan) TR.scan.log('A 级消息演练 · ' + m.theme + ' · ' + m.text.slice(0, 30), 'hot');
    }, 720);
  }

  /* ---------- 历史演练流 / 实时监控 ---------- */
  function stopFlow() {
    clearInterval(st.flowTimer);
    st.flowTimer = null;
  }

  function flowStep() {
    if (st.live || st.mode === 'live') return;
    if (st.cursor >= st.corpus.length) {
      stopFlow();
      setText('fzFeedState', '历史演练完成 · 转入实时');
      if (TR.scan) TR.scan.log('近 8 日消息演练完成 · 转入实时监控', 'ai');
      startLive();
      return;
    }
    var m = st.corpus[st.cursor];
    st.cursor += 1;
    dropMsg(m);
    renderCounts();
    renderTicker();
    setText('fzFeedState', '演练 ' + shortDate(m.date) + ' ' + m.time);
    if (TR.scan && m.level === 'A') {
      TR.scan.log('接收 A 级消息 · ' + m.theme + ' · ' + m.text.replace(/^【[^】]+】/, '').slice(0, 22), 'hot');
    }
  }

  function startFlow() {
    stopFlow();
    if (st.live || st.cursor >= st.corpus.length) return;
    st.flowTimer = setInterval(flowStep, flowMs());
  }

  function stopLive() {
    st.live = false;
    clearInterval(st.timer);
    st.timer = null;
    var btn = $('feedLive');
    if (btn) { btn.classList.remove('on'); btn.textContent = '实时监控'; }
    if (st.cursor < st.corpus.length) {
      setText('fzFeedState', '历史演练中');
      startFlow();
    } else {
      setText('fzFeedState', '实时监控已暂停');
    }
  }

  function tickLive() {
    var pool = themePool();
    var theme = pool[Math.floor(Math.random() * pool.length)].name;
    var now = new Date();
    var score = makeScore();
    var m = {
      id: 'L' + (++st.seq), ts: now.getTime(), date: ymd(now), time: hhmm(now),
      ch: CH[Math.floor(Math.random() * CH.length)], theme: theme,
      score: score, level: levelOf(score), text: makeText(theme), live: true
    };
    st.corpus.push(m);
    st.cursor = st.corpus.length;
    dropMsg(m);
    renderCounts();
    renderTicker();
    if (st.analyzed) { m.fwd = fwd(m); renderSummary(); renderLevels(); renderList(); }
    if (TR.scan) {
      TR.scan.log((m.level === 'A' ? 'A 级' : m.level === 'B' ? 'B 级' : '') + '消息 · ' + m.theme + ' · ' +
        m.text.replace(/^【[^】]+】/, '').slice(0, 26), m.level === 'A' ? 'hot' : m.level === 'B' ? 'warn' : '');
    }
  }

  function startLive() {
    stopFlow();
    if (st.live) return;
    st.live = true;
    var btn = $('feedLive');
    if (btn) { btn.classList.add('on'); btn.textContent = '监控中…'; }
    setText('fzFeedState', '实时监控中');
    tickLive();
    st.timer = setInterval(tickLive, liveMs());
  }

  /* ---------- 阈值 ---------- */
  function applyThreshold(a) {
    st.thA = Math.max(50, Math.min(95, Math.round(a)));
    st.thB = Math.max(35, st.thA - 20);
    var slider = $('fdTh');
    if (slider) slider.value = st.thA;
    setText('fdThV', st.thA);
    setText('fdThB', 'B≥' + st.thB);
    st.corpus.forEach(function (m) { m.level = levelOf(m.score); });
    renderLanes(); renderCounts(); renderTicker(); renderPool(true);
    if (st.analyzed) { renderSummary(); renderLevels(); renderList(); }
  }

  function calibrate() {
    var scores = st.corpus.map(function (m) { return m.score; }).sort(function (a, b) { return a - b; });
    if (!scores.length) return;
    function q(p) { return scores[Math.min(scores.length - 1, Math.floor(scores.length * p))]; }
    var a = Math.max(60, Math.min(94, q(0.82)));
    applyThreshold(a);
    st.thB = Math.max(35, Math.min(st.thA - 12, q(0.55)));
    setText('fdThB', 'B≥' + st.thB);
    st.corpus.forEach(function (m) { m.level = levelOf(m.score); });
    renderLanes(); renderCounts(); renderTicker(); renderPool(true);
    if (st.analyzed) { renderSummary(); renderLevels(); renderList(); }
    if (TR.scan) TR.scan.log('自动校准阈值：A≥' + st.thA + ' / B≥' + st.thB + '（按消息强度分位）', 'ai');
    if (TR.render && TR.render.toast) TR.render.toast('阈值已校准：A≥' + st.thA);
  }

  /* ---------- 跳转题材 ---------- */
  function openTheme(theme) {
    var b = (st.boards || []).filter(function (x) { return x.name === theme; })[0];
    if (!b && TR.state && TR.state.boards) {
      b = TR.state.boards.filter(function (x) { return x.name === theme; })[0];
    }
    if (!b) b = { name: theme, code: 'fz_' + theme };
    if (TR.closePanel) TR.closePanel();
    if (TR.theater) TR.theater.open(b);
    var el = $('viewTheater');
    if (el && el.scrollIntoView) setTimeout(function () { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  }

  /* ---------- 面板 ---------- */
  function panel() {
    renderSummary(); renderLevels(); renderList();
    var slider = $('fdTh');
    if (slider) slider.value = st.thA;
    setText('fdThV', st.thA);
    setText('fdThB', 'B≥' + st.thB);
    if (!st.analyzed) scanHistory();
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var scan = $('feedScan');
    if (scan) scan.addEventListener('click', function () {
      var zone = $('feedZone');
      if (zone) {
        zone.classList.add('scanning');
        setTimeout(function () { zone.classList.remove('scanning'); }, 1200);
      }
      if (TR.openPanel) TR.openPanel('feed');
    });
    var live = $('feedLive');
    if (live) live.addEventListener('click', function () { if (st.live) stopLive(); else startLive(); });
    var ai = $('feedAi');
    if (ai) ai.addEventListener('click', calibrate);

    var sp = $('fzSpeed');
    if (sp && !sp._b) {
      sp._b = true;
      sp.addEventListener('click', function (e) {
        var btn = e.target.closest('.seg');
        if (!btn) return;
        var v = +btn.dataset.sp || 1;
        if (v === st.speed) return;
        st.speed = v;
        Array.prototype.forEach.call(sp.querySelectorAll('.seg'), function (x) {
          x.classList.toggle('on', x === btn);
        });
        TR.data.saveCfg({ fzSpeed: v });
        if (st.live) {
          clearInterval(st.timer);
          st.timer = setInterval(tickLive, liveMs());
        } else if (st.mode !== 'live') {
          startFlow();
        }
        if (TR.scan) TR.scan.log('积木节奏切换为 ' + v + '×（每条 ' + (flowMs() / 1000).toFixed(1) + ' 秒）', 'ai');
      });
    }
    var cfgSpeed = +((TR.data.CFG && TR.data.CFG.fzSpeed) || 1) || 1;
    st.speed = cfgSpeed;
    if (sp) {
      Array.prototype.forEach.call(sp.querySelectorAll('.seg'), function (x) {
        x.classList.toggle('on', +x.dataset.sp === cfgSpeed);
      });
    }

    var th = $('fdTh');
    if (th) th.addEventListener('input', function () { applyThreshold(+th.value); });
    var fdAi = $('fdAi');
    if (fdAi) fdAi.addEventListener('click', calibrate);
    var run = $('fdRun');
    if (run) run.addEventListener('click', function () { scanHistory(); });
    var playBtn = $('fdPlay');
    if (playBtn) playBtn.addEventListener('click', play);

    var modes = $('fdModes');
    if (modes) modes.addEventListener('click', function (e) {
      var b = e.target.closest('.seg');
      if (!b) return;
      st.mode = b.dataset.mode;
      Array.prototype.forEach.call(modes.querySelectorAll('.seg'), function (x) { x.classList.toggle('on', x === b); });
      if (st.mode === 'live') startLive(); else stopLive();
      setText('fdPlayText', st.mode === 'live' ? '实时监控中：新消息将按当前阈值分级并记录。' : '历史回溯：可点「演练」逐条推演。');
    });

    var laneHost = $('fzBody');
    if (laneHost) laneHost.addEventListener('click', function (e) {
      var card = e.target.closest('.fz-card');
      if (!card) return;
      var m = null;
      for (var k = 0; k < st.corpus.length; k++) if (st.corpus[k].id === card.dataset.id) { m = st.corpus[k]; break; }
      if (m) openTheme(m.theme);
    });

    var listHost = $('fdList');
    if (listHost) listHost.addEventListener('click', function (e) {
      var row = e.target.closest('.fd-row');
      if (!row) return;
      var m = null;
      for (var k = 0; k < st.corpus.length; k++) if (st.corpus[k].id === row.dataset.id) { m = st.corpus[k]; break; }
      if (m) openTheme(m.theme);
    });

    var poolHost = $('fzPool');
    if (poolHost) poolHost.addEventListener('click', function (e) {
      var blk = e.target.closest('.fz-blk');
      if (blk && blk.dataset.theme) openTheme(blk.dataset.theme);
    });
  }

  function onData(state) {
    if (!state || !state.boards || !state.boards.length) return;
    st.boards = state.boards;
    if (st.booted) { renderTicker(); return; }
    st.booted = true;
    buildCorpus();
    renderCounts();
    renderLanes();
    renderTicker();
    renderPool(true);
    bind();
    if (TR.scan) {
      TR.scan.log('消息接收矩阵就绪 · 近 8 个交易日 ' + st.corpus.length + ' 条示例消息', 'ok');
      TR.scan.log('来源：财联社 / 电报 / 公告 / 研报（本地示例语料）', 'ai');
    }
    startFlow();
  }

  TR.feed = {
    onData: onData, panel: panel, scanHistory: scanHistory,
    calibrate: calibrate, state: st
  };
})(window);
