/* ============================================================
   机构管理端页面公共层（S2.4 / S3.6 / S4.1）
   - 角色门禁、状态切换、统一错误码提示
   - 表格渲染与游标分页，避免 9 页重复 DOM 逻辑
   ============================================================ */
(function () {
  'use strict';

  function init(opts) {
    var config = opts || {};
    if (!window.MPS) return null;
    if (config.role === 'admin') MPS.requireRole(['admin']);
    else MPS.requireRole(['ops', 'admin']);
    var who = document.getElementById('who');
    if (who) who.textContent = '角色：' + MPS.getRole();
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        var el = document.getElementById(b.getAttribute('data-close'));
        if (el) el.classList.remove('show');
      });
    });
    return MPS;
  }

  /** 统一错误码 → 中文提示；不展示服务端原始错误（5.5） */
  var MESSAGES = {
    OK: '', INVALID_PARAM: '提交的信息有误，请检查后重试',
    NO_PERMISSION: '暂无操作权限', NOT_FOUND: '内容不存在或已下架',
    COURSE_OFFLINE: '课程未发布或已下架', COURSE_ENDED: '报名时段已结束',
    QUOTA_FULL: '名额已满', RATE_LIMITED: '操作过于频繁，请稍后再试',
    CONTENT_REJECTED: '内容检测或复核未通过', PAY_TIMEOUT: '支付超时',
    PAY_NOT_CONFIGURED: '云支付未开通或未配置商户号',
    REFUND_NOT_ALLOWED: '当前订单状态不支持退款',
    ACTION_NOT_IMPLEMENTED: '该功能尚未开放', INTERNAL_ERROR: '服务暂时不可用，请稍后重试',
    NETWORK_ERROR: '网络连接失败，请检查网络后重试'
  };

  async function call(fn, action, payload) {
    try {
      var res = await MPS.call(fn, action, payload);
      if (res.code !== 'OK') {
        MPS.toast(MESSAGES[res.code] || MESSAGES.INTERNAL_ERROR);
        MPS.setState('error');
        return null;
      }
      MPS.setState('default');
      return res.data;
    } catch (err) {
      MPS.toast(MESSAGES.NETWORK_ERROR);
      MPS.setState('error');
      return null;
    }
  }

  /**
   * 写操作成功后统一反馈：先提示，再刷新当前页数据或跳转到指定页面。
   * @param {string} message 成功提示文案
   * @param {{ refresh?: Function, redirect?: string }} options
   */
  function finish(message, options) {
    var opt = options || {};
    MPS.toast(message || '操作成功');
    if (opt.redirect) {
      setTimeout(function () { location.href = opt.redirect; }, 600);
    } else if (typeof opt.refresh === 'function') {
      opt.refresh();
    }
  }

  /** columns: [{ key, label, render? }] */
  function renderTable(tbodyId, columns, rows, emptyText) {
    var el = document.getElementById(tbodyId);
    if (!el) return;
    if (!rows || !rows.length) {
      el.innerHTML = '<tr><td colspan="' + columns.length + '">' + (emptyText || '暂无数据') + '</td></tr>';
      return;
    }
    el.innerHTML = rows.map(function (row) {
      return '<tr>' + columns.map(function (c) {
        return '<td>' + (typeof c.render === 'function' ? c.render(row) : escapeHtml(row[c.key])) + '</td>';
      }).join('') + '</tr>';
    }).join('');
  }

  function escapeHtml(v) {
    if (v === undefined || v === null) return '';
    return String(v).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function setPager(id, page) {
    var el = document.getElementById(id);
    if (el && page) el.textContent = '共 ' + page.list.length + ' 条 · 游标分页' + (page.hasMore ? ' · 有下一页' : '');
  }

  function bindRetry(id, handler) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('click', handler);
  }

  /** 展示图片预览与压缩后真实大小 */
  function showImagePreview(boxId, uploaded) {
    var el = document.getElementById(boxId);
    if (!el || !uploaded) return;
    el.innerHTML = '<img src="' + escapeHtml(uploaded.previewUrl || uploaded.fileID || '') +
      '" alt="图片预览" style="max-width:240px;max-height:120px;display:block;margin-bottom:6px" />' +
      '<div class="tag">' + escapeHtml(uploaded.name || '图片') + ' · ' +
      Math.round(uploaded.size / 1024) + 'KB</div>';
  }

  window.MPSPage = {
    init: init, call: call, finish: finish, renderTable: renderTable, escapeHtml: escapeHtml,
    setPager: setPager, bindRetry: bindRetry, showImagePreview: showImagePreview, MESSAGES: MESSAGES
  };
})();
