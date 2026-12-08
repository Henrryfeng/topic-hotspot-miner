/* 本机行情服务与题材评分模型 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};


  var cache = { kline: {}, members: {} };
  var pendingK = {};

  /* ---------- 自定义配置（权重 / 阈值 / K线周期 / 动效） ---------- */
  var CFG = {
    wHeat: 46, wFund: 34, wLow: 20, seedGap: 8, kperiod: '01', motion: 1,
    digN: 8, listN: 10, autoKeep: 1, fzSpeed: 1
  };
  var CFG_KEY = 'tr_cfg_v1';

  function loadCfg() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(CFG_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        Object.keys(CFG).forEach(function (k) { if (o[k] != null) CFG[k] = o[k]; });
      }
    } catch (e) {}
    return CFG;
  }
  function saveCfg(patch) {
    if (patch) Object.keys(patch).forEach(function (k) { CFG[k] = patch[k]; });
    try { global.localStorage.setItem(CFG_KEY, JSON.stringify(CFG)); } catch (e) {}
    return CFG;
  }
  function resetCfg() {
    CFG.wHeat = 46; CFG.wFund = 34; CFG.wLow = 20; CFG.seedGap = 8; CFG.kperiod = '01'; CFG.motion = 1;
    CFG.digN = 8; CFG.listN = 10; CFG.autoKeep = 1; CFG.fzSpeed = 1;
    saveCfg();
    return CFG;
  }

  /* ---------- 基础工具 ---------- */
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function pctRank(values) {
    var order = values.map(function (v, i) { return i; }).sort(function (a, b) { return values[a] - values[b]; });
    var out = new Array(values.length);
    order.forEach(function (origin, rank) {
      out[origin] = values.length > 1 ? rank / (values.length - 1) * 100 : 50;
    });
    return out;
  }

  function money(v) {
    var a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e8) return s + (a / 1e8).toFixed(a >= 1e10 ? 1 : 2) + '亿';
    if (a >= 1e4) return s + (a / 1e4).toFixed(0) + '万';
    return s + a.toFixed(0);
  }
  function pct(v) { return (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'; }
  function int(v) { return String(Math.round(v)); }

  /* ---------- 评分模型 ---------- */
  function phaseOf(b) {
    if (b.heat >= 60 && b.gap <= -10) return 'risk';
    if (b.heat >= 56 && b.gap >= 0) return 'res';
    if (b.gap >= CFG.seedGap) return 'seed';
    return 'watch';
  }

  function verdictOf(b) {
    var ratio = b.mainRatio.toFixed(2) + '%';
    if (b.phase === 'seed') {
      return '主力' + (b.main >= 0 ? '净流入 ' + money(b.main) : '净流出 ' + money(-b.main)) +
        '（占成交额 ' + ratio + '），而板块当日仅 ' + pct(b.chg) +
        '，资金先行、价格未至，属"差额"待引爆结构，需观察次日能否放量确认。';
    }
    if (b.phase === 'res') {
      return '热度 ' + Math.round(b.heat) + ' 分，资金与价格同向，量价共振；热度与差额同时为正，是标准的"主攻"结构，回调不破 5 日线可持续跟踪。';
    }
    if (b.phase === 'risk') {
      return '热度 ' + Math.round(b.heat) + ' 分，但差额 ' + (b.gap > 0 ? '+' : '') + Math.round(b.gap) +
        ' 分，价格已充分消化资金，追高性价比下降，更适合等回踩而非追涨。';
    }
    return '热度 ' + Math.round(b.heat) + ' 分、差额 ' + (b.gap > 0 ? '+' : '') + Math.round(b.gap) +
      ' 分，方向尚未明确，可放入观察池等待热度或资金任一维度先突破。';
  }

  function risksOf(b) {
    var out = [];
    if (b.gap < -8) out.push({ t: '资金与价格背离：主力未同步，价格已先行走高', ok: false });
    if (b.heat > 82) out.push({ t: '热度处于极值区，情绪退潮时回撤会被放大', ok: false });
    if (b.turnover > 8) out.push({ t: '换手 ' + b.turnover.toFixed(1) + '%，筹码交换过热，短线波动加剧', ok: false });
    if (b.mainRatio < -0.8) out.push({ t: '主力净流出占成交额 ' + b.mainRatio.toFixed(2) + '%，承接偏弱', ok: false });
    if (!out.length) out.push({ t: '结构相对健康：资金、热度与价格的背离度在可接受区间', ok: true });
    return out.slice(0, 5);
  }

  function scenariosOf(b) {
    var bull = clamp(30 + b.gap * 0.35 + (b.heat - 50) * 0.15, 12, 70);
    var bear = clamp(28 - b.gap * 0.25 + (b.heat - 55) * 0.12, 12, 60);
    var flat = clamp(100 - bull - bear, 10, 55);
    var sum = bull + flat + bear;
    var span = 1.1 + Math.abs(b.gap) * 0.035;
    return [
      { k: '乐观', p: bull / sum * 100, s: '+' + span.toFixed(1) + ' ~ +' + (span * 2.1).toFixed(1) + '%' },
      { k: '中性', p: flat / sum * 100, s: '−' + (span * 0.5).toFixed(1) + ' ~ +' + (span * 0.6).toFixed(1) + '%' },
      { k: '悲观', p: bear / sum * 100, s: '−' + (span * 1.9).toFixed(1) + '% 以内' }
    ];
  }

  function decorate(list) {
    var pChg = pctRank(list.map(function (b) { return b.chg; }));
    var pChg5 = pctRank(list.map(function (b) { return b.chg5; }));
    var pAmt = pctRank(list.map(function (b) { return Math.log10(Math.max(1e6, b.amount)); }));
    var pRatio = pctRank(list.map(function (b) { return b.amount > 0 ? b.main / b.amount : 0; }));
    var pRatio5 = pctRank(list.map(function (b) { return b.main5Ratio; }));
    var pMain = pctRank(list.map(function (b) { return b.main; }));
    var pAbsorb = pctRank(list.map(function (b) { return b.chg + b.turnover * 0.06; }));

    list.forEach(function (b, i) {
      var breadth = b.up + b.down > 0 ? b.up / (b.up + b.down) * 100 : 50;
      b.parts = {
        chg: pChg[i], chg5: pChg5[i], amt: pAmt[i], breadth: breadth,
        flowRatio: pRatio[i], flowRatio5: pRatio5[i], flowSize: pMain[i]
      };
      b.heat = clamp(0.32 * pChg[i] + 0.20 * pChg5[i] + 0.26 * pAmt[i] + 0.22 * breadth, 0, 100);
      b.fund = clamp(0.38 * pRatio[i] + 0.32 * pRatio5[i] + 0.30 * pMain[i], 0, 100);
      b.absorb = clamp(0.62 * pAbsorb[i] + 0.38 * pChg5[i], 0, 100);
      b.gap = clamp(b.fund - b.absorb, -100, 100);
      b.mainRatio = b.amount > 0 ? b.main / b.amount * 100 : 0;
      var wsum = (CFG.wHeat + CFG.wFund + CFG.wLow) || 1;
      var score = (CFG.wHeat * b.heat + CFG.wFund * b.fund + CFG.wLow * (100 - b.absorb)) / wsum;
      if (b.gap < -12) score -= Math.min(18, (-b.gap - 12) * 0.6);
      b.score = Math.round(clamp(score, 3, 97));
      b.phase = phaseOf(b);
      b.verdict = verdictOf(b);
      b.risks = risksOf(b);
      b.scenarios = scenariosOf(b);
    });
    return list;
  }

  /* ---------- 实时接口 ---------- */
  function fromEastmoney(d) {
    return {
      code: String(d.f12 || ''), name: String(d.f14 || ''),
      quoteTime: Number(d.f124) || 0, price: num(d.f2), chg: num(d.f3), chg5: num(d.f109), chg60: num(d.f24),
      amount: num(d.f6), turnover: num(d.f8), mcap: num(d.f20),
      main: num(d.f62), superLarge: num(d.f66),
      main5: num(d.f164), main5Ratio: num(d.f165),
      up: num(d.f104), down: num(d.f105),
      leadName: d.f128 ? String(d.f128) : '', leadChg: num(d.f136),
      trend: null, live: true
    };
  }

  async function local(path, params) {
    const r=await fetch('/api/'+path+'?'+new URLSearchParams(params || {}));
    const j=await r.json();
    if (!r.ok || j.data==null) throw Error(j.error || j.status || '数据暂不可用');
    return j;
  }
  async function fetchBoards() {
    const j=await local('boards',{kind:TR.kind || 'concept'});
    TR.quoteMeta=j;
    return decorate(j.data.map(d=>Object.assign(fromEastmoney(d),{strength:d.strength})));
  }
  async function fetchIndices() {
    return (await local('indices')).data.map(d=>({name:d.f14,price:d.f2,chg:d.f3}));
  }
  async function fetchKline(code,lmt) {return (await local('kline',{code})).data.slice(-(lmt || 40)).map(x=>Number(x.split(',')[2]));}
  async function fetchTrend(code) {return (await local('trend',{code})).data.map(x=>Number(x.split(',')[2]));}
  var thsIdx = null;

  function normName(s) {
    return String(s || '').replace(/[\s·・()（）\[\]【】]/g, '').replace(/(概念|指数|板块|行业|主题)$/g, '');
  }

  /* 东财题材名 → 同花顺概念名（仅收语义等价的别名，K 线区会标注实际匹配板块） */
  var THS_ALIAS = {
    'CPO概念': '共封装光学(CPO)',
    '中芯概念': '中芯国际概念',
    'AI芯片': '芯片概念',
    '碳化硅': '第三代半导体',
    '氮化镓': '第三代半导体',
    'IGBT概念': '第三代半导体',
    '高带宽内存': '存储芯片'
  };

  function resolveThs(name) {
    var M = global.THS_MAP;
    if (!M) return null;
    if (M[name]) return { code: M[name], name: name };
    if (THS_ALIAS[name] && M[THS_ALIAS[name]]) return { code: M[THS_ALIAS[name]], name: THS_ALIAS[name] };
    if (!thsIdx) {
      thsIdx = {};
      Object.keys(M).forEach(function (k) {
        var n = normName(k);
        if (n && !thsIdx[n]) thsIdx[n] = { code: M[k], name: k };
      });
    }
    var n = normName(name);
    if (thsIdx[n]) return thsIdx[n];
    if (n.length < 3) return null;
    var best = null, bestScore = 0;
    Object.keys(thsIdx).forEach(function (k) {
      if (k.length < 3) return;
      var score = 0;
      if (k.indexOf(n) >= 0) score = 60 - (k.length - n.length);
      else if (n.indexOf(k) >= 0) score = 50 - (n.length - k.length);
      if (score > bestScore) { bestScore = score; best = thsIdx[k]; }
    });
    return best;
  }

  /* 同花顺固定回调名 quotebridge_v6_line_bk_{code}_{period}_{range}
     range: last = 当年近月，all = 全部历史（约 900+ 根日线），2025 = 指定年份 */
  async function thsJsonp(code,period,timeout,span) {return (await local('ths',{code,period,span})).data;}
  function parseThs(res) {
    res = res || {};
    var out = [];
    if (res.price && res.dates) {
      var pf = num(res.priceFactor) || 1000;
      var ps = String(res.price).split(',');
      var vs = String(res.volumn || '').split(',');
      var ds = String(res.dates).split(',');
      var yo = [];
      (res.sortYear || []).forEach(function (y) {
        var yr = num(y[0]), cnt = num(y[1]);
        for (var t = 0; t < cnt; t++) yo.push(yr);
      });
      var n = Math.min(Math.floor(ps.length / 4), ds.length);
      for (var i = 0; i < n; i++) {
        var lo = num(ps[i * 4]) / pf;
        var c = lo + num(ps[i * 4 + 3]) / pf;
        if (!c) continue;
        var yr2 = yo.length === ds.length ? yo[i] : (res.start ? +String(res.start).slice(0, 4) : 0);
        out.push({
          d: yr2 + ds[i], o: lo + num(ps[i * 4 + 1]) / pf, h: lo + num(ps[i * 4 + 2]) / pf,
          l: lo, c: c, v: num(vs[i]), a: 0
        });
      }
      if (out.length) return out;
    }
    String(res.data || '').split(';').forEach(function (line) {
      var p = line.split(',');
      if (p.length < 5) return;
      var c = num(p[4]);
      if (!c) return;
      out.push({ d: p[0], o: num(p[1]), h: num(p[2]), l: num(p[3]), c: c, v: num(p[5]), a: num(p[6]) });
    });
    return out;
  }

  function fetchCandles(board, period) {
    period = period || CFG.kperiod || '01';
    var ths = resolveThs(board && board.name);
    if (!ths) {
      var e0 = new Error('no-map');
      e0.nomap = true;
      return Promise.reject(e0);
    }
    var key = 'ths_' + ths.code + '_' + period;
    if (cache.kline[key]) return Promise.resolve(cache.kline[key]);
    if (pendingK[key]) return pendingK[key];
    pendingK[key] = thsJsonp(ths.code, period, 9000, 'all').then(function (res) {
      var out = parseThs(res);
      if (out.length) return out;
      return thsJsonp(ths.code, period, 8000, 'last').then(parseThs);
    }).then(function (out) {
      /* 去重排序，保留最近约 520 根日线（足够 500 天回放窗口） */
      var seen = {};
      out = out.filter(function (x) { if (seen[x.d]) return false; seen[x.d] = 1; return true; });
      out.sort(function (a, b) { return a.d < b.d ? -1 : 1; });
      if (out.length > 520) out = out.slice(out.length - 520);
      delete pendingK[key];
      if (!out.length) throw new Error('kline-empty');
      out.thsName = ths.name;
      cache.kline[key] = out;
      return out;
    }).catch(function (err) {
      delete pendingK[key];
      throw err;
    });
    return pendingK[key];
  }

  async function fetchMembers(code){return (await local('members',{code})).data.map(d=>({code:d.f12,name:d.f14,chg:d.f3,main:d.f62,amount:d.f6,price:d.f2}));}
  async function load(){const [boards,indices]=await Promise.all([fetchBoards(),fetchIndices().catch(()=>[])]);return {boards,indices,live:true};}
  global.TR.data = {
    load: load,
    fetchKline: fetchKline,
    fetchTrend: fetchTrend,
    fetchCandles: fetchCandles,
    resolveThs: resolveThs,
    fetchMembers: fetchMembers,
    decorate: decorate,
    recompute: function (list) { return decorate(list || []); },
    loadCfg: loadCfg,
    saveCfg: saveCfg,
    resetCfg: resetCfg,
    CFG: CFG,
    cache: cache,
    fmt: { money: money, pct: pct, int: int }
  };
})(window);
