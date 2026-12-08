/* 渲染层：指数条 / 情绪温度 / 筛选 / 题材卡片 / 详情抽屉 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};

  var PHASE = {
    seed: { label: '待引爆' },
    res: { label: '主攻' },
    risk: { label: '高位' },
    watch: { label: '观察' }
  };

  function fmt() { return global.TR.data.fmt; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function cls(v) { return v > 0 ? 'c-up' : v < 0 ? 'c-down' : 'c-dim'; }

  function motionOn() {
    var cfg = global.TR.data && global.TR.data.CFG;
    return !(cfg && cfg.motion === 0);
  }

  /* 数字滚动：rAF + 三次缓出，避免掉帧 */
  function countUp(el, to, opts) {
    if (!el) return;
    opts = opts || {};
    var dec = opts.dec || 0, pre = opts.pre || '', suf = opts.suf || '';
    var from = parseFloat(el.dataset.cur);
    if (!isFinite(from)) from = opts.from != null ? opts.from : 0;
    el.dataset.cur = to;
    if (el._raf) cancelAnimationFrame(el._raf);
    if (!motionOn() || Math.abs(to - from) < 0.5) {
      el.textContent = pre + Number(to).toFixed(dec) + suf;
      return;
    }
    var t0 = 0, dur = opts.dur || 620;
    function step(t) {
      if (!t0) t0 = t;
      var p = Math.min(1, (t - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = pre + (from + (to - from) * e).toFixed(dec) + suf;
      if (p < 1) el._raf = requestAnimationFrame(step);
    }
    el._raf = requestAnimationFrame(step);
  }

  /* ---------- 指数条 ---------- */
  function indices(list) {
    var wraps = document.querySelectorAll('.idx-strip');
    if (!wraps || !wraps.length) return;
    var html;
    if (!list || !list.length) {
      html = ['上证', '深成', '创业板'].map(function (n) {
        return '<div class="idx"><span>' + n + '</span><b>--</b></div>';
      }).join('');
    } else {
      html = list.map(function (d) {
        var name = String(d.name || '').replace('指数', '').replace('证成', '成').replace('创业板指', '创业板');
        return '<div class="idx"><span>' + esc(name) + '</span><b class="' + cls(d.chg) + '">' +
          (d.price ? d.price.toFixed(2) : '--') + '</b><i class="' + cls(d.chg) + '">' + fmt().pct(d.chg) + '</i></div>';
      }).join('');
    }
    Array.prototype.forEach.call(wraps, function (wrap) { wrap.innerHTML = html; });
  }

  /* ---------- 情绪温度 ---------- */
  function hero(boards, live) {
    var vis = global.TR.includeBoard ? boards.filter(function (b) { return global.TR.includeBoard(b.name); }) : boards;
    var upCount = vis.filter(function (b) { return b.chg > 0; }).length;
    var upRatio = vis.length ? upCount / vis.length * 100 : 0;
    var avg = vis.length ? vis.reduce(function (s, b) { return s + b.chg; }, 0) / vis.length : 0;
    var temp = Math.max(0, Math.min(100, 18 + upRatio * 0.62 + avg * 6.2));

    var tempVal = document.getElementById('tempVal');
    var tempLabel = document.getElementById('tempLabel');
    var tempFill = document.getElementById('tempFill');
    if (tempVal) countUp(tempVal, +temp.toFixed(0), { dur: 760 });
    if (tempLabel) {
      tempLabel.textContent = temp < 25 ? '冰点' : temp < 42 ? '偏冷' : temp < 58 ? '中性' : temp < 75 ? '偏热' : '过热';
    }
    if (tempFill) {
      tempFill.style.left = Math.min(94, temp) + '%';
      tempFill.style.width = '8px';
      tempFill.style.transform = 'translateX(-50%)';
    }

    var seed = vis.filter(function (b) { return b.phase === 'seed'; }).length;
    var res = vis.filter(function (b) { return b.phase === 'res'; }).length;
    var risk = vis.filter(function (b) { return b.phase === 'risk'; }).length;
    countUp(document.getElementById('statAll'), vis.length, { dur: 780 });
    countUp(document.getElementById('statDeep'), seed + res, { dur: 780 });
    countUp(document.getElementById('statSeed'), seed, { dur: 880 });
    countUp(document.getElementById('statRisk'), risk, { dur: 880 });

    var hotFund = vis.slice().sort(function (a, b) { return b.main - a.main; })[0];
    var hottest = vis.slice().sort(function (a, b) { return b.heat - a.heat; })[0];
    var gapTop = vis.slice().sort(function (a, b) { return b.gap - a.gap; })[0];
    var text = '全市场 <b>' + vis.length + '</b> 个板块中 <b>' + upCount + '</b> 个上涨，平均涨幅 <b>' +
      fmt().pct(avg) + '</b>。';
    if (hotFund) text += '主力净流入居前的是 <b>' + esc(hotFund.name) + '</b>（' + fmt().money(hotFund.main) + '）。';
    if (hottest) text += '热度极值出现在 <b>' + esc(hottest.name) + '</b>（' + Math.round(hottest.heat) + ' 分）。';
    if (gapTop) text += '差额最大的是 <b>' + esc(gapTop.name) + '</b>（' + (gapTop.gap > 0 ? '+' : '') + Math.round(gapTop.gap) + ' 分），资金领先价格。';
    if (!live) text += ' <b class="c-amber">当前行情源不可用。</b>';
    var box = document.getElementById('marketVerdict');
    if (box) box.innerHTML = text;

    var pw = document.getElementById('progressWrap');
    if (pw) pw.classList.add('done');
  }

  function setText(id, v) {
    var el = document.getElementById(id);
    if (el) el.textContent = v;
  }

  /* ---------- 筛选与排序 ---------- */
  function filters(state) {
    var vis = global.TR.includeBoard ? state.boards.filter(function (b) { return global.TR.includeBoard(b.name); }) : state.boards;
    var counts = { all: vis.length, seed: 0, res: 0, risk: 0, watch: 0 };
    vis.forEach(function (b) { counts[b.phase] = (counts[b.phase] || 0) + 1; });
    var items = [['all', '全部'], ['seed', '待引爆'], ['res', '主攻'], ['risk', '高位'], ['watch', '观察']];
    var wrap = document.getElementById('filters');
    if (!wrap) return;
    wrap.innerHTML = items.map(function (it) {
      return '<button class="chip' + (state.filter === it[0] ? ' on' : '') + '" data-filter="' + it[0] +
        '">' + it[1] + '<b>' + (counts[it[0]] || 0) + '</b></button>';
    }).join('');
  }

  function sorts(state) {
    var items = [['score', '综合分'], ['heat', '热度'], ['gap', '差额'], ['main', '主力净额']];
    var wrap = document.getElementById('sortRow');
    if (!wrap) return;
    wrap.innerHTML = '<span class="lbl">排序</span>' + items.map(function (it) {
      return '<button class="seg' + (state.sort === it[0] ? ' on' : '') + '" data-sort="' + it[0] + '">' + it[1] + '</button>';
    }).join('') + '<button class="seg cfg-btn" id="btnCfg">自定义</button>';
  }

  /* ---------- 题材卡片 ---------- */
  function cardHtml(b, i) {
    var f = fmt();
    var ph = PHASE[b.phase] || PHASE.watch;
    var trend = b.trend && b.trend.length > 1 ? b.trend.slice(-120) : null;
    var svg = trend ? global.TR.charts.spark(trend, global.TR.charts.colors[b.phase]) : '';
    var rankCls = i === 0 ? ' top1' : i === 1 ? ' top2' : i === 2 ? ' top3' : '';
    var lead = b.leadName
      ? '领涨 · ' + esc(b.leadName) + ' ' + f.pct(b.leadChg)
      : (b.up + b.down > 0 ? '上涨 ' + b.up + ' / 下跌 ' + b.down : '样本快照');
    return '<article class="card ' + b.phase + '" data-code="' + esc(b.code) + '" style="--i:' + Math.min(i, 12) + '">' +
      '<div class="card-top">' +
        '<span class="rank' + rankCls + '">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<div style="min-width:0">' +
          '<span class="card-name">' + esc(b.name) + '</span>' +
          '<span class="card-code">' + esc(b.code) + '</span>' +
        '</div>' +
        '<span class="phase ' + b.phase + '">' + ph.label + '</span>' +
      '</div>' +
      '<div class="score-row">' +
        '<div class="score-main"><div class="v">' + b.score + '<small>分</small></div><div class="k">综合评分</div></div>' +
        '<div class="score-side">' +
          '<div class="mini-legend"><span>热度 <b>' + Math.round(b.heat) + '</b></span>' +
          '<span>差额 <b class="c-gold">' + (b.gap > 0 ? '+' : '') + Math.round(b.gap) + '</b></span>' +
          '<span>主力占比 <b class="' + cls(b.mainRatio) + '">' + b.mainRatio.toFixed(2) + '%</b></span></div>' +
          '<div class="bar' + (b.phase === 'risk' ? ' dim' : b.phase === 'res' ? ' gold' : '') + '"><i style="width:' + b.score + '%"></i></div>' +
          '<div class="bar dim" style="margin-top:4px"><i style="width:' + Math.min(100, Math.max(2, b.heat)) + '%"></i></div>' +
        '</div>' +
      '</div>' +
      '<p class="note">上涨 '+b.up+' / 下跌 '+b.down+' · 强弱 Z '+esc(b.strength)+' · 毛流入/出未披露</p>' + (global.TR.labels?.[b.name] ? '<p>'+esc(global.TR.labels[b.name].time.slice(0,10)+" · "+global.TR.labels[b.name].text)+'</p>' : '') +
      '<div class="metrics">' +
        '<div><b>' + f.money(b.amount) + '</b><span>成交额</span></div>' +
        '<div><b class="' + cls(b.main) + '">' + f.money(b.main) + '</b><span>主力净额</span></div>' +
        '<div><b>' + b.turnover.toFixed(1) + '%</b><span>换手率</span></div>' +
        '<div><b class="' + cls(b.chg) + '">' + f.pct(b.chg) + '</b><span>涨跌幅</span></div>' +
      '</div>' +
      '<div class="card-foot"><span class="lead">' + lead + '</span><span class="go">详情</span></div>' +
    '</article>';
  }

  function list(boards, loading, sortKey) {
    var wrap = document.getElementById('themeList');
    if (!wrap) return;
    if (loading) {
      wrap.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
      setText('listMeta', '扫描中…');
      return;
    }
    if (!boards.length) {
      wrap.innerHTML = '<div class="empty">没有符合条件的题材<br/><b>换个筛选条件或关键词试试</b></div>';
      setText('listMeta', '0 个结果');
      return;
    }
    var cfg = global.TR.data.CFG || {};
    var cap = Math.max(5, Math.min(50, +cfg.listN || 10));
    var shown = boards.slice(0, cap);
    wrap.innerHTML = shown.map(cardHtml).join('');
    setText('listMeta', '显示 ' + shown.length + ' / 共 ' + boards.length + ' 个 · 按' +
      ({ score: '综合分', heat: '热度', gap: '差额', main: '主力净额' }[sortKey] || '综合分') + '排序');
  }

  function updateSpark(code, closes) {
    var box = document.querySelector('.spark[data-spark="' + code + '"]');
    if (!box || !closes || closes.length < 2) return;
    var board = (global.TR.state && global.TR.state.boards || []).filter(function (b) { return b.code === code; })[0];
    box.innerHTML = global.TR.charts.spark(closes.slice(-120), global.TR.charts.colors[board ? board.phase : 'watch']);
  }

  /* ---------- 详情抽屉 ---------- */
  function openDrawer(b, opts) {
    var overlay = document.getElementById('overlay');
    var sheet = document.getElementById('sheet');
    if (!overlay || !sheet) return;
    var f = fmt();
    var cfg = global.TR.data.CFG;
    var ph = PHASE[b.phase] || PHASE.watch;
    var trend = b.trend && b.trend.length > 1 ? b.trend.slice(-240) : null;
    var bars = [
      ['今日涨速分位', b.parts.chg],
      ['5日涨幅分位', b.parts.chg5],
      ['成交额分位', b.parts.amt],
      ['上涨占比', b.parts.breadth],
      ['净额占比分位', b.parts.flowRatio],
      ['5日净额占比分位', b.parts.flowRatio5]
    ].map(function (r) {
      return '<div class="bar-row"><span>' + r[0] + '</span><div class="track"><i style="width:' +
        Math.max(2, Math.min(100, r[1])) + '%"></i></div><b>' + Math.round(r[1]) + '</b></div>';
    }).join('');

    var scens = (b.scenarios || []).slice();
    var probs = scens.map(function (s) { return Math.round(s.p); });
    if (probs.length === 3) {
      probs[2] = Math.max(0, 100 - probs[0] - probs[1]);
    }
    var scen = scens.map(function (s, idx) {
      var p = probs[idx] != null ? probs[idx] : Math.round(s.p);
      var color = s.k === '乐观' ? 'linear-gradient(90deg,#ffd76a,#ffb020)' : s.k === '中性' ? 'linear-gradient(90deg,#00e5ff,#8a5bff)' : 'linear-gradient(90deg,#ff3b5c,#ff2fd6)';
      return '<div class="scen-row"><span>' + s.k + '</span><div class="track"><i style="width:' + p +
        '%;background:' + color + '"></i></div><b>' + p + '% · ' + s.s + '</b></div>';
    }).join('');

    var risks = b.risks.map(function (r) {
      return '<div class="risk-item' + (r.ok ? ' ok' : '') + '">' + esc(r.t) + '</div>';
    }).join('');

    sheet.innerHTML = '<div class="sheet-grab"></div>' +
      '<div class="d-head"><div class="d-title"><h3>' + esc(b.name) + '</h3>' +
        '<div class="sub"><span>' + esc(b.code) + '</span><span>板块点位 ' + (b.price ? b.price.toFixed(2) : '--') + '</span>' +
        '<span class="' + cls(b.chg) + '">' + f.pct(b.chg) + '</span>' +
        '<span>' + (opts.live ? esc(global.TR.quoteMeta?.status || '东方财富') : '行情暂不可用') + '</span></div></div>' +
        '<button class="close-btn" aria-label="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="d-score">' +
        '<div class="box hl"><b data-to="' + b.score + '">0</b><span>综合评分</span></div>' +
        '<div class="box"><b class="c-cyan" data-to="' + Math.round(b.heat) + '">0</b><span>热度</span></div>' +
        '<div class="box"><b class="c-gold" data-to="' + Math.round(b.gap) + '" data-sign="1">0</b><span>差额</span></div>' +
      '</div>' +
      '<p class="verdict2"><b>' + ph.label + '</b> · ' + esc(b.verdict) + '</p>' +
      '<div class="d-sec"><h4>热度与资金拆解</h4><div class="bars">' + bars + '</div></div>' +
      '<div class="d-sec"><h4>关键数据</h4><div class="stat-grid">' +
        '<div class="stat"><b>' + f.money(b.amount) + '</b><span>成交额</span></div>' +
        '<div class="stat"><b class="' + cls(b.main) + '">' + f.money(b.main) + '</b><span>主力净额</span></div>' +
        '<div class="stat"><b class="' + cls(b.main5) + '">' + f.money(b.main5) + '</b><span>5日主力净额</span></div>' +
        '<div class="stat"><b>' + b.turnover.toFixed(1) + '%</b><span>换手率</span></div>' +
        '<div class="stat"><b class="' + cls(b.chg5) + '">' + f.pct(b.chg5) + '</b><span>5日涨跌幅</span></div>' +
        '<div class="stat"><b class="' + cls(b.chg60) + '">' + f.pct(b.chg60) + '</b><span>60日涨跌幅</span></div>' +
      '</div></div>' +
      '<div class="d-sec"><h4>K线<span id="kMeta">日K · 不复权</span></h4>' +
        '<div class="k-seg" id="kSeg">' +
          [['01', '日K'], ['11', '周K'], ['21', '月K']].map(function (it) {
            return '<button class="seg' + (cfg.kperiod === it[0] ? ' on' : '') + '" data-period="' + it[0] + '">' + it[1] + '</button>';
          }).join('') +
        '</div>' +
        '<div id="dKline" class="chart-200"><div class="k-load">K线载入中…</div></div>' +
        '<div id="kMsg" class="note"></div>' +
      '</div>' +
      '<div class="d-sec"><h4>今日分时<span>1 分钟收盘价</span></h4><div class="spark" id="dTrend" style="height:46px">' +
        (trend ? global.TR.charts.spark(trend.slice(-240), global.TR.charts.colors[b.phase]) : '<span class="note">分时载入中…</span>') +
      '</div></div>' +
      '<div class="d-sec"><h4>情景推演<span>主观概率，仅供参考</span></h4><div class="scen">' + scen + '</div></div>' +
      '<div class="d-sec"><h4>成分股<span>主力净流入 Top10</span></h4><div id="dMembers">' +
        (opts.live ? '<span class="note">成分股载入中…</span>' : '<span class="note">暂无成分股明细</span>') +
      '</div></div>' +
      '<div class="d-sec"><h4>风险与结构</h4><div class="risk-list">' + risks + '</div></div>' +
      '<div class="d-sec"><h4>信号确认清单</h4><div class="checklist">' +
        '<span>次日竞价主力净额仍为正</span><span>上涨家数占比 &gt; 60%</span><span>板块指数不破 5 日均线</span><span>差额维持在 +5 以上</span>' +
      '</div></div>' +
      '<p class="note">指标由公开行情按固定公式计算，不含任何未来数据；情景概率为主观推演，不构成投资建议。</p>';

    overlay.classList.add('on');
    document.body.style.overflow = 'hidden';
    var closeBtn = sheet.querySelector('.close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);

    Array.prototype.forEach.call(sheet.querySelectorAll('.d-score b[data-to]'), function (el) {
      var to = parseFloat(el.dataset.to) || 0;
      countUp(el, to, { from: 0, dur: 700, pre: el.dataset.sign && to > 0 ? '+' : '' });
    });

    if (global.TR.attachBoard) global.TR.attachBoard(sheet,b);
    loadKline(b, cfg.kperiod);
    var kSeg = sheet.querySelector('#kSeg');
    if (kSeg) kSeg.addEventListener('click', function (e) {
      var btn = e.target.closest('.seg');
      if (!btn || btn.classList.contains('on')) return;
      Array.prototype.forEach.call(kSeg.querySelectorAll('.seg'), function (x) { x.classList.toggle('on', x === btn); });
      global.TR.data.saveCfg({ kperiod: btn.dataset.period });
      loadKline(b, btn.dataset.period);
    });

    if (opts.live) {
      const memberBox = sheet.querySelector('#dMembers');
      global.TR.data.fetchMembers(b.code, 10).then(function (list2) {
        var box = memberBox && memberBox.isConnected ? memberBox : null;
        if (!box) return;
        if (!list2.length) { box.innerHTML = '<span class="note">暂无成分股数据</span>'; return; }
        box.innerHTML = '<table class="tbl"><thead><tr><th>名称</th><th>涨跌</th><th>主力净额</th></tr></thead><tbody>' +
          list2.map(function (s) {
            return '<tr><td class="nm">' + global.TR.stockButtons(s.code,s.name,b.name) + '<span class="card-code">' + esc(s.code) + '</span></td>' +
              '<td class="' + cls(s.chg) + '">' + f.pct(s.chg) + '</td>' +
              '<td class="' + cls(s.main) + '">' + f.money(s.main) + '</td></tr>';
          }).join('') + '</tbody></table>';
      }).catch(function () {
        var box = memberBox && memberBox.isConnected ? memberBox : null;
        if (box) box.innerHTML = '<span class="note">成分股接口暂不可用</span>';
      });
    }
  }

  /* ---------- K 线 ---------- */
  var kChart = null, kToken = 0;
  var K_LABEL = { '01': '日K', '11': '周K', '21': '月K' };

  function loadKline(b, period) {
    period = period || '01';
    var host = document.getElementById('dKline');
    if (!host) return;
    var token = ++kToken;
    var msg = document.getElementById('kMsg');
    var meta = document.getElementById('kMeta');
    if (meta) meta.textContent = (K_LABEL[period] || '日K') + ' · 不复权';
    if (msg) msg.textContent = '';
    if (kChart) { try { kChart.dispose(); } catch (e) {} kChart = null; }
    host.innerHTML = '<div class="k-load">K线载入中…</div>';

    global.TR.data.fetchCandles(b, period).then(function (cs) {
      if (token !== kToken) return;
      var box = document.getElementById('dKline');
      if (!box) return;
      box.innerHTML = '';
      requestAnimationFrame(function () {
        if (token !== kToken) return;
        var target = document.getElementById('dKline');
        if (!target) return;
        kChart = global.TR.charts.candlestick(target, cs, {});
        if (!kChart) { target.innerHTML = '<div class="k-load">图表初始化失败</div>'; return; }
        var m = document.getElementById('kMsg');
        if (m) {
          var tn = cs.thsName && cs.thsName !== b.name ? ' · 匹配同花顺板块「' + cs.thsName + '」' : ' · 同花顺板块指数口径';
          m.innerHTML = cs.length + ' 根 K 线' + tn + ' · 双指可缩放';
        }
      });
    }).catch(function (err) {
      if (token !== kToken) return;
      var box = document.getElementById('dKline');
      if (!box) return;
      var nomap = err && err.nomap;
      box.innerHTML = '<div class="k-load">' + (nomap ? '该题材暂无匹配的板块 K 线' : 'K线数据暂不可用') + '</div>';
      var m = document.getElementById('kMsg');
      if (m) {
        m.textContent = nomap
          ? '题材名称未匹配到同花顺概念代码，可参考下方今日分时走势。'
          : '同花顺日线接口暂不可达，可稍后重试。';
      }
    });
  }

  /* ---------- 自定义设置 ---------- */
  function openSettings() {
    var overlay = document.getElementById('overlay');
    var sheet = document.getElementById('sheet');
    if (!overlay || !sheet) return;
    var data = global.TR.data;
    var cfg = data.CFG;

    function wsum() { return (cfg.wHeat + cfg.wFund + cfg.wLow) || 1; }
    function share(v) { return Math.round(v / wsum() * 100); }
    function ctl(key, label, val, min, max, unit) {
      return '<div class="ctl" data-key="' + key + '">' +
        '<div class="ctl-top"><span>' + label + '</span><b>—</b></div>' +
        '<input type="range" min="' + min + '" max="' + max + '" step="1" value="' + val + '" data-cfg="' + key + '" data-unit="' + (unit || '') + '">' +
        '</div>';
    }

    sheet.innerHTML = '<div class="sheet-grab"></div>' +
      '<div class="d-head"><div class="d-title"><h3>自定义</h3>' +
        '<div class="sub"><span>权重与阈值改动后立即重算全部题材</span></div></div>' +
        '<button class="close-btn" aria-label="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="d-sec"><h4>评分权重<span>三项自动归一化</span></h4>' +
        ctl('wHeat', '热度', cfg.wHeat, 0, 100) +
        ctl('wFund', '资金', cfg.wFund, 0, 100) +
        ctl('wLow', '低位（未消化）', cfg.wLow, 0, 100) +
      '</div>' +
      '<div class="d-sec"><h4>待引爆阈值<span>差额达到该值即归入待引爆</span></h4>' +
        ctl('seedGap', '差额阈值', cfg.seedGap, 0, 30, ' 分') +
      '</div>' +
      '<div class="d-sec"><h4>默认 K 线周期</h4><div class="k-seg" data-seg="kperiod">' +
        [['01', '日K'], ['11', '周K'], ['21', '月K']].map(function (it) {
          return '<button class="seg' + (cfg.kperiod === it[0] ? ' on' : '') + '" data-val="' + it[0] + '">' + it[1] + '</button>';
        }).join('') +
      '</div></div>' +
      '<div class="d-sec"><h4>动效</h4><div class="k-seg" data-seg="motion">' +
        [['1', '流畅'], ['0', '精简']].map(function (it) {
          return '<button class="seg' + (String(cfg.motion) === it[0] ? ' on' : '') + '" data-val="' + it[0] + '">' + it[1] + '</button>';
        }).join('') +
      '</div></div>' +
      (global.TR.setup ? global.TR.setup.aiSection() : '') +
      '<div class="d-sec"><button class="reset-btn" id="cfgReset">恢复默认</button></div>' +
      '<p class="note">配置保存在本机浏览器，不上传服务器。K 线来自同花顺概念板块公开行情，按题材名称匹配板块代码，未匹配到的题材会提示不可用。</p>';

    function sync() {
      Array.prototype.forEach.call(sheet.querySelectorAll('.ctl'), function (box) {
        var key = box.dataset.key;
        var b = box.querySelector('b');
        var unit = box.querySelector('input').dataset.unit;
        if (!b) return;
        b.textContent = key === 'seedGap' ? cfg.seedGap + ' 分' : share(cfg[key]) + '%';
      });
    }

    var rafId = null;
    function push() {
      if (rafId) return;
      rafId = requestAnimationFrame(function () {
        rafId = null;
        if (global.TR.onConfigChange) global.TR.onConfigChange();
      });
    }

    Array.prototype.forEach.call(sheet.querySelectorAll('input[type=range]'), function (inp) {
      inp.addEventListener('input', function () {
        var patch = {};
        patch[inp.dataset.cfg] = parseInt(inp.value, 10) || 0;
        data.saveCfg(patch);
        sync();
        push();
      });
    });

    Array.prototype.forEach.call(sheet.querySelectorAll('.k-seg'), function (seg) {
      seg.addEventListener('click', function (e) {
        var btn = e.target.closest('.seg');
        if (!btn) return;
        var key = seg.dataset.seg;
        if (key !== 'kperiod' && key !== 'motion') return; /* 其余分段交给 setup 绑定 */
        Array.prototype.forEach.call(seg.querySelectorAll('.seg'), function (x) { x.classList.toggle('on', x === btn); });
        if (key === 'kperiod') data.saveCfg({ kperiod: btn.dataset.val });
        else data.saveCfg({ motion: parseInt(btn.dataset.val, 10) });
        push();
      });
    });

    if (global.TR.setup && global.TR.setup.bind) global.TR.setup.bind(sheet);

    var reset = sheet.querySelector('#cfgReset');
    if (reset) reset.addEventListener('click', function () {
      data.resetCfg();
      openSettings();
      if (global.TR.onConfigChange) global.TR.onConfigChange();
      toast('已恢复默认配置');
    });

    var closeBtn = sheet.querySelector('.close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);

    sync();
    overlay.classList.add('on');
    document.body.style.overflow = 'hidden';
  }

  function closeDrawer() {
    var overlay = document.getElementById('overlay');
    if (overlay) overlay.classList.remove('on');
    var pm = document.getElementById('panelMask');
    /* 弹层面板仍打开时保持页面锁定 */
    document.body.style.overflow = (pm && !pm.hidden) ? 'hidden' : '';
    if (kChart) { try { kChart.dispose(); } catch (e) {} kChart = null; }
    kToken++;
  }

  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2200);
  }

  global.TR.render = {
    indices: indices, hero: hero, filters: filters, sorts: sorts,
    list: list, updateSpark: updateSpark,
    openDrawer: openDrawer, openSettings: openSettings, closeDrawer: closeDrawer,
    countUp: countUp, toast: toast, esc: esc
  };
})(window);
