/* 图表层：四象限散点 / 迷你走势 / 验证柱状图 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};
  var instances = [];

  var PHASE_COLOR = { seed: '#00e5ff', res: '#ffd76a', risk: '#ff3b5c', watch: '#42506e' };

  function track(chart) {
    if (chart) instances.push(chart);
    return chart;
  }

  /* 纯 SVG 迷你走势，不依赖 echarts */
  function spark(values, color) {
    if (!values || values.length < 2) return '';
    var w = 300, h = 34;
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    var span = (max - min) || 1;
    var pts = values.map(function (v, i) {
      var x = i / (values.length - 1) * w;
      var y = h - 3 - (v - min) / span * (h - 8);
      return x.toFixed(1) + ',' + y.toFixed(1);
    });
    var gid = 'sg' + Math.random().toString(36).slice(2, 8);
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + color + '" stop-opacity=".32"/>' +
      '<stop offset="1" stop-color="' + color + '" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      '<polygon points="0,' + h + ' ' + pts.join(' ') + ' ' + w + ',' + h + '" fill="url(#' + gid + ')"/>' +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="1.6" ' +
      'stroke-linejoin="round" stroke-linecap="round"/>' +
      '</svg>';
  }

  function scatter(el, boards, onPick) {
    if (!el || !global.echarts) return null;
    var chart = echarts.init(el, null, { renderer: 'canvas' });
    var maxAbs = 20;
    boards.forEach(function (b) { maxAbs = Math.max(maxAbs, Math.abs(b.gap)); });
    var lim = Math.ceil((maxAbs + 6) / 10) * 10;
    var data = boards.map(function (b) {
      return {
        name: b.name,
        value: [ +b.heat.toFixed(1), +b.gap.toFixed(1), b.amount ],
        symbolSize: Math.min(18, 6 + Math.sqrt(Math.max(1, b.amount / 1e8)) * 0.55),
        itemStyle: { color: PHASE_COLOR[b.phase], opacity: 0.88, borderColor: 'rgba(255,255,255,.18)' },
        board: b
      };
    });
    chart.setOption({
      animationDuration: 800,
      grid: { left: 34, right: 12, top: 14, bottom: 30 },
      xAxis: {
        min: 0, max: 100, splitNumber: 4,
        axisLine: { lineStyle: { color: 'rgba(120,180,255,.18)' } },
        axisTick: { show: false },
        axisLabel: { color: '#5a6b8c', fontSize: 9 },
        splitLine: { lineStyle: { color: 'rgba(120,180,255,.07)' } }
      },
      yAxis: {
        min: -lim, max: lim, splitNumber: 4,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: '#5a6b8c', fontSize: 9 },
        splitLine: { lineStyle: { color: 'rgba(120,180,255,.07)' } }
      },
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(8,13,26,.95)',
        borderColor: 'rgba(0,229,255,.3)',
        textStyle: { color: '#e9f1ff', fontSize: 11 },
        formatter: function (p) {
          var b = (p.data && p.data.board) || {};
          var f = global.TR.data.fmt;
          return '<b>' + b.name + '</b> ' + b.code + '<br/>' +
            '热度 ' + Math.round(b.heat) + ' · 差额 ' + (b.gap > 0 ? '+' : '') + Math.round(b.gap) + '<br/>' +
            '涨跌 ' + f.pct(b.chg) + ' · 成交额 ' + f.money(b.amount);
        }
      },
      series: [{
        type: 'scatter',
        data: data,
        emphasis: { scale: 1.5 },
        markLine: {
          silent: true, symbol: 'none',
          lineStyle: { color: 'rgba(120,180,255,.22)', type: 'dashed', width: 1 },
          label: { show: false },
          data: [{ xAxis: 56 }, { yAxis: 0 }]
        }
      }]
    });
    chart.on('click', function (p) {
      if (p.data && p.data.board && onPick) onPick(p.data.board);
    });
    return track(chart);
  }

  /* 蜡烛图：K线 + 均线 + 成交量副图 */
  function candlestick(el, candles, opts) {
    if (!el || !global.echarts || !candles || candles.length < 3) return null;
    opts = opts || {};
    var UP = '#ff3b5c', DOWN = '#1fd6a2';
    var list = candles.slice(-200);
    var dates = list.map(function (c) {
      return String(c.d).length >= 8 ? c.d.slice(4, 6) + '/' + c.d.slice(6, 8) : c.d;
    });
    var ohlc = list.map(function (c) { return [c.o, c.c, c.l, c.h]; });
    var vols = list.map(function (c) { return c.v; });
    var upFlags = list.map(function (c) { return c.c >= c.o; });
    var motion = !(global.TR.data && global.TR.data.CFG && global.TR.data.CFG.motion === 0);
    var dur = motion ? 760 : 0;
    var zoomStart = list.length > 64 ? Math.round((1 - 64 / list.length) * 100) : 0;
    var chart = echarts.init(el, null, { renderer: 'canvas' });
    chart.setOption({
      animation: motion,
      animationDuration: dur,
      animationEasing: 'cubicOut',
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(8,13,26,.95)',
        borderColor: 'rgba(0,229,255,.3)',
        textStyle: { color: '#e9f1ff', fontSize: 11 },
        axisPointer: { type: 'cross', crossStyle: { color: 'rgba(120,180,255,.35)' }, lineStyle: { color: 'rgba(120,180,255,.35)', type: 'dashed' } },
        formatter: function (ps) {
          var p = (ps || []).filter(function (x) { return x.seriesType === 'candlestick'; })[0];
          if (!p) return '';
          var c = list[p.dataIndex];
          if (!c) return '';
          var chg = c.o ? (c.c - c.o) / c.o * 100 : 0;
          var f = global.TR.data.fmt;
          return '<b>' + c.d + '</b><br/>开 ' + c.o.toFixed(2) + ' · 高 ' + c.h.toFixed(2) +
            '<br/>低 ' + c.l.toFixed(2) + ' · 收 ' + c.c.toFixed(2) +
            '<br/>涨跌 <b style="color:' + (chg >= 0 ? UP : DOWN) + '">' + (chg > 0 ? '+' : '') + chg.toFixed(2) + '%</b>' +
            (c.a ? '<br/>成交 ' + f.money(c.a) : '');
        }
      },
      grid: [
        { left: 40, right: 8, top: 8, height: '52%' },
        { left: 40, right: 8, top: '68%', height: '18%' }
      ],
      xAxis: [
        {
          type: 'category', data: dates, gridIndex: 0, boundaryGap: true,
          axisLine: { lineStyle: { color: 'rgba(120,180,255,.18)' } },
          axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: false }
        },
        {
          type: 'category', data: dates, gridIndex: 1, boundaryGap: true,
          axisLine: { lineStyle: { color: 'rgba(120,180,255,.18)' } },
          axisTick: { show: false },
          axisLabel: { color: '#5a6b8c', fontSize: 8, interval: Math.max(0, Math.floor(dates.length / 4) - 1) },
          splitLine: { show: false }
        }
      ],
      yAxis: [
        {
          scale: true, gridIndex: 0, splitNumber: 3,
          axisLine: { show: false }, axisTick: { show: false },
          axisLabel: {
            color: '#5a6b8c', fontSize: 8,
            formatter: function (v) { return v >= 10000 ? (v / 1000).toFixed(0) + 'k' : v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(0); }
          },
          splitLine: { lineStyle: { color: 'rgba(120,180,255,.06)' } }
        },
        {
          scale: true, gridIndex: 1, splitNumber: 1,
          axisLine: { show: false }, axisTick: { show: false },
          axisLabel: { show: false }, splitLine: { show: false }
        }
      ],
      dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], start: zoomStart, end: 100, minValueSpan: 12, zoomLock: false }],
      series: [
        {
          name: 'K线', type: 'candlestick', data: ohlc,
          itemStyle: { color: UP, color0: DOWN, borderColor: UP, borderColor0: DOWN, borderWidth: 1 }
        },
        {
          name: '成交量', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: vols, barMaxWidth: 6,
          itemStyle: {
            color: function (p) { return upFlags[p.dataIndex] ? 'rgba(255,59,92,.55)' : 'rgba(31,214,162,.5)'; }
          }
        }
      ]
    });
    return track(chart);
  }

  function groupBar(el, categories, series) {
    if (!el || !global.echarts) return null;
    var chart = echarts.init(el, null, { renderer: 'canvas' });
    chart.setOption({
      animationDuration: 700,
      grid: { left: 38, right: 10, top: 22, bottom: 24 },
      legend: { top: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: '#93a8c9', fontSize: 9 } },
      xAxis: {
        type: 'category', data: categories,
        axisLine: { lineStyle: { color: 'rgba(120,180,255,.18)' } },
        axisTick: { show: false },
        axisLabel: { color: '#93a8c9', fontSize: 9 }
      },
      yAxis: {
        type: 'value', splitNumber: 3,
        axisLabel: { color: '#5a6b8c', fontSize: 9, formatter: '{value}%' },
        splitLine: { lineStyle: { color: 'rgba(120,180,255,.07)' } }
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(8,13,26,.95)',
        borderColor: 'rgba(0,229,255,.3)',
        textStyle: { color: '#e9f1ff', fontSize: 11 },
        valueFormatter: function (v) { return Number(v).toFixed(2) + '%'; }
      },
      series: series.map(function (s) {
        return {
          name: s.name, type: 'bar', data: s.values,
          barMaxWidth: 18, itemStyle: { color: s.color, borderRadius: [4, 4, 0, 0] }
        };
      })
    });
    return track(chart);
  }

  window.addEventListener('resize', function () {
    instances.forEach(function (c) { try { c.resize(); } catch (e) {} });
  });

  global.TR.charts = { scatter: scatter, spark: spark, groupBar: groupBar, candlestick: candlestick, colors: PHASE_COLOR };
})(window);
