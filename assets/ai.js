/* AI 层：DeepSeek 客户端（解读 / 策略生成），带本地兜底 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};

  var KEY = 'tr_ai_v1';
  var CFG = { key: '', model: 'deepseek-chat', base: 'https://api.deepseek.com' };

  function load() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(KEY);
      if (raw) {
        var o = JSON.parse(raw);
        Object.keys(CFG).forEach(function (k) { if (o[k] != null) CFG[k] = o[k]; });
      }
    } catch (e) {}
    return CFG;
  }
  function save(patch) {
    if (patch) Object.keys(patch).forEach(function (k) { CFG[k] = patch[k]; });
    try { global.localStorage.setItem(KEY, JSON.stringify(CFG)); } catch (e) {}
    return CFG;
  }
  function clear() { CFG.key = ''; save(); }
  function hasKey() { return !!String(CFG.key || '').trim(); }
  function status() {
    return { configured: hasKey(), model: CFG.model, base: CFG.base };
  }

  function endpoint() {
    var b = String(CFG.base || '').trim().replace(/\/+$/, '');
    if (!b) b = 'https://api.deepseek.com';
    if (/\/chat\/completions$/.test(b)) return b;
    return b + '/chat/completions';
  }

  function errOf(code, msg) { var e = new Error(msg); e.code = code; return e; }

  function chat(messages, opt) {
    opt = opt || {};
    return new Promise(function (resolve, reject) {
      if (!hasKey()) { reject(errOf('nokey', '未填写 DeepSeek API Key')); return; }
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, opt.timeout || 45000);
      var body = {
        model: CFG.model || 'deepseek-chat',
        messages: messages,
        temperature: opt.temp != null ? opt.temp : 0.35,
        stream: false
      };
      if (opt.maxTokens) body.max_tokens = opt.maxTokens;
      if (opt.json) body.response_format = { type: 'json_object' };
      fetch(endpoint(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + String(CFG.key).trim() },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) {
        clearTimeout(timer);
        if (!res.ok) {
          return res.text().then(function (t) {
            var code = res.status;
            if (code === 401) reject(errOf('auth', 'API Key 无效或未授权'));
            else if (code === 402) reject(errOf('balance', '账户余额不足'));
            else if (code === 429) reject(errOf('rate', '请求过于频繁，请稍后再试'));
            else reject(errOf('http', '接口返回 ' + code + (t ? '：' + t.slice(0, 120) : '')));
          });
        }
        return res.json().then(function (j) {
          var txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
          if (!txt) reject(errOf('empty', '接口未返回内容'));
          else resolve(String(txt).trim());
        });
      }).catch(function (e) {
        clearTimeout(timer);
        if (e && e.name === 'AbortError') reject(errOf('timeout', '请求超时（45 秒）'));
        else if (e && e.code) reject(e);
        else reject(errOf('network', '网络或跨域被拦截，可填写代理地址后重试'));
      });
    });
  }

  function parseJson(text, pick) {
    var t = String(text || '').replace(/```json|```/gi, '').trim();
    try { return JSON.parse(t); } catch (e) {}
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
    var c = t.indexOf('['), d = t.lastIndexOf(']');
    if (c >= 0 && d > c) { try { return JSON.parse(t.slice(c, d + 1)); } catch (e) {} }
    return null;
  }

  /* 题材解读：只允许基于给定的量价事件与统计写作 */
  function narrate(payload) {
    var p = payload || {};
    var events = (p.events || []).map(function (e) {
      return { d: e.d, tag: e.tag, note: e.note, chg: +(+e.chg || 0).toFixed(2), volRatio: +(+e.vr || 0).toFixed(2) };
    });
    var sys = '你是A股题材量化研究员。你只能依据用户给出的 K 线量价事件与统计写作，严禁编造新闻、政策、公告、公司或个股信息，' +
      '也不要给出买卖建议。语气克制、具体，多用数字。输出严格的 JSON 对象：' +
      '{"summary":"一句话总结该题材的发酵过程（≤60字）","lines":[{"d":"YYYY-MM-DD","text":"对应事件的解读（≤42字）"}]}。' +
      'lines 必须与输入事件一一对应，顺序一致，d 使用输入里的日期。';
    var user = JSON.stringify({
      theme: p.name, stage: p.stage, stats: p.stats,
      events: events,
      localNarration: (p.lines || []).map(function (l) { return l.text; })
    });
    return chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { json: true, temp: 0.5, maxTokens: 900 })
      .then(function (txt) {
        var j = parseJson(txt);
        if (!j || !j.summary) throw errOf('parse', '解读格式无法解析');
        var lines = Array.isArray(j.lines) ? j.lines : [];
        var mapped = lines.map(function (l, i) {
          var src = (p.events || [])[i] || {};
          return { d: l.d || src.d || '', text: String(l.text || '').slice(0, 80), type: src.type, i: src.i };
        });
        return { summary: String(j.summary).slice(0, 120), lines: mapped, source: 'ai' };
      });
  }

  /* 策略生成：输出受约束 DSL，本地再做白名单校验 */
  function strategies(payload) {
    var p = payload || {};
    var sys = '你是量化策略研究员，为A股题材板块指数（非个股）设计波段策略。只能输出 JSON 对象：' +
      '{"strategies":[{"name":"≤8字","desc":"≤40字","entry":{"chgMin":-10,"chgMax":10,"volRatio":0,"aboveMA":0,"event":""},"exit":{"hold":5,"stop":5,"take":10}}]}。' +
      '约束：chgMin/chgMax 在 -10~10，volRatio 在 0~5，aboveMA 只能是 0/5/10/20/60，event 只能是 ""/ignite/gap/high/accel/climax/stall/break/pull/ebb，' +
      'hold 1~20，stop 1~20，take 1~40。给出 3 条差异明显的策略，不要重复同一逻辑，不要输出任何解释文字。';
    var user = JSON.stringify({
      theme: p.name || '多题材池',
      stage: p.stage,
      stats: p.stats,
      eventStats: p.eventStats,
      localSeeds: p.seeds
    });
    return chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { json: true, temp: 0.7, maxTokens: 1000 })
      .then(function (txt) {
        var j = parseJson(txt);
        var arr = j && (Array.isArray(j) ? j : j.strategies);
        if (!Array.isArray(arr) || !arr.length) throw errOf('parse', '策略格式无法解析');
        var out = [];
        arr.slice(0, 4).forEach(function (s) {
          if (!s || !s.name) return;
          var n = global.TR.strategy.normalize({ name: s.name, desc: s.desc, src: 'ai', entry: s.entry, exit: s.exit });
          var dup = out.some(function (x) { return x.name === n.name; });
          if (!dup) out.push(n);
        });
        if (!out.length) throw errOf('parse', '策略字段不合法');
        return out;
      });
  }

  /* 一键速报：只用传入的市场统计写一句话结论 + 3~5 条要点 */
  function report(payload) {
    var p = payload || {};
    var sys = '你是A股题材研究员。只能依据用户给出的市场统计与消息分级数据写简报，严禁编造新闻、个股、政策或具体点位。' +
      '输出严格 JSON：{"headline":"一句话结论（≤24字）","lines":[{"t":"标签（2-4字）","x":"要点（≤30字）"}]}，' +
      'lines 给 3~5 条，按 主线/情绪/消息/埋伏/风险 组织，不要任何解释文字。';
    return chat([{ role: 'system', content: sys }, { role: 'user', content: JSON.stringify(p) }],
      { json: true, temp: 0.4, maxTokens: 420 })
      .then(function (txt) {
        var j = parseJson(txt);
        if (!j || !j.headline) throw errOf('parse', '速报格式无法解析');
        var lines = (Array.isArray(j.lines) ? j.lines : []).slice(0, 5).map(function (l) {
          return { t: String((l && l.t) || '要点').slice(0, 6), x: String((l && l.x) || '').slice(0, 60) };
        });
        return { headline: String(j.headline).slice(0, 40), lines: lines, source: 'ai' };
      });
  }

  function test() {
    return chat([{ role: 'user', content: '只回复两个字：可用' }], { maxTokens: 12, timeout: 20000 });
  }

  global.TR.ai = {
    cfg: CFG, load: load, save: save, clear: clear, hasKey: hasKey, status: status,
    chat: chat, narrate: narrate, strategies: strategies, report: report, test: test, endpoint: endpoint
  };
})(window);
