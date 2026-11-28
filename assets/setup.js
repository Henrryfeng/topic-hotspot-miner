/* 设置层：DeepSeek 配置、数量偏好 */
(function (global) {
  'use strict';
  global.TR = global.TR || {};
  var TR = global.TR;

  function $(id) { return document.getElementById(id); }
  function cfg() { return TR.data.CFG; }
  function toast(t) { if (TR.render && TR.render.toast) TR.render.toast(t); }

  /* ---------- 设置面板（由 render.openSettings 注入） ---------- */
  function segRow(key, items, cur) {
    return '<div class="k-seg" data-seg="' + key + '">' + items.map(function (it) {
      return '<button class="seg' + (String(cur) === String(it[0]) ? ' on' : '') + '" data-val="' + it[0] + '">' + it[1] + '</button>';
    }).join('') + '</div>';
  }

  function aiSection() {
    var ai = TR.ai, s = ai.status(), c = cfg();
    return '<div class="d-sec"><h4>DeepSeek<span id="aiState">' + (s.configured ? '已配置 · ' + s.model : '未配置') + '</span></h4>' +
      '<div class="cfg-field"><label>API Key</label><input id="aiKey" type="password" autocomplete="off" placeholder="sk-..." value="' + (ai.cfg.key ? '••••••••' : '') + '"></div>' +
      '<div class="cfg-field"><label>模型</label><input id="aiModel" type="text" autocomplete="off" placeholder="deepseek-chat" value="' + (ai.cfg.model || '') + '"></div>' +
      '<div class="cfg-field"><label>接口地址</label><input id="aiBase" type="text" autocomplete="off" placeholder="https://api.deepseek.com" value="' + (ai.cfg.base || '') + '"></div>' +
      '<div class="cfg-btns"><button class="reset-btn" id="aiSave">保存</button><button class="reset-btn" id="aiTest">测试连接</button><button class="reset-btn" id="aiClear">清除</button></div>' +
      '<p class="note">Key 仅保存在本机浏览器；若浏览器直连被跨域拦截，可填写自建代理地址（形如 https://你的域名/chat/completions）。</p></div>' +
      '<div class="d-sec"><h4>挖掘与榜单<span>默认最多 10 条</span></h4>' +
      '<div class="ctl-top"><span>一键挖掘数量</span><b>' + (c.digN || 8) + ' 个</b></div>' +
      segRow('digN', [[5, '5 个'], [8, '8 个'], [10, '10 个']], c.digN) +
      '<div class="ctl-top" style="margin-top:10px"><span>题材榜展示条数</span><b>' + (c.listN || 10) + ' 条</b></div>' +
      segRow('listN', [[10, '10'], [20, '20'], [50, '50']], c.listN) +
      '</div>';
  }

  function bind(sheet) {
    if (!sheet) return;
    var keyEl = $('aiKey'), modelEl = $('aiModel'), baseEl = $('aiBase');
    var saveBtn = $('aiSave'), testBtn = $('aiTest'), clearBtn = $('aiClear'), state = $('aiState');
    function readKey() {
      var v = keyEl ? String(keyEl.value || '').trim() : '';
      if (v.indexOf('••') === 0) return TR.ai.cfg.key;
      return v;
    }
    function flash(t) { if (state) state.textContent = t; }
    if (saveBtn) saveBtn.addEventListener('click', function () {
      TR.ai.save({ key: readKey(), model: String(modelEl.value || '').trim() || 'deepseek-chat', base: String(baseEl.value || '').trim() || 'https://api.deepseek.com' });
      if (keyEl) { keyEl.value = TR.ai.cfg.key ? '••••••••' : ''; }
      flash(TR.ai.hasKey() ? '已保存 · ' + TR.ai.cfg.model : '未配置');
      toast('DeepSeek 配置已保存');
      refreshBadge();
    });
    if (testBtn) testBtn.addEventListener('click', function () {
      TR.ai.save({ key: readKey(), model: String(modelEl.value || '').trim() || 'deepseek-chat', base: String(baseEl.value || '').trim() || 'https://api.deepseek.com' });
      flash('测试中…');
      TR.ai.test().then(function (t) { flash('连接正常 · ' + TR.ai.cfg.model); toast('连接正常：' + String(t).slice(0, 12)); })
        .catch(function (e) { flash('失败：' + e.message); toast(e.message); });
    });
    if (clearBtn) clearBtn.addEventListener('click', function () {
      TR.ai.clear();
      if (keyEl) keyEl.value = '';
      flash('未配置');
      toast('已清除 API Key');
      refreshBadge();
    });

    Array.prototype.forEach.call(sheet.querySelectorAll('.d-sec .k-seg[data-seg]'), function (box) {
      var key = box.dataset.seg;
      if (key !== 'digN' && key !== 'listN') return;
      box.addEventListener('click', function (e) {
        var btn = e.target.closest('.seg');
        if (!btn) return;
        var v = btn.dataset.val;
        patch(key, +v);
        Array.prototype.forEach.call(box.querySelectorAll('.seg'), function (b) { b.classList.toggle('on', b === btn); });
      });
    });

    function patch(key, v) {
      var p = {}; p[key] = v;
      TR.data.saveCfg(p);
      if (TR.onConfigChange) TR.onConfigChange();
      if (key === 'digN') {
        var strong = sheet.querySelector('[data-seg="digN"]').previousElementSibling;
        if (strong) strong.innerHTML = v + ' 个';
      }
      if (key === 'listN') {
        var s2 = sheet.querySelector('[data-seg="listN"]').previousElementSibling;
        if (s2) s2.innerHTML = v + ' 条';
      }
    }
  }

  function refreshBadge() {
    var el = $('aiBadge');
    if (!el) return;
    var s = TR.ai.status();
    el.textContent = s.configured ? 'AI 已连接 · ' + s.model : 'AI 未配置';
    el.classList.toggle('on', s.configured);
  }

  function openSettings() {
    if (TR.render && TR.render.openSettings) TR.render.openSettings();
  }

  function init() {
    refreshBadge();
  }

  TR.setup = { init: init, openSettings: openSettings, aiSection: aiSection, bind: bind, refreshBadge: refreshBadge };
})(window);
