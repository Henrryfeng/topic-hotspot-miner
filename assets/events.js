/* 事件层：从板块 K 线中搜寻量价发酵事件，并划分发酵阶段 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};

  var META = {
    ignite: { tag: '放量启动', color: '#00e5ff', lvl: 3 },
    gap: { tag: '跳空高开', color: '#8a5bff', lvl: 2 },
    high: { tag: '阶段新高', color: '#ffd76a', lvl: 2 },
    accel: { tag: '加速拉升', color: '#ffb020', lvl: 3 },
    climax: { tag: '情绪高潮', color: '#ff2fd6', lvl: 3 },
    stall: { tag: '放量滞涨', color: '#ff3b5c', lvl: 2 },
    'break': { tag: '跌破20日线', color: '#ff3b5c', lvl: 3 },
    pull: { tag: '缩量回踩', color: '#1fd6a2', lvl: 1 },
    ebb: { tag: '退潮', color: '#42506e', lvl: 2 }
  };
  var STAGES = ['蓄势', '启动', '加速', '高潮', '退潮'];
  var STAGE_OF = {
    ignite: '启动', gap: '启动', high: '启动', accel: '加速',
    climax: '高潮', stall: '高潮', pull: '加速', 'break': '退潮', ebb: '退潮'
  };

  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function ma(arr, i, n) {
    if (i < n - 1) return null;
    var s = 0;
    for (var k = i - n + 1; k <= i; k++) s += arr[k];
    return s / n;
  }
  function fmtDate(d) { d = String(d || ''); return d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : d; }
  function shortDate(d) { d = String(d || ''); return d.length === 8 ? d.slice(4, 6) + '/' + d.slice(6, 8) : d; }

  /* 单一事件识别：命中优先级从高到低 */
  function pick(c, h, l, v, i, ctx) {
    var chg = (c[i] - c[i - 1]) / c[i - 1] * 100;
    var r3 = i >= 3 ? (c[i] - c[i - 3]) / c[i - 3] * 100 : 0;
    var r5 = i >= 5 ? (c[i] - c[i - 5]) / c[i - 5] * 100 : 0;
    var vr = ctx.vma[i] ? v[i] / ctx.vma[i] : 1;
    var m20 = ma(c, i, 20), m10 = ma(c, i, 10), pm20 = ma(c, i - 1, 20);

    if (r5 >= 18) return { type: 'climax', chg: chg, r5: r5, vr: vr, note: '5日累涨 ' + r5.toFixed(1) + '%' };
    if (r3 >= 9 && chg >= 2.5) return { type: 'accel', chg: chg, r3: r3, vr: vr, note: '3日累涨 ' + r3.toFixed(1) + '%' };
    if (chg >= 3 && vr >= 1.6) return { type: 'ignite', chg: chg, vr: vr, note: '涨 ' + chg.toFixed(1) + '% · 量能 ' + vr.toFixed(1) + ' 倍' };
    if (m20 && pm20 && c[i] < m20 && c[i - 1] >= pm20) return { type: 'break', chg: chg, vr: vr, note: '收盘 ' + c[i].toFixed(1) + ' 跌破 20 日线' };
    if (l[i] > h[i - 1] * 1.002 && chg > 1) return { type: 'gap', chg: chg, vr: vr, note: '跳空 ' + ((l[i] - h[i - 1]) / h[i - 1] * 100).toFixed(1) + '%' };
    if (vr >= 1.5 && Math.abs(chg) < 0.9 && r5 > 6) return { type: 'stall', chg: chg, vr: vr, note: '量能 ' + vr.toFixed(1) + ' 倍但涨幅仅 ' + chg.toFixed(1) + '%' };
    if (m10 && r5 <= -8 && c[i] < m10) return { type: 'ebb', chg: chg, r5: r5, vr: vr, note: '5日累跌 ' + r5.toFixed(1) + '%' };
    if (chg <= -0.8 && vr <= 0.8 && m20 && c[i] >= m20 * 0.975 && r5 > -6) return { type: 'pull', chg: chg, vr: vr, note: '缩量 ' + vr.toFixed(1) + ' 倍回踩' };
    if (i >= 60 && c[i] >= ctx.hh[i]) return { type: 'high', chg: chg, vr: vr, note: '突破 60 日新高 ' + c[i].toFixed(1) };
    return null;
  }

  function narratePoint(ev) {
    var d = shortDate(ev.d);
    switch (ev.type) {
      case 'ignite': return d + ' 放量长阳 ' + (ev.chg > 0 ? '+' : '') + ev.chg.toFixed(1) + '%，量能放大 ' + ev.vr.toFixed(1) + ' 倍，题材被资金点火。';
      case 'gap': return d + ' 跳空高开，隔夜情绪继续升温。';
      case 'high': return d + ' 突破 60 日新高，趋势得到确认。';
      case 'accel': return d + ' 三个交易日累计上涨 ' + ev.r3.toFixed(1) + '%，进入加速段。';
      case 'climax': return d + ' 五日累计上涨 ' + ev.r5.toFixed(1) + '%，短线情绪进入高潮区。';
      case 'stall': return d + ' 巨量滞涨，量能 ' + ev.vr.toFixed(1) + ' 倍却涨不动，兑现压力出现。';
      case 'break': return d + ' 收盘跌破 20 日线，发酵结构被破坏。';
      case 'pull': return d + ' 缩量回踩 20 日线，情绪暂未退散。';
      case 'ebb': return d + ' 五日累计下跌 ' + ev.r5.toFixed(1) + '%，进入退潮段。';
      default: return d + ' 出现量价异动。';
    }
  }

  /* 主入口：candles = [{d,o,h,l,c,v,a}] */
  function detect(candles) {
    var arr = (candles || []).filter(function (x) { return x && x.c > 0; });
    var n = arr.length;
    var out = { events: [], lines: [], stages: [], stats: null, candles: arr, meta: META, STAGES: STAGES };
    if (n < 30) return out;

    var c = arr.map(function (x) { return x.c; });
    var h = arr.map(function (x) { return x.h || x.c; });
    var l = arr.map(function (x) { return x.l || x.c; });
    var v = arr.map(function (x) { return x.v || 0; });
    var ctx = { vma: [], hh: [] };
    for (var i = 0; i < n; i++) {
      ctx.vma[i] = ma(v, i, 5) || 0;
      var hi = 0;
      for (var k = Math.max(0, i - 60); k < i; k++) hi = Math.max(hi, c[k]);
      ctx.hh[i] = hi;
    }

    var lastIdx = -9, lastLvl = 0;
    var stages = new Array(n);
    var cur = '蓄势';
    for (i = 25; i < n; i++) {
      var hit = pick(c, h, l, v, i, ctx);
      if (hit) {
        var lvl = META[hit.type].lvl;
        var tooClose = (i - lastIdx) <= 1 && lvl < 3 && lastLvl >= 3;
        if (!tooClose) {
          out.events.push({
            i: i, d: arr[i].d, type: hit.type, tag: META[hit.type].tag, color: META[hit.type].color,
            lvl: lvl, chg: hit.chg, vr: hit.vr || 1, note: hit.note, r3: hit.r3 || 0, r5: hit.r5 || 0
          });
          lastIdx = i; lastLvl = lvl;
        }
      }
      if (out.events.length) {
        var le = out.events[out.events.length - 1];
        if (le.i === i) cur = STAGE_OF[le.type];
      }
      stages[i] = cur;
    }
    out.stages = stages;
    out.events.forEach(function (e) { e.text = narratePoint(e); });
    /* allEvents 保留完整序列供回测使用，events 仅保留最近 14 个供展示 */
    out.allEvents = out.events.slice();
    out.events = out.events.slice(-14);

    /* 窗口统计：最近 120 根（含演练区间） */
    var from = Math.max(0, n - 120);
    var maxDD = 0, peak = c[from], maxDay = 0, volSpikes = 0;
    for (i = from; i < n; i++) {
      peak = Math.max(peak, c[i]);
      var dd = (c[i] - peak) / peak * 100;
      if (dd < maxDD) maxDD = dd;
      if (i > from) maxDay = Math.max(maxDay, Math.abs((c[i] - c[i - 1]) / c[i - 1] * 100));
      if (ctx.vma[i] && v[i] > ctx.vma[i] * 1.8) volSpikes++;
    }
    var ret = (c[n - 1] - c[from]) / c[from] * 100;
    out.stats = {
      bars: n - from, ret: ret, maxDD: maxDD, maxDay: maxDay, volSpikes: volSpikes,
      events: out.allEvents.length, stage: stages[n - 1] || '蓄势',
      from: arr[from].d, to: arr[n - 1].d,
      last: c[n - 1], high: Math.max.apply(null, c.slice(from)), low: Math.min.apply(null, c.slice(from))
    };

    /* 本地旁白（无 AI 时使用） */
    var lines = [];
    lines.push('回放最近 ' + (n - from) + ' 个交易日：区间涨跌 ' + (ret > 0 ? '+' : '') + ret.toFixed(1) + '%，共识别 ' + out.allEvents.length + ' 个量价事件。');
    out.events.forEach(function (e) { lines.push({ d: fmtDate(e.d), text: e.text, type: e.type }); });
    var tail = out.events[out.events.length - 1];
    lines.push({
      text: tail ? '当前处于「' + (stages[n - 1] || '蓄势') + '」阶段，最近事件为 ' + shortDate(tail.d) + ' 的' + tail.tag + '。'
        : '窗口内没有触发显著量价事件，题材处于蓄势或平静期。'
    });
    out.lines = lines;
    out.summary = lines[0] + ' ' + (tail ? '最近事件：' + shortDate(tail.d) + ' ' + tail.tag + '（' + tail.note + '）。' : '');
    out.stageAt = function (idx) { return stages[Math.max(0, Math.min(n - 1, idx))] || '蓄势'; };
    /* 必须基于完整序列：out.events 只保留最近 14 个，用它统计会让回放前半程一直是 0 */
    out.eventsBefore = function (idx) {
      return out.allEvents.filter(function (e) { return e.i <= idx; });
    };
    return out;
  }

  global.TR.events = { detect: detect, META: META, STAGES: STAGES, fmtDate: fmtDate, shortDate: shortDate };
})(window);
