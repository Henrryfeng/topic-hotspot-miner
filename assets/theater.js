/* 剧场：K 线逐根演练 + 事件标记 + 旁白 + 阶段推进 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};
  var TR = global.TR;

  var st = {
    board: null, candles: [], ev: null, chart: null, timer: null, ro: null,
    idx: 0, start: 0, end: 0, from: 0, playing: false, speed: 1,
    ai: null, aiLines: null, booted: false, boards: [], loadedCode: '', dmN: 0,
    dates: []
  };
  /* 固定回放视口宽度：窗口不再随进度变宽，K 线以恒定宽度向左滚动 */
  var SPAN = 90;

  function $(id) { return document.getElementById(id); }
  function fmtPct(v) { return (v > 0 ? '+' : '') + v.toFixed(1) + '%'; }

  function fillChips(boards) {
    var host = $('thChips');
    if (!host || !boards) return;
    st.boards = boards;
    var list = boards.filter(function (b) { return TR.data.resolveThs(b.name); }).slice(0, 8);
    if (!list.length) list = boards.slice(0, 8);
    host.innerHTML = list.map(function (b) {
      var on = st.board && st.board.code === b.code ? ' on' : '';
      return '<button class="th-chip' + on + '" data-code="' + b.code + '"><b>' + TR.render.esc(b.name) + '</b>' +
        '<span>' + b.score + '</span></button>';
    }).join('');
    if (!st.board && list.length) st.board = list[0];
    var sub = $('thSub');
    if (sub && st.board) sub.textContent = st.board.name + ' · 近 500 个交易日逐根回放，观察资金与情绪的发酵过程';
  }

  function phaseBar(stage) {
    var host = $('thPhase');
    if (!host) return;
    var S = TR.events.STAGES;
    host.innerHTML = S.map(function (s) {
      return '<div class="ph' + (s === stage ? ' on' : '') + '"><i></i><span>' + s + '</span></div>';
    }).join('');
  }

  /* 回放窗口内已推进到的量价事件：与「区间涨跌」同一口径（从回放起点算起） */
  function windowEvents(cursor) {
    if (!st.ev) return [];
    return st.ev.eventsBefore(cursor).filter(function (e) { return e.i >= st.from; });
  }

  function kpis(cursor) {
    if (!st.ev) return;
    var arr = st.ev.candles;
    var base = arr[st.from].c, cur = arr[cursor].c;
    var ret = (cur - base) / base * 100;
    var maxDay = 0;
    for (var i = st.from + 1; i <= cursor; i++) maxDay = Math.max(maxDay, Math.abs((arr[i].c - arr[i - 1].c) / arr[i - 1].c * 100));
    var evs = windowEvents(cursor).length;
    var stage = st.ev.stageAt(cursor);
    var retEl = $('thRet'), evEl = $('thEvN'), mdEl = $('thMaxD'), stEl = $('thStage');
    if (retEl) {
      retEl.className = ret >= 0 ? 'up' : 'down';
      TR.render.countUp(retEl, +ret.toFixed(1), { dec: 1, suf: '%', pre: ret > 0 ? '+' : '', from: 0, dur: 240 });
    }
    if (evEl) evEl.textContent = evs;
    if (mdEl) TR.render.countUp(mdEl, +maxDay.toFixed(1), { dec: 1, suf: '%', from: 0, dur: 240 });
    if (stEl) stEl.textContent = stage;
  }

  function narrate(cursor) {
    if (!st.ev) return;
    var evs = windowEvents(cursor);
    var last = evs[evs.length - 1];
    var textEl = $('thNarrText'), tagEl = $('thNarrTag');
    if (!textEl) return;
    var text;
    if (!last) {
      text = '回放开始：' + TR.events.shortDate(st.ev.candles[st.from].d) + ' 起，观察题材如何被资金点火。';
    } else if (st.aiLines && st.aiLines[last.d]) {
      text = st.aiLines[last.d];
    } else {
      text = last.text;
    }
    if (textEl.textContent !== text) {
      textEl.textContent = text;
      textEl.classList.remove('in');
      void textEl.offsetWidth;
      textEl.classList.add('in');
    }
    if (tagEl) tagEl.textContent = st.aiLines ? 'AI 旁白' : '量价旁白';
    Array.prototype.forEach.call(document.querySelectorAll('.ev-item'), function (el) {
      var i = +el.dataset.i;
      el.classList.toggle('on', last && i === last.i);
      el.classList.toggle('done', last ? i <= last.i : false);
    });
  }

  function lightTheme() { return document.documentElement.dataset.theme === 'light'; }

  function revealedMarkers(cursor) {
    if (!st.ev) return [];
    /* 只标注当前可见窗口内的事件，避免把整段历史事件都丢给 ECharts */
    return windowEvents(cursor).filter(function (e) { return e.i >= cursor - SPAN + 1; }).map(function (e) {
      var d = String(st.candles[e.i].d || '');
      return {
        name: e.tag,
        coord: [d.slice(4, 6) + '/' + d.slice(6, 8), st.candles[e.i].h],
        value: e.tag,
        symbol: lightTheme() ? 'circle' : 'pin', symbolSize: lightTheme() ? 5 : 30,
        itemStyle: { color: lightTheme() ? '#a4acb7' : e.color, borderColor: lightTheme() ? '#f7f8f8' : 'rgba(5,7,15,.9)', borderWidth: 1 },
        label: { position: lightTheme() ? 'top' : 'inside', color: lightTheme() ? '#65737c' : '#04121a', fontSize: 8, fontWeight: lightTheme() ? 500 : 700, formatter: '{b}' }
      };
    });
  }

  /* 当前这根 K 线的实时价点 + 收盘虚线，让回放像行情在走 */
  function liveMarks(cursor) {
    var c = st.candles[cursor];
    var d = st.dates[cursor];
    if (!c || !d) return [];
    return [{
      name: '现价',
      coord: [d, c.c],
      value: c.c,
      symbol: 'circle', symbolSize: 7,
      itemStyle: { color: '#00e5ff', borderColor: '#04121a', borderWidth: 1, shadowBlur: 10, shadowColor: '#00e5ff' },
      label: {
        show: true, position: 'top', distance: 2, formatter: c.c.toFixed(2),
        color: '#00e5ff', fontSize: 8, fontFamily: 'monospace',
        backgroundColor: 'rgba(4,9,20,.72)', padding: [1, 3], borderRadius: 3
      }
    }];
  }

  function update(cursor) {
    cursor = Math.max(st.start, Math.min(st.end, cursor));
    st.idx = cursor;
    if (!st.chart || !st.ev) return;
    var prog = st.end > st.start ? (cursor - st.start) / (st.end - st.start) * 100 : 100;
    var lo = Math.max(0, cursor - SPAN + 1);
    var cur = st.candles[cursor];
    st.chart.setOption({
      /* 每推进一根：窗口整体左移一格，用线性补间把位移铺满整个间隔，看起来像行情在连续滚动 */
      animation: true,
      animationDuration: 0,
      animationDurationUpdate: Math.max(40, Math.round(tickMs() * 0.85)),
      animationEasingUpdate: 'linear',
      dataZoom: [{ startValue: lo, endValue: cursor }],
      series: [{
        markLine: {
          silent: true, symbol: 'none', animation: false,
          lineStyle: { color: 'rgba(0,229,255,.32)', type: 'dashed', width: 1 },
          label: { show: false },
          data: cur ? [{ yAxis: cur.c }] : []
        },
        markPoint: { animation: false, data: revealedMarkers(cursor).concat(liveMarks(cursor)) }
      }, {}]
    });
    var bar = $('thProgBar'), txt = $('thProg');
    if (bar) bar.style.width = prog.toFixed(1) + '%';
    if (txt) txt.textContent = Math.round(prog) + '%';
    phaseBar(st.ev.stageAt(cursor));
    kpis(cursor);
    narrate(cursor);
    if (TR.scan) {
      var evs = windowEvents(cursor);
      if (evs.length !== st.dmN) {
        st.dmN = evs.length;
        TR.scan.dm(evs.slice(-6).map(function (e) {
          return { tag: e.tag, text: TR.events.shortDate(e.d) + ' ' + e.note, lvl: e.lvl || 1 };
        }));
      }
    }
    if (cursor >= st.end) stop(true);
  }

  function step() {
    if (!st.playing) return;
    if (st.idx >= st.end) { stop(true); return; }
    update(st.idx + 1);
  }

  function tickMs() { return Math.round(170 / (st.speed || 1)); }

  function play() {
    if (!st.ev) return;
    if (st.idx >= st.end) update(st.start);
    st.playing = true;
    var btn = $('thPlay');
    if (btn) btn.textContent = '⏸ 暂停';
    clearInterval(st.timer);
    st.timer = setInterval(step, tickMs());
  }

  function stop(ended) {
    st.playing = false;
    clearInterval(st.timer);
    st.timer = null;
    var btn = $('thPlay');
    if (btn) btn.textContent = ended ? '↻ 重播' : '▶ 播放';
  }

  function buildChart(ev) {
    var host = $('thChart');
    if (!host || !global.echarts) return;
    if (st.chart) { try { st.chart.dispose(); } catch (e) {} st.chart = null; }
    host.innerHTML = '';
    var arr = ev.candles;
    var n = arr.length;
    var dates = arr.map(function (x) { return x.d.slice(4, 6) + '/' + x.d.slice(6, 8); });
    st.dates = dates;
    var ohlc = arr.map(function (x) { return [x.o, x.c, x.l, x.h]; });
    var vols = arr.map(function (x) {
      var up = x.c >= x.o;
      return { value: x.v || 0, itemStyle: { color: lightTheme() ? (up ? '#dfb6bc' : '#accfc2') : (up ? 'rgba(255,59,92,.55)' : 'rgba(31,214,162,.5)') } };
    });
    var chart = echarts.init(host, null, { renderer: 'canvas' });
    if (typeof ResizeObserver !== 'undefined') {
      if (st.ro) { try { st.ro.disconnect(); } catch (e) {} }
      st.ro = new ResizeObserver(function () {
        if (st.chart && host.clientWidth > 40) {
          try { st.chart.resize(); } catch (e) {}
        }
      });
      st.ro.observe(host);
    }
    requestAnimationFrame(function () {
      if (st.chart && host.clientWidth > 40) {
        try { st.chart.resize(); } catch (e) {}
      }
    });
    chart.setOption({
      animation: true,
      animationDuration: 260,
      animationEasing: 'cubicOut',
      backgroundColor: 'transparent',
      axisPointer: { link: [{ xAxisIndex: 'all' }], label: { backgroundColor: 'rgba(10,16,30,.9)', fontSize: 9 } },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'cross' },
        backgroundColor: 'rgba(8,12,24,.94)', borderColor: 'rgba(0,229,255,.25)', borderWidth: 1,
        textStyle: { color: '#dfe9ff', fontSize: 10 },
        formatter: function (ps) {
          var list = ps.filter(function (p) { return p.seriesType === 'candlestick'; });
          if (!list.length) return '';
          var p = list[0], v = p.value;
          var prev = p.dataIndex > 0 ? arr[p.dataIndex - 1].c : v[1];
          var chg = (v[1] - prev) / prev * 100;
          return '<b>' + arr[p.dataIndex].d + '</b><br/>开 ' + v[0] + ' 高 ' + v[3] + '<br/>低 ' + v[2] + ' 收 ' + v[1] +
            '<br/>涨跌 <span style="color:' + (chg >= 0 ? '#ff3b5c' : '#1fd6a2') + '">' + fmtPct(chg) + '</span>' +
            (arr[p.dataIndex].a ? '<br/>成交额 ' + TR.data.fmt.money(arr[p.dataIndex].a) : '');
        }
      },
      grid: [
        { left: 40, right: 10, top: 12, height: '56%' },
        { left: 40, right: 10, top: '76%', height: '13%' }
      ],
      xAxis: [
        { type: 'category', data: dates, gridIndex: 0, axisLine: { lineStyle: { color: 'rgba(120,180,255,.18)' } }, axisLabel: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
        { type: 'category', data: dates, gridIndex: 1, axisLine: { lineStyle: { color: 'rgba(120,180,255,.18)' } }, axisLabel: { color: '#5a6b8c', fontSize: 8, interval: 14 }, axisTick: { show: false } }
      ],
      yAxis: [
        { scale: true, gridIndex: 0, axisLabel: { color: '#5a6b8c', fontSize: 8 }, splitLine: { lineStyle: { color: 'rgba(120,180,255,.07)' } } },
        { scale: true, gridIndex: 1, axisLabel: { show: false }, splitLine: { show: false } }
      ],
      dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], startValue: Math.max(0, st.start - SPAN + 1), endValue: st.start, minValueSpan: 15 }],
      series: [
        {
          name: 'K线', type: 'candlestick', data: ohlc, xAxisIndex: 0, yAxisIndex: 0,
          itemStyle: { color: lightTheme() ? '#c47783' : '#ff3b5c', color0: lightTheme() ? '#6eaa94' : '#1fd6a2', borderColor: lightTheme() ? '#b66975' : '#ff3b5c', borderColor0: lightTheme() ? '#57967f' : '#1fd6a2' },
          markPoint: { data: [], symbolOffset: [0, -4], animation: false },
          markLine: { data: [], animation: false }
        },
        { name: '成交量', type: 'bar', data: vols, xAxisIndex: 1, yAxisIndex: 1, barWidth: '58%' }
      ]
    });
    st.chart = chart;
  }

  function renderEvents(ev) {
    var host = $('thEvents');
    if (!host) return;
    host.innerHTML = ev.events.map(function (e) {
      return '<button class="ev-item" data-i="' + e.i + '" style="--c:' + e.color + '">' +
        '<i></i><b>' + e.tag + '</b><span>' + TR.events.shortDate(e.d) + '</span>' +
        '<em>' + e.note + '</em></button>';
    }).join('') || '<div class="note">窗口内暂无显著量价事件</div>';
  }

  function load(board) {
    if (!board) return;
    st.board = board;
    stop();
    st.ai = null; st.aiLines = null; st.dmN = 0;
    if (TR.scan) {
      TR.scan.dm([]);
      TR.scan.log('载入「' + board.name + '」板块日线 · 准备推演', 'ai');
    }
    var host = $('thChart');
    if (host) host.innerHTML = '<div class="k-load">K线载入中…</div>';
    var evHost = $('thEvents');
    if (evHost) evHost.innerHTML = '';
    var sub = $('thSub');
    if (sub) sub.textContent = board.name + ' · 近 500 个交易日逐根回放，观察资金与情绪的发酵过程';
    Array.prototype.forEach.call(document.querySelectorAll('.th-chip'), function (el) {
      el.classList.toggle('on', el.dataset.code === board.code);
    });

    TR.data.fetchCandles(board, '01').then(function (cs) {
      if (!st.board || st.board.code !== board.code) return;
      if (cs.length < 40) throw new Error('too-short');
      var ev = TR.events.detect(cs);
      st.candles = ev.candles;
      st.ev = ev;
      st.loadedCode = board.code;
      st.from = Math.max(0, st.candles.length - 500);
      /* 首帧就给满一个视口，之后窗口宽度不变，K 线像实时行情一样向左滚动 */
      st.start = Math.min(st.candles.length - 1, st.from + SPAN - 1);
      st.end = st.candles.length - 1;
      st.idx = st.start;
      var aiTag = $('thAiTag');
      if (aiTag) { aiTag.textContent = '本地旁白'; aiTag.className = 'th-ai-tag'; }
      renderEvents(ev);
      if (TR.scan) TR.scan.log(board.name + ' · 识别 ' + ev.allEvents.length + ' 个量价事件 · 当前阶段 ' + ev.stats.stage, 'ok');
      buildChart(ev);
      update(st.idx);
      play();
    }).catch(function (err) {
      if (!st.board || st.board.code !== board.code) return;
      var h = $('thChart');
      if (h) h.innerHTML = '<div class="k-load">' + (err && err.nomap ? '该题材暂无匹配的板块 K 线' : 'K线数据暂不可用，稍后再试') + '</div>';
      var e2 = $('thEvents'); if (e2) e2.innerHTML = '';
    });
  }

  function aiRun() {
    if (!st.ev || !st.board) return;
    if (!TR.ai.hasKey()) {
      TR.render.toast('请先在设置中填写 DeepSeek API Key');
      TR.setup.openSettings();
      return;
    }
    var btn = $('thAi');
    if (btn) { btn.disabled = true; btn.textContent = 'AI 解读中…'; }
    TR.ai.narrate({
      name: st.board.name, stage: st.ev.stats.stage, stats: st.ev.stats,
      events: st.ev.events, lines: st.ev.lines
    }).then(function (r) {
      st.aiLines = {};
      r.lines.forEach(function (l) { if (l.d) st.aiLines[String(l.d).replace(/-/g, '')] = l.text; });
      st.ai = r;
      var tag = $('thAiTag');
      if (tag) { tag.textContent = 'AI 旁白'; tag.className = 'th-ai-tag on'; }
      narrate(st.idx);
      TR.render.toast('AI 解读完成');
    }).catch(function (e) {
      TR.render.toast(e.message || 'AI 解读失败');
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = 'AI 解读'; }
    });
  }

  function bind() {
    var chips = $('thChips');
    if (chips) chips.addEventListener('click', function (e) {
      var c = e.target.closest('.th-chip');
      if (!c) return;
      var b = st.boards.filter(function (x) { return x.code === c.dataset.code; })[0];
      if (b) load(b);
    });
    var evs = $('thEvents');
    if (evs) evs.addEventListener('click', function (e) {
      var it = e.target.closest('.ev-item');
      if (!it) return;
      stop();
      update(+it.dataset.i);
    });
    var playBtn = $('thPlay');
    if (playBtn) playBtn.addEventListener('click', function () {
      if (st.playing) stop(false); else play();
    });
    var replay = $('thReplay');
    if (replay) replay.addEventListener('click', function () {
      if (!st.ev) return;
      update(st.start);
      play();
    });
    var speed = $('thSpeed');
    if (speed) speed.addEventListener('click', function (e) {
      var b = e.target.closest('.seg');
      if (!b) return;
      st.speed = +b.dataset.sp || 1;
      Array.prototype.forEach.call(speed.querySelectorAll('.seg'), function (x) { x.classList.toggle('on', x === b); });
      if (st.playing) { clearInterval(st.timer); st.timer = setInterval(step, tickMs()); }
    });
    var aiBtn = $('thAi');
    if (aiBtn) aiBtn.addEventListener('click', aiRun);
  }

  function boot(state) {
    if (!st.booted) { bind(); st.booted = true; }
    if (state && state.boards && state.boards.length) fillChips(state.boards);
    if (st.board) load(st.board);
  }

  /* 切回剧场：容器尺寸可能变化，重新计算并续播 */
  function show(state) {
    if (!st.booted) { boot(state); return; }
    if (state && state.boards && state.boards.length) fillChips(state.boards);
    if (!st.board) { if (state && state.boards.length) load(state.boards[0]); return; }
    if (st.loadedCode !== st.board.code) return; /* 正在载入新题材，等 load 完成后自行播放 */
    requestAnimationFrame(function () {
      if (st.chart) { try { st.chart.resize(); } catch (e) {} }
    });
    if (!st.playing && st.idx < st.end) play();
  }

  function destroy() {
    stop();
    if (st.chart) { try { st.chart.dispose(); } catch (e) {} st.chart = null; }
    st.booted = false;
  }

  document.addEventListener('radar-theme-change', function () {
    if (st.chart && st.ev) { buildChart(st.ev); update(st.idx); }
  });

  TR.theater = { boot: boot, show: show, open: load, destroy: destroy, state: st };
})(window);
