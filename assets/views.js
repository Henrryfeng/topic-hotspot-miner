/* 视图层：历史验证页 / 方法说明页 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};

  function esc(s) { return global.TR.render.esc(s); }
  function avg(a) { return a.length ? a.reduce(function (s, v) { return s + v; }, 0) / a.length : 0; }

  /* 受限并发执行 */
  function runLimited(tasks, limit) {
    var results = new Array(tasks.length), cursor = 0;
    function worker() {
      if (cursor >= tasks.length) return Promise.resolve();
      var idx = cursor++;
      return tasks[idx]().then(function (r) { results[idx] = r; return worker(); },
        function () { results[idx] = null; return worker(); });
    }
    var workers = [];
    for (var i = 0; i < Math.min(limit, tasks.length); i++) workers.push(worker());
    return Promise.all(workers).then(function () { return results; });
  }

  /* 价格代理规则：追热 vs 等回踩，统计未来 1/3/5 日收益 */
  function analyze(closes) {
    var out = { A: [], B: [], signalsA: 0, signalsB: 0, t3A: [], t3B: [] };
    if (!closes || closes.length < 40) return out;
    for (var i = 20; i < closes.length - 5; i++) {
      var base = closes[i - 1];
      if (!base) continue;
      var chg = (closes[i] - base) / base * 100;
      var five = (closes[i] - closes[i - 5]) / closes[i - 5] * 100;
      var rule = null;
      if (chg >= 3) { rule = 'A'; out.signalsA++; }
      else if (chg <= -1.5 && five <= -4) { rule = 'B'; out.signalsB++; }
      if (!rule) continue;
      [1, 3, 5].forEach(function (n) {
        var fut = (closes[i + n] - closes[i]) / closes[i] * 100;
        out[rule].push({ n: n, r: fut });
        if (rule === 'A' && n === 3) out.t3A.push(fut);
        if (rule === 'B' && n === 3) out.t3B.push(fut);
      });
    }
    return out;
  }

  function horizonAvg(rows, n) {
    var list = rows.filter(function (r) { return r.n === n; }).map(function (r) { return r.r; });
    return { avg: avg(list), win: list.length ? list.filter(function (v) { return v > 0; }).length / list.length * 100 : 0, n: list.length };
  }

  function validation(el, ctx) {
    var live = ctx.live;
    el.innerHTML = '<div class="panel">' +
      '<h3>信号历史验证</h3>' +
      '<p class="desc">用价格数据回看两类典型行为：<b>A 追热</b>（当日涨幅 ≥ 3% 追入）与 <b>B 等回踩</b>（当日跌 ≥ 1.5% 且 5 日累计跌 ≥ 4% 时低吸），统计买入后 1/3/5 个交易日的平均收益与胜率。</p>' +
      '<div class="kpis">' +
        '<div class="kpi"><b id="vaBoards">--</b><span>样本板块</span></div>' +
        '<div class="kpi"><b id="vaEvents">--</b><span>有效信号</span></div>' +
        '<div class="kpi"><b id="vaAvg" class="c-gold">--</b><span>T+3 均值</span></div>' +
      '</div>' +
      '<div id="vaStatus" class="note">正在载入板块历史…</div>' +
      '</div>' +
      '<div class="panel"><h3>T+1 / T+3 / T+5 平均收益</h3>' +
        '<div id="vaChart" class="chart-260"></div></div>' +
      '<div class="panel"><h3>分板块明细</h3><div id="vaTable" class="note">计算中…</div></div>' +
      '<p class="disc">口径说明：样本来自当前扫描到的概念板块中成交额居前、且已匹配到板块日线的前 12 个，取最近约 120 个交易日收盘价；买卖均按收盘价撮合，不计手续费与滑点。历史资金流未接入，A/B 规则为价格代理，仅用于比较"追热"与"等回踩"的相对表现，不代表本模型的实盘收益。' +
      (live ? '' : ' 当前为离线示例数据，结果仅用于演示。') + '</p>';

    var byAmt = ctx.boards.slice().sort(function (a, b) { return b.amount - a.amount; });
    var mapped = live ? byAmt.filter(function (b) { return global.TR.data.resolveThs(b.name); }) : byAmt;
    var pool = (mapped.length >= 5 ? mapped : byAmt).slice(0, 12);
    var tasks = pool.map(function (b) {
      return function () {
        if (!live) return Promise.resolve({ b: b, closes: b.trend || [] });
        return global.TR.data.fetchCandles(b, '01').then(function (cs) {
          return { b: b, closes: cs.map(function (c) { return c.c; }) };
        }).catch(function () {
          return global.TR.data.fetchKline(b.code, 120).then(function (c) { return { b: b, closes: c }; });
        });
      };
    });

    runLimited(tasks, 4).then(function (rows) {
      var valid = (rows || []).filter(function (r) { return r && r.closes && r.closes.length > 40; });
      if (!valid.length) {
        crossSection(el, ctx);
        return;
      }
      var totalA = [], totalB = [], perBoard = [];
      valid.forEach(function (r) {
        var a = analyze(r.closes);
        totalA = totalA.concat(a.A);
        totalB = totalB.concat(a.B);
        perBoard.push({
          name: r.b.name,
          sA: a.signalsA, sB: a.signalsB,
          t3A: avg(a.t3A), t3B: avg(a.t3B),
          hasA: a.t3A.length > 0, hasB: a.t3B.length > 0
        });
      });
      var a3 = horizonAvg(totalA, 3), b3 = horizonAvg(totalB, 3);
      if (totalA.length + totalB.length === 0) {
        crossSection(el, ctx);
        return;
      }
      setText('vaBoards', valid.length);
      setText('vaEvents', Math.round(totalA.length / 3 + totalB.length / 3));
      var best = a3.avg >= b3.avg ? a3 : b3;
      var avgEl = document.getElementById('vaAvg');
      if (avgEl) {
        avgEl.textContent = (best.avg > 0 ? '+' : '') + best.avg.toFixed(2) + '%';
        avgEl.className = best.avg > 0 ? 'c-gold' : 'c-up';
      }
      var st = document.getElementById('vaStatus');
      if (st) {
        st.innerHTML = '样本 ' + valid.length + ' 个板块 × 近 120 日；A 追热 T+3 胜率 <b>' + a3.win.toFixed(0) +
          '%</b>，B 等回踩 T+3 胜率 <b>' + b3.win.toFixed(0) + '%</b>。' +
          (a3.avg > b3.avg ? '样本期内追热占优。' : '样本期内等回踩占优，说明追高需更严格确认。');
      }

      var cats = ['T+1', 'T+3', 'T+5'];
      var seriesA = [1, 3, 5].map(function (n) { return +horizonAvg(totalA, n).avg.toFixed(2); });
      var seriesB = [1, 3, 5].map(function (n) { return +horizonAvg(totalB, n).avg.toFixed(2); });
      global.TR.charts.groupBar(document.getElementById('vaChart'), cats, [
        { name: 'A 追热', values: seriesA, color: '#ff3b5c' },
        { name: 'B 等回踩', values: seriesB, color: '#00e5ff' }
      ]);

      var tbl = document.getElementById('vaTable');
      if (tbl) {
        perBoard.sort(function (x, y) { return (y.hasA ? y.t3A : -99) - (x.hasA ? x.t3A : -99); });
        tbl.innerHTML = '<table class="vt"><thead><tr><th>板块</th><th>A 次数</th><th>A T+3</th><th>B 次数</th><th>B T+3</th></tr></thead><tbody>' +
          perBoard.map(function (p) {
            return '<tr><td>' + esc(p.name) + '</td><td class="muted">' + p.sA + '</td>' +
              '<td class="' + (p.t3A > 0 ? 'hi' : p.t3A < 0 ? 'c-up' : 'muted') + '">' + (p.hasA ? (p.t3A > 0 ? '+' : '') + p.t3A.toFixed(2) + '%' : '—') + '</td>' +
              '<td class="muted">' + p.sB + '</td>' +
              '<td class="' + (p.t3B > 0 ? 'hi' : p.t3B < 0 ? 'c-up' : 'muted') + '">' + (p.hasB ? (p.t3B > 0 ? '+' : '') + p.t3B.toFixed(2) + '%' : '—') + '</td></tr>';
          }).join('') + '</tbody></table>';
      }
    });
  }

  /* 日线历史不可用时的横截面校验：按差额分档，观察"资金强、涨幅弱"是否成立 */
  function crossSection(el, ctx) {
    var boards = ctx.boards;
    var buckets = [
      { k: '< -10', min: -999, max: -10 },
      { k: '-10~0', min: -10, max: 0 },
      { k: '0~10', min: 0, max: 10 },
      { k: '10~20', min: 10, max: 20 },
      { k: '> 20', min: 20, max: 999 }
    ];
    var rows = buckets.map(function (bk) {
      var list = boards.filter(function (b) { return b.gap >= bk.min && b.gap < bk.max; });
      return {
        k: bk.k, n: list.length,
        flow5: avg(list.map(function (b) { return b.main5Ratio; })),
        chg5: avg(list.map(function (b) { return b.chg5; })),
        chg: avg(list.map(function (b) { return b.chg; })),
        heat: avg(list.map(function (b) { return b.heat; }))
      };
    });
    var high = boards.filter(function (b) { return b.gap > 10; });
    var highRow = rows.filter(function (r) { return r.k === '> 20'; })[0] || { flow5: 0, chg5: 0 };

    el.innerHTML = '<div class="panel">' +
      '<h3>差额分层校验（横截面）</h3>' +
      '<p class="desc">当前网络下日线历史接口不可用，改用<b>当日全市场横截面</b>校验模型的内部一致性：把全部概念按差额分档，检查差额越高的一档，是否同时满足「5 日资金更强、5 日涨幅更弱」。</p>' +
      '<div class="kpis">' +
        '<div class="kpi"><b>' + boards.length + '</b><span>覆盖概念</span></div>' +
        '<div class="kpi"><b class="c-cyan">' + high.length + '</b><span>差额 &gt; 10</span></div>' +
        '<div class="kpi"><b class="c-gold">' + highRow.flow5.toFixed(2) + '%</b><span>高差额组5日净占比</span></div>' +
      '</div>' +
      '<div class="note" id="vaStatus">高差额组 5 日平均涨幅 ' + highRow.chg5.toFixed(2) +
        '%，主力净占比 ' + highRow.flow5.toFixed(2) + '%。若资金柱明显高于涨幅柱，说明"资金先行、价格未至"的差额在数据上真实存在。</div>' +
      '</div>' +
      '<div class="panel"><h3>各档：5日资金 vs 5日涨幅</h3><div id="vaChart" class="chart-260"></div></div>' +
      '<div class="panel"><h3>分档明细</h3><div id="vaTable"></div></div>' +
      '<p class="disc">口径：分位与差额均由当日快照计算，5 日资金为 5 日主力净额占成交额的比例均值，5 日涨幅为板块 5 个交易日涨跌幅均值。横截面只能证明结构差异存在，不能替代历史收益回测；日线接口恢复后刷新页面即可看到完整的 T+1/T+3/T+5 验证。</p>';

    global.TR.charts.groupBar(document.getElementById('vaChart'), rows.map(function (r) { return r.k; }), [
      { name: '5日主力净占比 %', values: rows.map(function (r) { return +r.flow5.toFixed(2); }), color: '#ffd76a' },
      { name: '5日涨幅 %', values: rows.map(function (r) { return +r.chg5.toFixed(2); }), color: '#00e5ff' }
    ]);

    var tbl = document.getElementById('vaTable');
    if (tbl) {
      tbl.innerHTML = '<table class="vt"><thead><tr><th>差额档</th><th>数量</th><th>5日净占比</th><th>5日涨幅</th><th>今日涨幅</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><td>' + r.k + '</td><td class="muted">' + r.n + '</td>' +
            '<td class="' + (r.flow5 > 0 ? 'hi' : 'c-up') + '">' + r.flow5.toFixed(2) + '%</td>' +
            '<td>' + (r.chg5 > 0 ? '+' : '') + r.chg5.toFixed(2) + '%</td>' +
            '<td>' + (r.chg > 0 ? '+' : '') + r.chg.toFixed(2) + '%</td></tr>';
        }).join('') + '</tbody></table>';
    }
  }

  function setText(id, v) {
    var el = document.getElementById(id);
    if (el) el.textContent = v;
  }

  function method(el) {
    var cfg = global.TR.data.CFG;
    var n = (cfg.wHeat + cfg.wFund + cfg.wLow) || 1;
    var w1 = (cfg.wHeat / n).toFixed(2), w2 = (cfg.wFund / n).toFixed(2), w3 = (cfg.wLow / n).toFixed(2);
    el.innerHTML = '<div class="panel">' +
      '<h3>我们在找什么</h3>' +
      '<p class="desc">热点题材的收益通常来自两段：<b>资金进场</b>与<b>价格兑现</b>。二者之间常存在时间差——资金已经买入，但价格尚未充分上涨。本工具把这部分时间差量化成「差额」，并把它和「热度」放进同一张四象限图，帮助优先关注<b>资金先至、价格未至</b>的方向，同时规避已经充分兑现的高位方向。</p>' +
      '</div>' +
      '<div class="panel"><h3>四象限</h3>' +
      '<div class="method-step"><div class="n">1</div><div class="tx"><b>主攻</b>：热度 ≥ 56 且差额 ≥ 0。量价资金共振，动能最完整，但需要确认不是最后一波。</div></div>' +
      '<div class="method-step"><div class="n">2</div><div class="tx"><b>待引爆</b>：差额 ≥ ' + cfg.seedGap + ' 且热度中等。资金先行、价格未至，是本模型的核心关注区，需等待价格确认。</div></div>' +
      '<div class="method-step"><div class="n">3</div><div class="tx"><b>高位</b>：热度 ≥ 60 但差额 ≤ -10。价格已充分消化资金，追高性价比低。</div></div>' +
      '<div class="method-step"><div class="n">4</div><div class="tx"><b>观察</b>：其余情况，方向未明，只做跟踪不做动作。</div></div>' +
      '</div>' +
      '<div class="panel"><h3>打分公式</h3>' +
      '<div class="formula">' +
      '热度 = 0.32·今日涨速 + 0.20·5日涨幅 + 0.26·成交额 + 0.22·上涨家数占比\n' +
      '资金 = 0.38·今日净额占比 + 0.32·5日净额占比 + 0.30·今日净额规模\n' +
      '消化 = 0.62·(今日涨速与换手) + 0.38·5日涨幅\n' +
      '差额 = <em>资金 − 消化</em>\n' +
      '综合 = <em>' + w1 + '</em>·热度 + <em>' + w2 + '</em>·资金 + <em>' + w3 + '</em>·(100 − 消化) − 高位惩罚\n' +
      '待引爆 = 差额 ≥ ' + cfg.seedGap + ' 且未落入主攻/高位</div>' +
      '<p class="desc">所有分位都在当日全市场概念板块内部计算，因此分数是相对强弱，而不是绝对涨跌；5 日维度用主力 5 日净额占比与 5 日涨跌幅，避免单日噪声。</p>' +
      '</div>' +
      '<div class="panel"><h3>信号确认与失效</h3>' +
      '<div class="checklist">' +
        '<span>次日主力净额仍为正</span><span>上涨家数占比 &gt; 60%</span>' +
        '<span>板块指数站稳 5 日均线</span><span>差额维持 +5 以上</span>' +
      '</div>' +
      '<p class="desc" style="margin-top:10px">出现「主力转为净流出 + 差额跌破 -5 + 指数失守 5 日线」三者叠加，视为差额信号失效，应退出跟踪。</p>' +
      '</div>' +
      '<div class="panel"><h3>发酵事件与策略回测口径</h3>' +
      '<div class="method-step"><div class="n">E</div><div class="tx">剧场与挖掘页使用的是板块<b>日线</b>（同花顺概念板块行情），由收盘价、最高/最低价与成交量的关系识别放量启动、跳空高开、阶段新高、加速拉升、情绪高潮、放量滞涨、跌破 20 日线、缩量回踩、退潮九类量价事件，并把窗口划分为「蓄势 → 启动 → 加速 → 高潮 → 退潮」。</div></div>' +
      '<div class="method-step"><div class="n">F</div><div class="tx">事件只来自量价，不含新闻、政策、公告与个股信息；AI 解读同样被约束为只能引用这些量价事件，不得编造消息面。</div></div>' +
      '<div class="method-step"><div class="n">G</div><div class="tx">策略回测按<b>收盘入场</b>：当日满足入场条件则按收盘价建仓，持有期内盘中止损/止盈优先触发，否则到期按收盘价离场。样本为所选题材池内的全部历史信号，胜率与均值只描述历史，不代表未来。</div></div>' +
      '<div class="method-step"><div class="n">H</div><div class="tx">自动保留按「均值 × 胜率 × 样本权重 + 回撤惩罚」打分，只保留样本数达标且均值为正的策略；不达标时宁可不保留。</div></div>' +
      '</div>' +
      '<div class="panel"><h3>数据口径与局限</h3>' +
      '<div class="method-step"><div class="n">A</div><div class="tx">行情来自公开的概念板块快照（成交额、涨跌幅、主力净流入、涨跌家数等），盘中约每分钟更新一次，非逐笔撮合数据。</div></div>' +
      '<div class="method-step"><div class="n">B</div><div class="tx">「主力净流入」为按成交单笔金额划分的统计口径，不同软件存在差异，只用于横向比较。</div></div>' +
      '<div class="method-step"><div class="n">C</div><div class="tx">分位打分在极端行情（板块数量骤减、数据缺失）时会失真，此时应降低权重、人工复核。</div></div>' +
      '<div class="method-step"><div class="n">D</div><div class="tx">本工具输出的是「关注优先级」而非买卖指令，不构成投资建议。</div></div>' +
      '</div>' +
      '<p class="disc">数据源：东方财富公开行情接口。离线时自动切换为示例快照，仅用于展示交互，不代表真实行情。</p>';
  }

  global.TR.views = { validation: validation, method: method };
})(window);
