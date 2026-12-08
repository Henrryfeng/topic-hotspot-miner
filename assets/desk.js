(() => {
  "use strict";
  const T = window.TR,
    $ = (id) => document.getElementById(id),
    view = $("workspaceView"),
    dlg = $("deskDialog");
  let grade = "全部",
    tab = "radar",
    kind = "concept",
    cycle = "f62",
    filter = true,
    dir = "in",
    day = "",
    speed = 1,
    nTop = 5,
    frame = 0,
    play = null,
    dates = [],
    frames = [],
    labels = {},
    tradeDate = "",
    marketDays = [],
    news = [],
    health = {},
    newsMeta = {},
    book = [],
    seed = {},
    seq = 0;
  const ignored =
    /融资融券|沪股通|深股通|MSCI|富时|标普|HS300|中证\d+|上证\d+|深证\d+|深成\d*|创业板综|创业成份|创业\d+|科创\d+|大盘[股成长价值]|中盘[股成长价值]|小盘[股成长价值]|微盘股|风格|机构重仓|基金|养老金|标准普尔|百元股|低价股|高价股|股价|昨日|高振幅|破净|破发|ST股|B股|AB股|AH股|回购|中报|季报|年报|预盈|预增|预亏|预减|可转债/i;
  const esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (a) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[a],
    );
  const pct = (x) => (Number.isFinite(x) ? x.toFixed(2) + "%" : "—"),
    cash = (x) => (Number.isFinite(x) ? (x / 1e8).toFixed(2) + " 亿" : "—"),
    num = (x) => {
      if (!Number.isFinite(x)) return "—";
      const s = (Math.abs(x) < 1e-9 ? 0 : x).toLocaleString("zh-CN", {
        maximumFractionDigits: 2,
      });
      return s === "-0" ? "0" : s;
    },
    fmtTime = (s) => {
      const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
      return m ? m[2] + "-" + m[3] + " " + m[4] : String(s || "");
    };
  const meta = (r) =>
    [
      r?.source,
      r?.time
        ? (r.timeKind ||
            (Math.abs(Date.parse(r.time) / 1000 - r.at) < 1
              ? "采集"
              : "数据")) +
          " " +
          fmtTime(r.time)
        : "",
      r?.status,
    ]
      .filter(Boolean)
      .map(esc)
      .join(" · ");
  const btn = (action, label, v = "", more = "") =>
    '<button type="button" data-action="' +
    action +
    '" data-v="' +
    esc(v) +
    '" ' +
    more +
    ">" +
    esc(label) +
    "</button>";
  const opt = (v, text, selected) =>
    '<option value="' +
    esc(v) +
    '" ' +
    (selected ? "selected" : "") +
    ">" +
    esc(text) +
    "</option>";
  const sel = (id, items, v) =>
    '<select aria-label="' +
    esc(id) +
    '" data-select="' +
    id +
    '">' +
    items.map(([key, label]) => opt(key, label, v == key)).join("") +
    "</select>";
  const table = (head, rows) =>
    '<div class="scroll"><table><thead><tr>' +
    head.map((s) => "<th>" + esc(s) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r) => "<tr>" + r.map((v) => "<td>" + v + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>";
  async function api(path, params = {}, body) {
    const r = await fetch(
      "/api/" + path + "?" + new URLSearchParams(params),
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(path.startsWith("ai/") && T.ai.cfg.key
                ? { Authorization: "Bearer " + T.ai.cfg.key }
                : {}),
            },
            body: JSON.stringify(body),
          },
    );
    const j = await r.json();
    if (!r.ok) throw Error(j.error || "服务暂不可用");
    return j;
  }
  T.context = (target) => api("ai/context", {}, { target });
  const notice = (s) => T.render.toast(String(s));
  function modal(title, html) {
    disposePlots(dlg);
    dlg.innerHTML =
      '<div class="tools"><h2>' +
      esc(title) +
      "</h2>" +
      btn("close", "关闭") +
      '</div><div id="dialogBody">' +
      html +
      "</div>";
    if (!dlg.open) dlg.showModal();
    return $("dialogBody");
  }
  function status() {
    return api("health").then((h) => {
      health = h;
      tradeDate = h.time.slice(0, 10);
      marketDays = h.openDates || [tradeDate];
      T.serverAI = h.deepseek;
      if ($("scanMarketState")) $("scanMarketState").textContent = h.session;
      localStorage.newsAuto = h.newsAuto ? "on" : "off";
      $("quotaBadge").textContent =
        "妙想 " +
        h.quota.remaining +
        "/300 · 巡航" +
        (h.quota.cruise ? "开" : "关");
    });
  }
  function marketSession() {
    const parts = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
    const hm = parts.slice(-5);
    if (!marketDays.includes(parts.slice(0, 10))) return "非交易日";
    if (hm < "09:30") return "盘前";
    if (hm < "11:30") return "上午盘中";
    if (hm < "13:00") return "午休";
    if (hm < "15:00") return "下午盘中";
    return "收盘";
  }
  T.marketOpen = () => ["上午盘中", "下午盘中"].includes(marketSession());
  T.includeBoard = (name) => !filter || !ignored.test(name);
  function disposePlots(host) {
    host
      .querySelectorAll("[_echarts_instance_]")
      .forEach((el) => echarts.getInstanceByDom(el)?.dispose());
  }
  function plot(el, x, series, other = {}) {
    if (!el) return;
    let c = echarts.getInstanceByDom(el) || echarts.init(el);
    c.setOption(
      {
        animation: false,
        color: [
          "#6c94ef",
          "#df955f",
          "#66bba7",
          "#ad85d5",
          "#d4b958",
          "#6daab5",
        ],
        tooltip: { trigger: "axis", renderMode: "richText" },
        legend: { type: "scroll", textStyle: { color: "#8895ac" } },
        grid: { left: 62, right: 24, bottom: 38 },
        xAxis: { type: "category", data: x },
        yAxis: {
          type: "value",
          scale: true,
          splitLine: { lineStyle: { color: "#8996a52a" } },
        },
        series,
        ...other,
      },
      true,
    );
  }
  function stockButtons(code, name, theme = "") {
    const x = [code, name, theme].join("|");
    return (
      btn("stock", name, code) +
      " " +
      btn("watch", "+自选", x) +
      " " +
      btn("holding", "记持仓", x)
    );
  }
  const researchButtons = (n) =>
    btn("research", "妙想深度研判", n) + " " + btn("risk", "核心龙头排雷", n);
  function minutes() {
    const a = [];
    for (let i = 570; i <= 900; i++) {
      if (i > 690 && i < 780) continue;
      a.push(
        String(Math.floor(i / 60)).padStart(2, "0") +
          ":" +
          String(i % 60).padStart(2, "0"),
      );
    }
    return a;
  }
  async function trends(el, code, stock) {
    const [r, f, depth] = await Promise.all([
      api("trend", { code }),
      stock ? api("flow", { code }) : {},
      stock ? api("depth", { code }) : {},
    ]);
    if (!el.isConnected) return;
    el.innerHTML = "<small>" + meta(r) + "</small>";
    const times = minutes();
    function make(data, items) {
      if (!data?.length) return;
      const vals = new Map(
        data.map((s) => {
          const v = s.split(",");
          return [v[0].slice(-5), v];
        }),
      );
      const graph = document.createElement("div");
      graph.className = "plot";
      el.append(graph);
      plot(
        graph,
        times,
        items.map(([name, i, type]) => ({
          name,
          type: type || "line",
          showSymbol: false,
          data: times.map((t) => {
            const n = vals.get(t)?.[i];
            return n != null && Number.isFinite(+n) ? +n : null;
          }),
        })),
      );
    }
    make(
      r.data,
      stock
        ? [
            ["价格", 2],
            ["均价", 7],
          ]
        : [["板块点位", 2]],
    );
    if (stock) {
      make(r.data, [["成交量（手）", 5, "bar"]]);
      make(f.data, [["主力净流入（元）", 1]]);
      el.insertAdjacentHTML(
        "beforeend",
        "<small>主力资金 · " + meta(f) + "</small>",
      );
      if (depth.data?.bid?.some((v) => Number(v[0]) > 0)) {
        el.insertAdjacentHTML(
          "beforeend",
          "<h3>五档盘口</h3><small>" +
            meta(depth) +
            "</small>" +
            table(
              ["档位", "买价 / 手", "卖价 / 手"],
              depth.data.bid.map((r, i) => [
                i + 1,
                esc(r.join(" / ")),
                esc(depth.data.ask[i].join(" / ")),
              ]),
            ),
        );
      }
    }
  }
  T.attachBoard = (sheet, b) => {
    const el = sheet.querySelector("#dTrend");
    el.style.height = "auto";
    trends(el, b.code, false).catch(() => {});
    const box = sheet.querySelector(".d-head");
    box.insertAdjacentHTML(
      "afterend",
      '<div class="desk-tools">' +
        researchButtons(b.name) +
        "<small>强弱 Z " +
        num(b.strength) +
        " · 上涨 " +
        num(b.up) +
        " / 下跌 " +
        num(b.down) +
        " · 毛流入/流出未披露</small></div>",
    );
  };
  T.stockButtons = stockButtons;
  async function diag() {
    const [ind, up, down] = await Promise.all([
      api("indices"),
      api("pool", { side: "up" }),
      api("pool", { side: "down" }),
    ]);
    const b = (ind.data || []).filter((x) =>
      ["000300", "000905", "399006"].includes(x.f12),
    );
    let risk = "待更新";
    if (b.length === 3)
      risk = b.every((x) => Math.abs(x.f3) < 0.3)
        ? "QUIET"
        : b.every((x) => x.f3 > 0)
          ? "RISK ON"
          : b.every((x) => x.f3 < 0)
            ? "RISK OFF"
            : "MIXED";
    const ladder = {};
    for (const r of up.data || []) ladder[r.lbc] = (ladder[r.lbc] || 0) + 1;
    const tiers = Object.entries(ladder)
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(
        ([n, count]) => (n === "1" ? "首板" : n + "连板") + " " + count + " 家",
      )
      .join(" / ");
    if ($("marketBreadth"))
      $("marketBreadth").innerHTML =
        btn(
          "pool",
          "涨停 " +
            (up.data?.length ?? "—") +
            " · 跌停 " +
            (down.data?.length ?? "—"),
        ) +
        "<small>" +
        esc(tiers) +
        " · " +
        meta(up) +
        "</small>";
    $("diagnostics").innerHTML =
      sel(
        "板块口径",
        [
          ["concept", "概念板块"],
          ["industry", "行业板块"],
        ],
        kind,
      ) +
      "<b>" +
      risk +
      '</b><small id="marketSession">' +
      esc(marketSession()) +
      "</small>" +
      btn("filter", filter ? "已过滤聚合桶" : "显示聚合桶") +
      "<small>" +
      b.map((r) => esc(r.f14) + " " + pct(r.f3)).join(" / ") +
      "</small>" +
      btn(
        "pool",
        "涨停 " +
          (up.data?.length ?? "—") +
          " · 跌停 " +
          (down.data?.length ?? "—") +
          " · 最高 " +
          (up.data?.length ? Math.max(...Object.keys(ladder)) : "—") +
          " 板",
      ) +
      btn("dragon", "近五日龙虎榜") +
      btn("report", "盘前 / 盘后复盘") +
      "<small>" +
      meta(up) +
      "</small>";
  }
  function ruleGrade(n) {
    if (n.grade) return { g: n.grade, label: n.grade + "级", ai: true };
    const t = (n.title || "") + " " + (n.text || "");
    if (n.related?.length || /政治局|央行|国务院|证监会|重磅|涨停|爆发|突破|大涨|开源|订单|中标/.test(t))
      return { g: "A", label: "A · 规则预评", ai: false };
    if (/板块|概念|芯片|半导体|机器人|黄金|新能源|算力|AI|业绩|增持|政策/.test(t))
      return { g: "B", label: "B · 规则预评", ai: false };
    return { g: "C", label: "C · 待分析", ai: false };
  }
  function cleanBody(n) {
    let body = String(n.text || "").trim();
    if (n.title) {
      const prefix = "【" + n.title + "】";
      if (body.startsWith(prefix)) body = body.slice(prefix.length).trim();
      else if (body.startsWith(n.title)) body = body.slice(n.title.length).trim();
    }
    return body;
  }
  function newsList(all) {
    return (
      news
        .filter((n) => {
          if (!all || grade === "全部") return true;
          if (grade === "待分析") return !n.grade;
          return (n.grade || ruleGrade(n).g) === grade;
        })
        .slice(0, all ? 40 : 6)
        .map((n) => {
          const rg = ruleGrade(n);
          const body = cleanBody(n);
          const preview = body.length > 96 ? body.slice(0, 96) + "…" : body;
          const rel = n.related?.length
            ? '<span class="news-badge g-A">关联 · ' + esc(n.related.join("、")) + "</span>"
            : "";
          const dirBadge = n.direction
            ? '<span class="news-badge">' + esc(n.direction) + "</span>"
            : "";
          const tags = (n.themes || []).slice(0, 5);
          return (
            '<div class="news-card' +
            (n.related?.length ? " related" : "") +
            '"><div class="news-meta">' +
            '<span class="news-badge g-' + esc(rg.g) + '">' + esc(rg.label) + "</span>" +
            dirBadge +
            rel +
            "<span>" + esc(n.source || "财联社") + "</span>" +
            "<span>" + esc(fmtTime(n.time)) + "</span>" +
            '</div><p class="news-title">' +
            esc(n.title || preview) +
            "</p>" +
            (n.title && body
              ? body.length > 96
                ? '<p class="news-body">' + esc(preview) + '</p><details class="news-more"><summary>展开全文</summary><p>' + esc(body) + "</p></details>"
                : '<p class="news-body">' + esc(body) + "</p>"
              : "") +
            (n.summary
              ? '<div class="news-meta" style="margin-top:6px"><span>DeepSeek：' +
                esc(n.summary) +
                (n.resonance ? " · " + esc(n.resonance) : "") +
                "</span></div>"
              : "") +
            (tags.length
              ? '<div class="news-tags">' + tags.map((s) => btn("theme", s, s)).join("") + "</div>"
              : "") +
            "</div>"
          );
        })
        .join("") || "<p>尚无可用快讯</p>"
    );
  }
  function wire() {
    const txt =
      "<small>" + meta(newsMeta) + "</small>" + newsList(tab === "news");
    $("feedZone").innerHTML = "<h3>财联社快讯</h3>" + txt;
    if (tab === "news")
      view.innerHTML =
        '<h2>实时快讯与消息矩阵</h2><div class="tools">' +
        sel(
          "消息等级",
          ["全部", "A", "B", "C", "待分析"].map((v) => [v, v]),
          grade,
        ) +
        btn("analyze", "分析新增快讯") +
        btn(
          "auto",
          "自动分析 · " + (localStorage.newsAuto === "on" ? "开" : "关"),
        ) +
        "</div>" +
        txt;
  }
  let newsBusy = false;
  T.newsUpdate = async () => {
    if (newsBusy) return;
    newsBusy = true;
    try {
      newsMeta = await api("news");
      news = newsMeta.data || news;
      const boards = T.state?.boards || [];
      for (const n of news)
        if (!n.themes)
          n.themes = boards
            .filter((b) => n.text.includes(b.name))
            .map((b) => b.name);
      T.feed.state.corpus = news.map((n) => ({
        level: n.grade || "待分析",
        theme: n.themes[0] || "",
        id: n.id,
      }));
      T.feed.state.cursor = news.length;
      wire();
      const hit = news.find((n) => n.related?.length);
      const alert = $("relatedAlert");
      alert.hidden = !hit;
      if (hit) {
        alert.textContent = "关联快讯 · " + hit.related[0];
        alert.title = hit.title || hit.text;
      }
      if (hit && sessionStorage.radarHit !== hit.id) {
        notice("持仓/自选相关 · " + (hit.title || hit.text).slice(0, 50));
        sessionStorage.radarHit = hit.id;
      }
      if (
        T.marketOpen() &&
        !T.serverAI &&
        T.ai.hasKey() &&
        localStorage.newsAuto === "on" &&
        news.filter((n) => !n.grade).length >= 5
      ) {
        await api("ai/news", {}, {});
      }
    } catch (e) {
      notice(e.message);
    } finally {
      newsBusy = false;
    }
  };
  function controls() {
    return (
      sel(
        "板块口径",
        [
          ["concept", "概念"],
          ["industry", "行业"],
        ],
        kind,
      ) + btn("filter", filter ? "已过滤聚合桶" : "显示聚合桶")
    );
  }
  async function rotation(id) {
    const [r, slow, s] = await Promise.all([
      api("boards", { kind }),
      api("rotation", { kind }),
      api("top", { direction: dir }),
    ]);
    if (id !== seq) return;
    const rows = (r.data || [])
      .filter((d) => !filter || !ignored.test(d.f14))
      .map((d) => ({
        ...d,
        f164: slow.data?.[d.f12]?.[0] ?? d.f164,
        f174: slow.data?.[d.f12]?.[1] ?? d.f174,
      }));
    const ranked = (f) =>
      rows.filter((d) => Number.isFinite(d[f])).sort((a, b) => b[f] - a[f]);
    const rank5 = new Map(ranked("f164").map((d, i) => [d.f12, i + 1]));
    view.innerHTML =
      '<h2>多周期轮动</h2><div class="tools">' +
      controls() +
      sel(
        "周期",
        [
          ["f62", "今日"],
          ["f164", "5日"],
          ["f174", "10日"],
        ],
        cycle,
      ) +
      "</div><small>" +
      meta(cycle === "f62" ? r : slow) +
      '</small><div id="scatterDesk" class="plot"></div><p>两期排名均靠前代表持续主线。今日排名上升提示低位启动，下降提示走弱。</p>' +
      table(
        ["板块", "净流入", "涨跌幅", "上涨 / 下跌", "强弱 Z"],
        ranked(cycle).map((d) => [
          btn("board", d.f14, d.f12),
          cash(d[cycle]),
          pct(d.f3),
          num(d.f104) + " / " + num(d.f105),
          num(d.strength),
        ]),
      ) +
      '<h3>个股资金 Top50</h3><div class="tools">' +
      sel(
        "流向",
        [
          ["in", "净流入"],
          ["out", "净流出"],
        ],
        dir,
      ) +
      "<small>" +
      meta(s) +
      "</small></div>" +
      table(
        ["个股", "净流入", "涨跌幅"],
        (s.data || []).map((d) => [
          stockButtons(d.f12, d.f14),
          cash(d.f62),
          pct(d.f3),
        ]),
      );
    const limit = Math.max(1, Math.ceil(rows.length / 4));
    const groups = { 持续主线: [], 今日低位启动: [], 高位衰减: [], 其他: [] };
    ranked("f62").forEach((d, i) => {
      const five = rank5.get(d.f12),
        today = i + 1;
      if (!five) return;
      const label =
        today <= limit
          ? five <= limit
            ? "持续主线"
            : "今日低位启动"
          : five <= limit
            ? "高位衰减"
            : "其他";
      groups[label].push({ name: d.f14, value: [five, today] });
    });
    plot(
      $("scatterDesk"),
      [],
      Object.entries(groups).map(([name, data]) => ({
        name,
        data,
        type: "scatter",
        symbolSize: 6,
      })),
      {
        grid: { left: 58, right: 28, top: 44, bottom: 48 },
        tooltip: { trigger: "item", renderMode: "richText" },
        xAxis: { type: "value", name: "5日排名", nameLocation: "middle", nameGap: 26 },
        yAxis: { type: "value", name: "今日排名", inverse: true, nameGap: 14 },
      },
    );
  }
  function drawFrame() {
    const f = frames[frame];
    $("frameLabel").textContent = f?.time || "当前日期尚无实录分钟帧";
    if (!f) return;
    const top = f.rows
      .filter((r) => !filter || !ignored.test(r[1]))
      .sort((a, b) => b[2] - a[2])
      .slice(0, nTop);
    const ts = minutes();
    const selected = new Map(
      frames
        .slice(0, frame + 1)
        .map((f) => [
          f.time.slice(-5),
          new Map(f.rows.map((x) => [x[0], x[2]])),
        ]),
    );
    plot(
      $("raceChart"),
      ts,
      top.map((r) => ({
        name: r[1],
        type: "line",
        showSymbol: true,
        symbolSize: 3,
        connectNulls: false,
        data: ts.map((t) =>
          selected.get(t)?.has(r[0]) ? selected.get(t).get(r[0]) / 1e8 : null,
        ),
      })),
    );
  }
  async function race(id) {
    const [r, snap] = await Promise.all([
      api("frames", { kind, day }),
      api("boards", { kind }).catch(() => ({ data: [] })),
    ]);
    if (id !== seq) return;
    frames = r.data;
    dates = r.dates;
    frame = Math.max(0, frames.length - 1);
    const dateSelect = dates.length
      ? sel("日期", dates.map((d) => [d, d]), day || dates[0])
      : '<select aria-label="日期" disabled><option>暂无实录日期</option></select>';
    view.innerHTML =
      '<h2>资金赛马与分钟回放</h2><div class="tools">' +
      controls() +
      dateSelect +
      sel(
        "数量",
        [5, 10, 20].map((n) => [n, "Top " + n]),
        nTop,
      ) +
      sel(
        "速度",
        [1, 2, 5].map((n) => [n, n + "×"]),
        speed,
      ) +
      btn("play", "播放 / 暂停", "", frames.length ? "" : "disabled") +
      '</div><p id="frameLabel"></p><small>主力净流入（亿元） · SQLite 分钟实录</small><div id="raceChart" class="plot"></div>';
    if (frames.length) {
      drawFrame();
    } else {
      $("frameLabel").textContent =
        "盘前/盘后尚无实录分钟帧（开盘后每分钟自动入库并解锁分时赛马与回放）；下方为最近收盘主力净流入 Top " +
        nTop +
        " 预览：";
      const top = (snap.data || [])
        .filter((d) => !filter || !ignored.test(d.f14))
        .filter((d) => Number.isFinite(d.f62))
        .sort((a, b) => b.f62 - a.f62)
        .slice(0, nTop)
        .reverse();
      if (top.length) {
        plot(
          $("raceChart"),
          top.map((d) => d.f14),
          [
            {
              name: "主力净流入（亿）",
              type: "bar",
              data: top.map((d) => +(d.f62 / 1e8).toFixed(2)),
              itemStyle: { color: "#ff3b5c", borderRadius: [0, 4, 4, 0] },
            },
          ],
          {
            grid: { left: 110, right: 32, top: 24, bottom: 32 },
            xAxis: { type: "value", name: "亿元", splitLine: { lineStyle: { color: "#8996a52a" } } },
            yAxis: { type: "category", data: top.map((d) => d.f14) },
          },
        );
      }
    }
  }
  function ticket(mode, token) {
    const [code = "", name = "", theme = ""] = token.split("|");
    const old = book.find((r) => r.code === code && r.kind === mode) || {};
    seed = { ...old, code, name, theme: theme || old.theme || "", kind: mode };
    const field = (k, l, v, type = "text") =>
      "<label>" +
      l +
      '<input name="' +
      k +
      '" type="' +
      type +
      '" value="' +
      esc(v || "") +
      '" ' +
      (type === "number" ? 'min="0" step="any"' : "") +
      "></label>";
    modal(
      mode === "holding" ? "记录持仓" : "加入自选",
      '<form id="portfolioForm">' +
        field("search", "搜索股票名称或代码", name || code) +
        '<div id="matches"></div>' +
        field("code", "股票代码", code) +
        field("name", "名称", name) +
        field("theme", "关联题材", seed.theme) +
        field("group", "分组", old.group) +
        (mode === "holding"
          ? field("cost", "成本价", old.cost, "number") +
            field("quantity", "持仓股数", old.quantity, "number") +
            field("reason", "买入理由", old.reason) +
            field("target", "目标价", old.target, "number") +
            field("stop", "止损价", old.stop, "number")
          : "") +
        '<label><span><input name="pin" type="checkbox" ' +
        (old.pin ? "checked" : "") +
        "> 置顶</span></label><button>保存</button></form>",
    );
  }
  async function portfolio(id) {
    const [r, sec] = await Promise.all([
      api("portfolio"),
      api("boards", { kind: "concept" }),
    ]);
    if (id !== seq) return;
    book = r.data;
    const sum = book
      .filter((x) => x.kind === "holding")
      .reduce((s, x) => s + (x.quote.f2 || 0) * x.quantity, 0);
    const pnl = book.filter((x) => x.kind === "holding");
    const total = (fn) =>
      pnl.every(
        (x) => Number.isFinite(x.quote.f2) && Number.isFinite(x.quote.f18),
      )
        ? num(pnl.reduce((s, x) => s + fn(x), 0))
        : "—";
    let h =
      '<h2>自选与持仓</h2><div class="tools">' +
      btn("holding", "添加持仓") +
      btn("watch", "添加自选") +
      btn("review", "持仓深度体检", "holding") +
      btn("review", "自选机会排序", "watch") +
      btn("sync", "对照东财自选") +
      "</div><p>当日盈亏 " +
      total((x) => (x.quote.f2 - x.quote.f18) * x.quantity) +
      " 元 · 累计浮盈亏 " +
      total((x) => (x.quote.f2 - x.cost) * x.quantity) +
      " 元</p><small>当日按当前数量与昨收估算 · 占比按已记录持仓市值计算 · " +
      meta(r) +
      "</small>";
    const rank = (f, n) => {
      const sorted = (sec.data || [])
        .filter((d) => Number.isFinite(d[f]))
        .sort((a, b) => b[f] - a[f]);
      const i = sorted.findIndex((d) => d.f14 === n);
      return i < 0 ? "—" : i + 1;
    };
    for (const k of ["holding", "watch"]) {
      h += "<h3>" + (k === "holding" ? "我的持仓" : "自选观察") + "</h3>";
      const rows = book
        .filter((x) => x.kind === k)
        .sort((a, b) => b.pin - a.pin);
      h +=
        rows
          .map((x) => {
            const q = x.quote,
              p = q.f2,
              b = T.state?.boards.find(
                (v) => v.name === (x.concept?.name || x.theme),
              ),
              name = x.name || q.f14 || x.code;
            const phase = {
              res: "主攻",
              seed: "待引爆",
              risk: "高位",
              fade: "退潮",
              watch: "观察",
            };
            return (
              "<article><b>" +
              btn("stock", name, x.code) +
              "</b> " +
              esc(x.code) +
              " · " +
              esc(x.group) +
              " · " +
              num(p) +
              " / " +
              pct(q.f3) +
              (x.pin ? " · 置顶" : "") +
              "<p>" +
              esc(
                [x.industry?.name || q.f100, x.concept?.name || x.theme]
                  .filter(Boolean)
                  .join(" / ") || "未映射",
              ) +
              " · " +
              esc(phase[b?.phase] || "待匹配") +
              " · 今日/5日排名 " +
              (x.concept?.today || rank("f62", x.theme)) +
              " / " +
              (x.concept?.five || rank("f164", x.theme)) +
              " · " +
              (b && Number.isFinite(q.f3)
                ? q.f3 > b.chg + 1
                  ? "领涨核心"
                  : q.f3 < b.chg - 1
                    ? "掉队"
                    : "跟风"
                : "相对强弱待更新") +
              " · 主力净流入 " +
              cash(q.f62) +
              (q.flowTime ? " · " + esc(q.flowTime) + " 日终" : "") +
              "</p>" +
              (k === "holding"
                ? "<p>成本 " +
                  num(x.cost) +
                  " × " +
                  num(x.quantity) +
                  " 股 · 今日 " +
                  num((p - q.f18) * x.quantity) +
                  " 元 · 浮盈亏 " +
                  num((p - x.cost) * x.quantity) +
                  " 元 · 占比 " +
                  pct((100 * p * x.quantity) / sum) +
                  " · 目标 / 止损 " +
                  num(x.target || null) +
                  " / " +
                  num(x.stop || null) +
                  " · " +
                  esc(x.reason) +
                  "</p>"
                : "") +
              esc(
                labels[name]
                  ? labels[name].time.slice(0, 10) + " · " + labels[name].text
                  : "",
              ) +
              researchButtons(name) +
              " " +
              btn(k, "编辑", [x.code, name, x.theme].join("|")) +
              " " +
              btn("remove", "移除", k + "|" + x.code) +
              "</article>"
            );
          })
          .join("") || "<small>尚未添加</small>";
    }
    view.innerHTML = h;
  }
  function openTab() {
    tab = location.hash.slice(1);
    if (!["race", "rotation", "portfolio", "news"].includes(tab)) tab = "radar";
    const id = ++seq;
    if (tab !== "radar" && T.state?.panel) T.closePanel?.();
    disposePlots(view);
    clearInterval(play);
    play = null;
    const bs = document.querySelector(".board-switch");
    if (bs) bs.open = false;
    document.querySelectorAll("#mainTabs a[data-view]").forEach((a) => {
      a.classList.toggle("on", a.dataset.view === tab);
    });
    document.body.classList.toggle("other-view", tab !== "radar");
    view.hidden = tab === "radar";
    if (view.hidden) {
      requestAnimationFrame(() => {
        T.theater?.show?.(T.state);
        window.dispatchEvent(new Event("resize"));
      });
      return;
    }
    view.innerHTML = "<p>正在读取本地数据…</p>";
    ({ race, rotation, portfolio, news: () => T.newsUpdate() })
      [tab](id)
      .catch((e) => {
        if (id === seq) view.textContent = e.message;
      });
  }
  let searchTimer;
  document.addEventListener("input", (e) => {
    if (e.target.name !== "search") return;
    clearTimeout(searchTimer);
    const form = e.target.form,
      q = e.target.value.trim();
    if (!q) return;
    searchTimer = setTimeout(async () => {
      try {
        const r = await api("search", { q });
        if (form.isConnected && form.search.value.trim() === q)
          $("matches").innerHTML = (r.data || [])
            .map((x) =>
              btn("pick", x.name + " " + x.code, x.code + "|" + x.name),
            )
            .join("");
      } catch {}
    }, 500);
  });
  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "portfolioForm") return;
    e.preventDefault();
    const f = e.target;
    try {
      await api(
        "portfolio",
        {},
        { ...seed, ...Object.fromEntries(new FormData(f)), pin: f.pin.checked },
      );
      dlg.close();
      notice("已保存到本地");
      if (tab === "portfolio") openTab();
      else book = (await api("portfolio")).data;
    } catch (err) {
      notice(err.message);
    }
  });
  document.addEventListener("change", (e) => {
    const k = e.target.dataset.select,
      v = e.target.value;
    if (!k) return;
    if (k === "消息等级") {
      grade = v;
      wire();
      return;
    }
    if (k === "板块口径") {
      kind = T.kind = v;
      T.reload?.(true);
      diag().catch(() => {});
    }
    if (k === "周期") cycle = v;
    if (k === "流向") dir = v;
    if (k === "日期") day = v;
    if (k === "速度") {
      speed = +v;
      if (play) {
        clearInterval(play);
        play = null;
      }
      return;
    }
    if (k === "数量") {
      nTop = +v;
      if (frames.length) {
        drawFrame();
        return;
      }
    }
    openTab();
  });
  function display(value) {
    if (Array.isArray(value) && value[0]?.title)
      return value
        .map(
          (d) =>
            "<article><b>" +
            esc(d.title) +
            "</b><p>" +
            esc(d.content) +
            "</p><small>" +
            esc(d.date) +
            " " +
            esc(d.insName) +
            "</small></article>",
        )
        .join("");
    return (
      "<pre>" +
      esc(typeof value === "string" ? value : JSON.stringify(value, null, 2)) +
      "</pre>"
    );
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-action],#quotaBadge");
    if (!b) return;
    const a = b.dataset.action,
      v = b.dataset.v || "";
    try {
      if (b.id === "quotaBadge") {
        await status();
        modal(
          "妙想额度",
          "<p>今日剩余 " +
            health.quota.remaining +
            "/300 · 自动已用 " +
            health.quota.auto +
            "/200 · 手动已用 " +
            health.quota.manual +
            "</p>" +
            btn("cruise", health.quota.cruise ? "关闭巡航" : "开启巡航"),
        );
        return;
      }
      if (a === "related") {
        grade = "全部";
        location.hash = "news";
        return;
      }
      if (a === "close") {
        dlg.close();
        return;
      }
      if (a === "cruise") {
        await api("cruise", {}, { enabled: !health.quota.cruise });
        await status();
        dlg.close();
        return;
      }
      if (a === "filter") {
        filter = !filter;
        diag().catch(() => {});
        T.onConfigChange?.();
        openTab();
        return;
      }
      if (a === "play") {
        if (play) {
          clearInterval(play);
          play = null;
        } else if (frames.length) {
          if (frame >= frames.length - 1) frame = 0;
          drawFrame();
          play = setInterval(() => {
            if (frame >= frames.length - 1) {
              clearInterval(play);
              play = null;
            } else {
              frame++;
              drawFrame();
            }
          }, 1000 / speed);
        }
        return;
      }
      if (a === "pick") {
        const [code, name] = v.split("|");
        const f = $("portfolioForm");
        f.code.value = code;
        f.elements.namedItem("name").value = name;
        $("matches").textContent = "";
        return;
      }
      if (a === "watch" || a === "holding") {
        ticket(a, v);
        return;
      }
      if (a === "remove") {
        const [kind, code] = v.split("|");
        await api("portfolio", {}, { kind, code, remove: true });
        openTab();
        return;
      }
      if (a === "stock") {
        const host = modal("个股分时 · " + v, "载入中…");
        host.innerHTML = "";
        await trends(host, v, true);
        return;
      }
      if (a === "theme" || a === "board") {
        let item = T.state.boards.find((b) => b.name === v || b.code === v);
        if (!item) {
          notice("当前口径没有该题材");
          return;
        }
        if (dlg.open) dlg.close();
        location.hash = "radar";
        if (a === "theme") T.theater.open(item);
        T.render.openDrawer(item, { live: true });
        return;
      }
      if (a === "auto") {
        const r = await api(
          "news-auto",
          {},
          { enabled: localStorage.newsAuto !== "on" },
        );
        localStorage.newsAuto = r.enabled ? "on" : "off";
        wire();
        return;
      }
      if (a === "analyze") {
        if (!T.ai.hasKey()) {
          notice("请先配置 DeepSeek Key");
          T.setup.openSettings();
          return;
        }
        b.disabled = true;
        const r = await api("ai/news", {}, {});
        notice("本批已分析 " + r.count + " 条");
        await T.newsUpdate();
        return;
      }
      if (a === "report") {
        const r = await api("report");
        modal(
          "今日巡航复盘",
          "<h3>盘前催化</h3>" +
            r.opening.map((x) => display(x.title || x.target)).join("") +
            "<h3>盘后复盘</h3>" +
            display(r.closing.summary || r.closing.rows || "当日尚无巡航记录"),
        );
        return;
      }
      if (a === "dragon" || a === "pool") {
        const host = modal(
          a === "dragon" ? "龙虎榜明细" : "涨跌停池与连板梯队",
          "读取中…",
        );
        if (a === "dragon") {
          const r = await api("dragon", { days: v || 5 });
          host.innerHTML =
            '<div class="tools">' +
            [1, 3, 5, 10]
              .map((d) => btn("dragon", "近 " + d + " 日", d))
              .join("") +
            "</div>" +
            meta(r) +
            table(
              ["日期", "股票", "上榜原因", "净买额"],
              (r.data || []).map((x) => [
                esc(x.TRADE_DATE?.slice(0, 10)),
                stockButtons(x.SECURITY_CODE, x.SECURITY_NAME_ABBR),
                esc(x.EXPLANATION),
                cash(x.BILLBOARD_NET_AMT),
              ]),
            );
        } else {
          const [u, d] = await Promise.all(
            ["up", "down"].map((side) => api("pool", { side })),
          );
          const tierCounts = {};
          for (const x of u.data || [])
            tierCounts[x.lbc] = (tierCounts[x.lbc] || 0) + 1;
          host.innerHTML =
            "<p>" +
            Object.entries(tierCounts)
              .reverse()
              .map(([n, v]) => esc(n) + " 板 " + v + " 家")
              .join(" / ") +
            "</p>" +
            [u, d]
              .map(
                (r, i) =>
                  "<h3>" +
                  (i ? "跌停" : "涨停") +
                  "</h3>" +
                  meta(r) +
                  table(
                    ["股票", "连板", "行业"],
                    [...(r.data || [])]
                      .sort((a, b) => b.lbc - a.lbc)
                      .map((x) => [
                        stockButtons(x.c, x.n),
                        num(x.lbc),
                        esc(x.hybk),
                      ]),
                  ),
              )
              .join("");
        }
        return;
      }
      if (["research", "risk", "review", "sync"].includes(a)) {
        const host = modal(b.textContent, "正在查询…");
        try {
          const r =
            a === "review"
              ? await api("ai/portfolio", {}, { kind: v })
              : await api(
                  a === "sync" ? "research" : "ai/research",
                  {},
                  { mode: a === "sync" ? "watch" : a, target: v },
                );
          host.innerHTML =
            "<small>" +
            meta(r) +
            "</small>" +
            display(r.text || r.data || r.status) +
            (r.leaders?.data
              ? "<details><summary>核心成分股筛选依据</summary>" +
                display(r.leaders.data) +
                "</details>"
              : "");
          await status();
        } catch (err) {
          host.textContent = err.message;
        }
        return;
      }
    } catch (err) {
      notice(err.message);
    } finally {
      b.disabled = false;
    }
  });
  window.addEventListener("hashchange", openTab);
  async function init() {
    await status();
    await Promise.all([
      diag(),
      api("labels").then((r) => (T.labels = labels = r)),
    ]);
    openTab();
  }
  init().catch((err) => notice(err.message));
  setInterval(() => {
    if ($("marketSession")) $("marketSession").textContent = marketSession();
    if (!document.hidden && T.marketOpen()) {
      status().catch(() => {});
      api("labels")
        .then((r) => (T.labels = labels = r))
        .catch(() => {});
      diag().catch(() => {});
      if (["race", "rotation", "portfolio"].includes(tab) && !play && !dlg.open)
        openTab();
    }
  }, 60000);
})();
