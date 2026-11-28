/* 数据层：概念板块行情（东方财富 JSONP）+ 离线示例快照 + 评分模型 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};

  var LIST_API = 'https://push2.eastmoney.com/api/qt/clist/get';
  var ULIST_API = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
  var KLINE_API = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
  var TREND_API = 'https://push2.eastmoney.com/api/qt/stock/trends2/get';
  var THS_LINE = 'https://d.10jqka.com.cn/v6/line/bk_';

  var seq = 0;
  var cache = { kline: {}, members: {} };
  var klineDown = false;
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
  function jsonp(url, query, timeout) {
    return new Promise(function (resolve, reject) {
      var name = '__trcb' + (++seq);
      var script = document.createElement('script');
      var timer = setTimeout(function () { done(); reject(new Error('timeout')); }, timeout || 8000);
      function done() {
        clearTimeout(timer);
        try { delete global[name]; } catch (e) { global[name] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
      }
      global[name] = function (data) { done(); resolve(data); };
      script.onerror = function () { done(); reject(new Error('network')); };
      script.src = url + '?' + query + '&cb=' + name;
      document.head.appendChild(script);
    });
  }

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
      price: num(d.f2), chg: num(d.f3), chg5: num(d.f109), chg60: num(d.f24),
      amount: num(d.f6), turnover: num(d.f8), mcap: num(d.f20),
      main: num(d.f62), superLarge: num(d.f66),
      main5: num(d.f164), main5Ratio: num(d.f165),
      up: num(d.f104), down: num(d.f105),
      leadName: d.f128 ? String(d.f128) : '', leadChg: num(d.f136),
      trend: null, live: true
    };
  }

  function fetchBoards() {
    var q = 'pn=1&pz=500&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:90+t:3' +
      '&fields=f2,f3,f6,f8,f12,f14,f20,f24,f62,f66,f104,f105,f109,f128,f136,f164,f165,f166,f167';
    return jsonp(LIST_API, q, 8000).then(function (res) {
      var rows = res && res.data && res.data.diff;
      if (!rows) throw new Error('empty');
      var arr = Array.isArray(rows) ? rows : Object.keys(rows).map(function (k) { return rows[k]; });
      if (!arr.length) throw new Error('empty');
      return decorate(arr.map(fromEastmoney));
    });
  }

  function fetchIndices() {
    var q = 'fltt=2&invt=2&fields=f2,f3,f4,f12,f14&secids=1.000001,0.399001,0.399006';
    return jsonp(ULIST_API, q, 6000).then(function (res) {
      var rows = res && res.data && res.data.diff;
      if (!rows) throw new Error('empty');
      var arr = Array.isArray(rows) ? rows : Object.keys(rows).map(function (k) { return rows[k]; });
      return arr.map(function (d) {
        return { name: String(d.f14 || ''), price: num(d.f2), chg: num(d.f3) };
      });
    });
  }

  function fetchKline(code, lmt) {
    if (cache.kline[code]) return Promise.resolve(cache.kline[code]);
    if (klineDown) return Promise.reject(new Error('kline-unavailable'));
    var q = 'secid=90.' + code + '&klt=101&fqt=1&lmt=' + (lmt || 40) +
      '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58';
    return jsonp(KLINE_API, q, 6000).then(function (res) {
      var kl = (res && res.data && res.data.klines) || [];
      if (!kl.length) { klineDown = true; throw new Error('kline-empty'); }
      var closes = kl.map(function (line) { return num(String(line).split(',')[2]); });
      cache.kline[code] = closes;
      return closes;
    }).catch(function (err) {
      klineDown = true;
      throw err;
    });
  }

  /* 当日分时（1 分钟收盘价），日线接口不可用时的走势替代 */
  function fetchTrend(code) {
    var key = 'trend_' + code;
    if (cache.kline[key]) return Promise.resolve(cache.kline[key]);
    var q = 'secid=90.' + code + '&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57&ndays=1&iscr=0';
    return jsonp(TREND_API, q, 6000).then(function (res) {
      var arr = (res && res.data && res.data.trends) || [];
      var closes = arr.map(function (line) { return num(String(line).split(',')[2]); }).filter(function (v) { return v > 0; });
      if (closes.length < 2) throw new Error('trend-empty');
      cache.kline[key] = closes;
      return closes;
    });
  }

  /* ---------- 同花顺概念板块 K 线（日 01 / 周 11 / 月 21） ---------- */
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
  function thsJsonp(code, period, timeout, range) {
    range = range || 'last';
    return new Promise(function (resolve, reject) {
      var cb = 'quotebridge_v6_line_bk_' + code + '_' + period + '_' + range;
      var script = document.createElement('script');
      var timer = setTimeout(function () { done(); reject(new Error('timeout')); }, timeout || 8000);
      function done() {
        clearTimeout(timer);
        try { delete global[cb]; } catch (e) { global[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
      }
      global[cb] = function (d) { done(); resolve(d); };
      script.onerror = function () { done(); reject(new Error('network')); };
      script.src = THS_LINE + code + '/' + period + '/' + range + '.js?_=' + (++seq);
      document.head.appendChild(script);
    });
  }

  /* 解析同花顺 K 线返回：
     - all.js 为压缩格式 price(每根4个整数：最低、开盘-最低、最高-最低、收盘-最低，均需 / priceFactor)
     - last.js / 旧格式为 data(日期,开,高,低,收,量,额 以 ; 分隔) */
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

  function fetchMembers(code, limit) {
    var key = code + '_' + limit;
    if (cache.members[key]) return Promise.resolve(cache.members[key]);
    var q = 'pn=1&pz=' + (limit || 6) + '&po=1&np=1&fltt=2&invt=2&fid=f3&fs=b:' + code + '+f:!50' +
      '&fields=f2,f3,f6,f12,f14,f62';
    return jsonp(LIST_API, q, 8000).then(function (res) {
      var rows = res && res.data && res.data.diff;
      if (!rows) return [];
      var arr = Array.isArray(rows) ? rows : Object.keys(rows).map(function (k) { return rows[k]; });
      var list = arr.map(function (d) {
        return { code: String(d.f12 || ''), name: String(d.f14 || ''), price: num(d.f2), chg: num(d.f3), amount: num(d.f6), main: num(d.f62) };
      });
      cache.members[key] = list;
      return list;
    });
  }

  /* ---------- 示例快照（接口不可用时兜底，明确标注非实盘） ---------- */
  var SAMPLE_NAMES = ['存储芯片', '人形机器人', '算力租赁', '固态电池', '低空经济', 'AI眼镜', '车路云', '华为链',
    'CPO概念', '液冷服务器', '半导体设备', '稀土永磁', '军工电子', '卫星互联网', '可控核聚变', '光刻胶',
    '创新药', '脑机接口', '合成生物', '减肥药', '宠物经济', '免税概念', '旅游酒店', '航运港口',
    '有色铜', '黄金珠宝', '电力设备', '虚拟电厂', '储能', '氢能源', '减速器', '灵巧手',
    '工业母机', '数据要素', '东数西算', '跨境支付', '数字人民币', '游戏', '影视院线', 'IP经济',
    '微短剧', '券商', '保险', '房地产', '水泥建材', '钢铁', '煤炭', '油气开采',
    '农产品', '化工原料', '汽车零部件', '智能驾驶', '充电桩', '光伏', '风电', '特高压',
    '核电', '水利建设', '城中村改造', 'PEEK材料'];

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function sampleBoards() {
    var rnd = mulberry32(20261128);
    return SAMPLE_NAMES.map(function (name, i) {
      var chg = (rnd() - 0.44) * 7;
      var amount = 3e9 + rnd() * 4.4e10;
      var main = (rnd() - 0.5) * amount * 0.32;
      var series = [], base = 900 + rnd() * 700;
      for (var d = 0; d < 120; d++) { base *= 1 + (rnd() - 0.488) * 0.022; series.push(+base.toFixed(2)); }
      var mainRatio = amount > 0 ? main / amount * 100 : 0;
      return {
        code: 'BK' + (1001 + i * 7), name: name,
        price: +base.toFixed(2), chg: +chg.toFixed(2),
        chg5: +(chg * 1.6 + (rnd() - 0.5) * 6).toFixed(2),
        chg60: +((rnd() - 0.45) * 40).toFixed(2),
        amount: amount, turnover: 0.8 + rnd() * 9, mcap: amount * (18 + rnd() * 30),
        main: main, superLarge: main * 0.62,
        main5: main * (2.2 + rnd() * 1.8), main5Ratio: mainRatio * (1.8 + rnd() * 1.6),
        up: Math.round(rnd() * 60) + 15, down: Math.round(rnd() * 45) + 8,
        leadName: '', leadChg: 0, trend: series, live: false
      };
    });
  }

  function sampleIndices(boards) {
    var avg = boards.reduce(function (s, b) { return s + b.chg; }, 0) / boards.length;
    return [
      { name: '上证指数', price: 3312 + avg * 6, chg: +(avg * 0.55).toFixed(2) },
      { name: '深证成指', price: 10480 + avg * 18, chg: +(avg * 0.78).toFixed(2) },
      { name: '创业板指', price: 2186 + avg * 9, chg: +(avg * 1.05).toFixed(2) }
    ];
  }

  /* ---------- 对外入口 ---------- */
  function load() {
    return fetchBoards().then(function (boards) {
      return fetchIndices().then(function (indices) {
        return { boards: boards, indices: indices, live: true };
      }).catch(function () {
        return { boards: boards, indices: [], live: true };
      });
    }).catch(function () {
      var boards = decorate(sampleBoards());
      return { boards: boards, indices: sampleIndices(boards), live: false };
    });
  }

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
