/* 策略层：受约束 DSL + 回测引擎 + 策略库（localStorage） */
(function (global) {
  'use strict';
  global.TR = global.TR || {};

  var KEY = 'tr_strat_v1';
  var EVENTS = ['', 'ignite', 'gap', 'high', 'accel', 'climax', 'stall', 'break', 'pull', 'ebb'];
  var DEF = {
    name: '', desc: '', src: 'user',
    entry: { chgMin: -10, chgMax: 10, volRatio: 0, aboveMA: 0, event: '' },
    exit: { hold: 5, stop: 5, take: 10 }
  };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }
  function ma(arr, i, n) {
    if (i < n - 1) return null;
    var s = 0;
    for (var k = i - n + 1; k <= i; k++) s += arr[k];
    return s / n;
  }
  function r1(v) { return Math.round(v * 10) / 10; }

  function normalize(dsl) {
    dsl = dsl || {};
    var e = dsl.entry || {}, x = dsl.exit || {};
    var out = {
      name: String(dsl.name || '未命名策略').slice(0, 18),
      desc: String(dsl.desc || '').slice(0, 80),
      src: dsl.src === 'ai' ? 'ai' : dsl.src === 'seed' ? 'seed' : 'user',
      entry: {
        chgMin: clamp(num(e.chgMin, -10), -10, 10),
        chgMax: clamp(num(e.chgMax, 10), -10, 10),
        volRatio: clamp(num(e.volRatio, 0), 0, 5),
        aboveMA: [0, 5, 10, 20, 60].indexOf(num(e.aboveMA, 0)) >= 0 ? num(e.aboveMA, 0) : 0,
        event: EVENTS.indexOf(String(e.event || '')) >= 0 ? String(e.event || '') : ''
      },
      exit: {
        hold: clamp(Math.round(num(x.hold, 5)), 1, 20),
        stop: clamp(num(x.stop, 5), 1, 20),
        take: clamp(num(x.take, 10), 1, 40)
      }
    };
    if (out.entry.chgMax < out.entry.chgMin) out.entry.chgMax = out.entry.chgMin;
    return out;
  }

  /* 回测：收盘入场，盘中止损/止盈优先，持有到期收盘离场 */
  function backtest(candles, dsl, ev) {
    var s = normalize(dsl);
    var arr = (candles || []).filter(function (x) { return x && x.c > 0; });
    var n = arr.length;
    var empty = { dsl: s, trades: [], equity: [], stats: { n: 0, winRate: 0, avg: 0, total: 0, maxDD: 0, score: 0, avgDays: 0 } };
    if (n < 40) return empty;

    var c = arr.map(function (x) { return x.c; });
    var h = arr.map(function (x) { return x.h || x.c; });
    var l = arr.map(function (x) { return x.l || x.c; });
    var v = arr.map(function (x) { return x.v || 0; });
    var vma = [], hit = {};
    for (var i = 0; i < n; i++) vma[i] = ma(v, i, 5) || 0;
    var evs = (ev && ev.allEvents) ? ev.allEvents : (ev && ev.events ? ev.events : (global.TR.events ? global.TR.events.detect(arr).allEvents : []));
    evs.forEach(function (e) { hit[e.i + ':' + e.type] = 1; });

    function signal(i) {
      if (i < 6) return false;
      var chg = (c[i] - c[i - 1]) / c[i - 1] * 100;
      if (chg < s.entry.chgMin || chg > s.entry.chgMax) return false;
      if (s.entry.volRatio > 0) {
        var vr = vma[i] ? v[i] / vma[i] : 0;
        if (vr < s.entry.volRatio) return false;
      }
      if (s.entry.aboveMA > 0) {
        var m = ma(c, i, s.entry.aboveMA);
        if (!m || c[i] < m) return false;
      }
      if (s.entry.event && !hit[i + ':' + s.entry.event]) return false;
      return true;
    }

    var trades = [], pos = null, eq = 100, equity = [100];
    for (i = 6; i < n; i++) {
      if (!pos) {
        if (signal(i)) pos = { ei: i, entry: c[i] };
      } else {
        var stopPx = pos.entry * (1 - s.exit.stop / 100);
        var takePx = pos.entry * (1 + s.exit.take / 100);
        var exitPx = 0, why = '';
        if (l[i] <= stopPx) { exitPx = stopPx; why = 'stop'; }
        else if (h[i] >= takePx) { exitPx = takePx; why = 'take'; }
        else if (i - pos.ei >= s.exit.hold) { exitPx = c[i]; why = 'time'; }
        if (exitPx) {
          var ret = (exitPx - pos.entry) / pos.entry * 100;
          trades.push({ ei: pos.ei, xi: i, entry: pos.entry, exit: exitPx, ret: ret, days: i - pos.ei, why: why });
          eq *= 1 + ret / 100;
          equity.push(eq);
          pos = null;
        }
      }
    }
    if (pos) {
      var ret2 = (c[n - 1] - pos.entry) / pos.entry * 100;
      trades.push({ ei: pos.ei, xi: n - 1, entry: pos.entry, exit: c[n - 1], ret: ret2, days: n - 1 - pos.ei, why: 'open' });
      eq *= 1 + ret2 / 100;
      equity.push(eq);
    }

    var peak = 100, maxDD = 0;
    equity.forEach(function (x) { peak = Math.max(peak, x); maxDD = Math.min(maxDD, (x - peak) / peak * 100); });
    var wins = trades.filter(function (t) { return t.ret > 0; }).length;
    var sum = trades.reduce(function (a, t) { return a + t.ret; }, 0);
    var days = trades.reduce(function (a, t) { return a + t.days; }, 0);
    var winRate = trades.length ? wins / trades.length * 100 : 0;
    var avg = trades.length ? sum / trades.length : 0;
    var sample = Math.min(1, trades.length / 12);
    var score = trades.length ? (avg * winRate / 100) * (0.5 + sample * 0.5) + maxDD * 0.25 : 0;
    return {
      dsl: s, trades: trades, equity: equity,
      stats: {
        n: trades.length, winRate: winRate, avg: avg, total: eq - 100, maxDD: maxDD,
        score: Math.round(score * 10) / 10,
        avgDays: trades.length ? days / trades.length : 0
      }
    };
  }

  /* 多标的合并回测 */
  function backtestPool(pool, dsl) {
    var trades = [], dur = [];
    (pool || []).forEach(function (it) {
      var r = backtest(it.candles, dsl, it.ev);
      trades = trades.concat(r.trades);
      r.trades.forEach(function (t) { dur.push(t.days); });
    });
    /* 合并净值：按全部交易依次复利，得到组合级累计收益与回撤 */
    var eq = 100, equity = [100], peak = 100, dd = 0;
    trades.forEach(function (t) {
      eq *= 1 + (t.ret || 0) / 100;
      equity.push(+eq.toFixed(2));
      peak = Math.max(peak, eq);
      dd = Math.min(dd, (eq - peak) / peak * 100);
    });
    var wins = trades.filter(function (t) { return t.ret > 0; }).length;
    var sum = trades.reduce(function (a, t) { return a + t.ret; }, 0);
    var winRate = trades.length ? wins / trades.length * 100 : 0;
    var avg = trades.length ? sum / trades.length : 0;
    var sample = Math.min(1, trades.length / 20);
    var score = trades.length ? (avg * winRate / 100) * (0.45 + sample * 0.55) + dd * 0.22 : 0;
    return {
      dsl: normalize(dsl), trades: trades, equity: equity,
      stats: {
        n: trades.length, winRate: winRate, avg: avg, total: eq - 100, maxDD: dd,
        score: Math.round(score * 10) / 10,
        avgDays: dur.length ? dur.reduce(function (a, b) { return a + b; }, 0) / dur.length : 0,
        themes: (pool || []).length
      }
    };
  }

  function seeds() {
    return [
      normalize({ name: '放量突破追热', src: 'seed', desc: '当日放量长阳且站上 20 日线时追入，持有 5 日',
        entry: { chgMin: 3, volRatio: 1.6, aboveMA: 20 }, exit: { hold: 5, stop: 4, take: 8 } }),
      normalize({ name: '缩量回踩低吸', src: 'seed', desc: '趋势中缩量回踩 20 日线时低吸，博反弹',
        entry: { chgMin: -10, chgMax: -0.5, volRatio: 0, aboveMA: 20, event: 'pull' }, exit: { hold: 5, stop: 4, take: 7 } }),
      normalize({ name: '跳空启动跟随', src: 'seed', desc: '识别到跳空高开事件后跟随，吃启动段',
        entry: { chgMin: 0.5, volRatio: 1.1, event: 'gap' }, exit: { hold: 6, stop: 5, take: 10 } }),
      normalize({ name: '新高动量', src: 'seed', desc: '突破 60 日新高且量能温和放大时跟随趋势',
        entry: { chgMin: 0, volRatio: 1.0, aboveMA: 20, event: 'high' }, exit: { hold: 8, stop: 5, take: 12 } }),
      normalize({ name: '超跌反弹', src: 'seed', desc: '单日大跌后低吸，短线持有 3 日',
        entry: { chgMin: -10, chgMax: -3 }, exit: { hold: 3, stop: 3, take: 6 } })
    ];
  }

  var LIB = { list: [], kept: {} };
  function load() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(KEY);
      if (raw) {
        var o = JSON.parse(raw);
        LIB.list = (o.list || []).map(normalize);
        LIB.kept = o.kept || {};
      }
    } catch (e) {}
    if (!LIB.list.length) { LIB.list = seeds(); save(); }
    return LIB;
  }
  function save() {
    try { global.localStorage.setItem(KEY, JSON.stringify({ list: LIB.list, kept: LIB.kept })); } catch (e) {}
  }
  function add(dsl) {
    var s = normalize(dsl);
    var idx = -1;
    LIB.list.forEach(function (x, i) { if (x.name === s.name) idx = i; });
    if (idx >= 0) LIB.list[idx] = s; else LIB.list.push(s);
    save();
    return s;
  }
  function remove(name) {
    LIB.list = LIB.list.filter(function (x) { return x.name !== name; });
    delete LIB.kept[name];
    save();
  }
  function keep(name, on) {
    if (on) LIB.kept[name] = 1; else delete LIB.kept[name];
    save();
  }
  function isKept(name) { return !!LIB.kept[name]; }
  function resetSeeds() {
    LIB.list = seeds();
    LIB.kept = {};
    save();
    return LIB;
  }
  /* 自动保留优质：按得分排序，要求最少成交样本 */
  function autoKeep(results, opt) {
    opt = opt || {};
    var minN = opt.minTrades || 6, top = opt.top || 2;
    var ok = (results || []).filter(function (r) { return r.stats.n >= minN && r.stats.avg > 0; })
      .sort(function (a, b) { return b.stats.score - a.stats.score; }).slice(0, top);
    LIB.kept = {};
    ok.forEach(function (r) { LIB.kept[r.dsl.name] = 1; });
    save();
    return ok;
  }

  function label(dsl) {
    var e = dsl.entry, x = dsl.exit, out = [];
    if (e.event) {
      var m = global.TR.events && global.TR.events.META[e.event];
      out.push('事件:' + (m ? m.tag : e.event));
    }
    if (e.chgMin > -10) out.push('涨幅≥' + r1(e.chgMin) + '%');
    if (e.chgMax < 10) out.push('涨幅≤' + r1(e.chgMax) + '%');
    if (e.volRatio > 0) out.push('量比≥' + r1(e.volRatio));
    if (e.aboveMA > 0) out.push('站上MA' + e.aboveMA);
    out.push('持有' + x.hold + '日');
    out.push('止损' + r1(x.stop) + '%');
    out.push('止盈' + r1(x.take) + '%');
    return out;
  }

  global.TR.strategy = {
    normalize: normalize, backtest: backtest, backtestPool: backtestPool,
    seeds: seeds, label: label,
    lib: LIB, load: load, save: save, add: add, remove: remove, keep: keep,
    isKept: isKept, resetSeeds: resetSeeds, autoKeep: autoKeep,
    EVENTS: EVENTS
  };
})(window);
