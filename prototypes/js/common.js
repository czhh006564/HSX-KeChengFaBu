/* ============================================================
   V2.0 原型公共交互脚本
   - 页面跳转 data-href（含 toast 提示）
   - 轻提示 data-toast
   - 状态演示切换（默认 / 加载中 / 空状态 / 错误提示）
   - 倒计时、开关、单选、筛选 Tab、弹窗
   ============================================================ */
(function () {
  'use strict';

  /* ---------- Toast ---------- */
  var toast = document.getElementById('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.id = 'toast';
    document.body.appendChild(toast);
  }
  var toastTimer = null;
  function showToast(msg, ms) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove('show'); }, ms || 1700);
  }
  window.showToast = showToast;

  /* ---------- 状态演示切换器 ---------- */
  var STATES = [
    { key: 'default', label: '默认' },
    { key: 'loading', label: '加载中' },
    { key: 'empty', label: '空状态' },
    { key: 'error', label: '错误提示' }
  ];
  function currentState() {
    var m = location.search.match(/[?&]state=([a-z]+)/i);
    return m && STATES.some(function (s) { return s.key === m[1]; }) ? m[1] : 'default';
  }
  function applyState(state) {
    document.body.setAttribute('data-state', state);
    try {
      var u = new URL(location.href);
      if (state === 'default') u.searchParams.delete('state');
      else u.searchParams.set('state', state);
      history.replaceState(null, '', u.pathname + u.search);
    } catch (e) { /* file:// 下 history 可能受限，忽略 */ }
    document.querySelectorAll('.state-switcher .panel button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-state-key') === state);
    });
  }
  if (document.querySelector('.state-view')) {
    var sw = document.createElement('div');
    sw.className = 'state-switcher';
    sw.innerHTML = '<button type="button" id="stateToggle">状态演示 ▾</button><div class="panel">' +
      STATES.map(function (s) { return '<button type="button" data-state-key="' + s.key + '">' + s.label + '</button>'; }).join('') +
      '<div class="tip">切换当前页面的关键状态；也可用 ?state=loading / empty / error</div></div>';
    document.body.appendChild(sw);
    document.getElementById('stateToggle').addEventListener('click', function (e) {
      e.stopPropagation();
      sw.classList.toggle('open');
    });
    sw.querySelectorAll('.panel button').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        applyState(b.getAttribute('data-state-key'));
        sw.classList.remove('open');
      });
    });
    document.addEventListener('click', function () { sw.classList.remove('open'); });
    applyState(currentState());
  }

  /* ---------- 全局三 Tab 底栏：首页 / 参团 / 我的（所有小程序端页面底部常驻） ----------
     由公共脚本统一注入 .phone 页面，避免逐页遗漏；机构管理端使用 .admin 侧边栏，不注入。
     「参团」固定指向 P-15 团课/参团列表页；高亮取 body[data-tab] 或当前页面文件名。
  ------------------------------------ */
  var TAB_ITEMS = [
    { key: 'home', label: '首页', ico: '🏠', href: 'p01-index.html', name: 'P-01 首页' },
    { key: 'group', label: '参团', ico: '👥', href: 'p15-group-list.html', name: 'P-15 团课（参团）' },
    { key: 'me', label: '我的', ico: '👤', href: 'p10-user.html', name: 'P-10 我的' }
  ];
  var TAB_ACTIVE_BY_FILE = {
    'p01-index.html': 'home',
    'p15-group-list.html': 'group',
    'p10-user.html': 'me'
  };
  var phoneFrame = document.querySelector('.phone');
  if (phoneFrame) {
    var legacyTabbar = phoneFrame.querySelector('.tabbar');
    if (legacyTabbar) legacyTabbar.parentNode.removeChild(legacyTabbar);
    var fn = location.pathname.split('/').pop();
    var activeTab = document.body.getAttribute('data-tab') || TAB_ACTIVE_BY_FILE[fn] || '';
    var nav = document.createElement('nav');
    nav.className = 'tabbar';
    nav.setAttribute('aria-label', '底部导航');
    nav.innerHTML = TAB_ITEMS.map(function (t) {
      return '<div class="tab' + (activeTab === t.key ? ' active' : '') + '" data-tab-key="' + t.key +
        '" data-href="' + t.href + '" data-name="' + t.name + '"><span class="ico">' + t.ico +
        '</span><span>' + t.label + '</span></div>';
    }).join('');
    phoneFrame.appendChild(nav);
  }

  /* ---------- 内容长图上传校验（最多 6 张 / 单张 ≤256KB / 按上传顺序展示） ---------- */
  var MAX_IMAGES = 6, MAX_IMAGE_BYTES = 256 * 1024;
  document.querySelectorAll('[data-long-image-upload]').forEach(function (box) {
    var input = box.querySelector('[data-long-image-input]');
    var list = box.querySelector('[data-long-image-list]');
    var err = box.querySelector('[data-long-image-err]');
    var countEl = box.querySelector('[data-long-image-count]');
    if (!input || !list) return;
    var files = [];
    function errMsg(msg) {
      if (!err) return;
      err.textContent = msg;
      err.classList.add('show');
      if (typeof showToast === 'function') showToast(msg);
    }
    function clearErr() { if (err) { err.textContent = ''; err.classList.remove('show'); } }
    function render() {
      list.innerHTML = '';
      files.forEach(function (f, i) {
        var item = document.createElement('div');
        item.className = 'lu-item';
        item.innerHTML = '<div class="lu-thumb">' + (URL.createObjectURL ? '' : '') + '长图 ' + (i + 1) + '</div>' +
          '<span class="lu-seq">第 ' + (i + 1) + ' 张</span>' +
          '<button type="button" class="lu-del" aria-label="删除第 ' + (i + 1) + ' 张">×</button>' +
          '<div class="lu-meta">' + f.name + ' · ' + Math.max(1, Math.round(f.size / 1024)) + 'KB</div>';
        if (URL.createObjectURL) {
          (function (file, thumb) {
            var url = URL.createObjectURL(file);
            var img = document.createElement('img');
            img.src = url; img.alt = file.name;
            img.style.cssText = 'width:100%;height:112px;object-fit:cover;display:block;';
            img.onload = function () { thumb.innerHTML = ''; thumb.appendChild(img); };
          })(f, item.querySelector('.lu-thumb'));
        }
        item.querySelector('.lu-del').addEventListener('click', function () {
          files.splice(i, 1);
          clearErr();
          render();
        });
        list.appendChild(item);
      });
      if (countEl) countEl.textContent = files.length + ' / ' + MAX_IMAGES + ' 张';
    }
    input.addEventListener('change', function () {
      clearErr();
      var picked = Array.prototype.slice.call(input.files || []);
      if (!picked.length) return;
      var rejected = [];
      picked.forEach(function (f) {
        if (f.size > MAX_IMAGE_BYTES) { rejected.push('「' + f.name + '」超过 256KB'); return; }
        if (files.length >= MAX_IMAGES) { rejected.push('最多上传 ' + MAX_IMAGES + ' 张内容长图'); return; }
        if (!/^image\//.test(f.type)) { rejected.push('「' + f.name + '」不是图片文件'); return; }
        files.push(f);
      });
      input.value = '';
      render();
      if (rejected.length) errMsg(rejected.join('；') + '，超出部分未加入；已按顺序保留合规图片。');
    });
    render();
  });

  /* ---------- 交易前身份验证与一键注册（D-10、D-18、FR-M4-04、IX-11、Q-17） ---------- */
  // 原型以会话态模拟 user.identityCheck / user.quickRegister；真机由云函数上下文 OPENID 判定并云调用解密手机号
  var AUTH_KEY = 'mps_quick_reg_demo';
  var AUTH_STATE = { registered: false, phoneMasked: '', nickname: '' };
  try {
    var cached = JSON.parse(sessionStorage.getItem(AUTH_KEY) || 'null');
    if (cached && cached.registered) AUTH_STATE = cached;
  } catch (err) { /* 隐私模式或 file:// 下忽略，使用内存态 */ }
  function saveAuth() {
    try { sessionStorage.setItem(AUTH_KEY, JSON.stringify(AUTH_STATE)); } catch (err) {}
  }
  var pendingAction = null, phoneGranted = false, regMask = null;
  var onBarActionReady = null, onBarActionCancel = null;

  function buildQuickRegister() {
    if (regMask || !document.querySelector('.phone')) return;
    regMask = document.createElement('div');
    regMask.className = 'modal-mask';
    regMask.id = 'quickRegisterModal';
    regMask.setAttribute('role', 'dialog');
    regMask.setAttribute('aria-label', '一键注册');
    regMask.innerHTML =
      '<div class="modal reg-modal">' +
        '<div class="m-hd">一键注册并继续 <span class="spacer"></span><button type="button" class="reg-x" data-reg-close aria-label="关闭">×</button></div>' +
        '<div class="m-bd">' +
          '<div class="reg-lead">完成身份核验后即可继续报名 / 发起团课 / 参与团课；注册成功自动恢复原操作，不新增页面。</div>' +
          '<div class="reg-item"><div class="reg-ico">📱</div><div class="reg-txt"><b>微信手机号</b><span>用途：交易身份核验与订单/售后联系；加密存储、不落日志</span></div><button type="button" class="btn sm" data-reg-phone>授权手机号</button></div>' +
          '<div class="reg-state" data-reg-phone-state>未授权 · 点击「授权手机号」模拟 getPhoneNumber 一次性 code</div>' +
          '<div class="reg-item"><div class="reg-ico">✏️</div><div class="reg-txt"><b>微信昵称</b><span>用途：本人称呼与团课成员脱敏展示；须过 security.msgSecCheck</span></div></div>' +
          '<input type="nickname" class="reg-input" data-reg-nickname placeholder="点击填入微信昵称（input type=nickname）">' +
          '<div class="reg-notice">《小程序用户隐私保护指引》v1.3：仅在本步按需获取以上两项；拒绝授权则不创建用户、不发起交易，浏览与查询不受影响（D-10、D-18、IX-11）。</div>' +
          '<div class="reg-err" data-reg-error style="display:none;"></div>' +
          '<div class="reg-actions"><button type="button" class="btn ghost sm" data-reg-deny>拒绝授权</button><button type="button" class="btn sm" data-reg-submit>一键注册并继续</button></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(regMask);
  }
  function openQuickRegister(el) {
    buildQuickRegister();
    if (!regMask) return;
    pendingAction = el;
    phoneGranted = false;
    regMask.querySelector('[data-reg-nickname]').value = AUTH_STATE.nickname || '';
    var st = regMask.querySelector('[data-reg-phone-state]');
    st.textContent = '未授权 · 点击「授权手机号」模拟 getPhoneNumber 一次性 code';
    st.classList.remove('ok');
    regMask.querySelector('[data-reg-error]').style.display = 'none';
    regMask.classList.add('show');
  }
  function closeQuickRegister() {
    if (regMask) regMask.classList.remove('show');
    pendingAction = null;
  }
  function regError(msg) {
    var box = regMask.querySelector('[data-reg-error]');
    box.textContent = msg;
    box.style.display = 'block';
  }
  function runGatedAction(el) {
    if (!el) return;
    if (typeof onBarActionReady === 'function' && onBarActionReady(el)) return;
    var toast = el.getAttribute('data-toast');
    if (toast) showToast(toast);
    var href = el.getAttribute('data-href');
    if (href && href !== '#') setTimeout(function () { window.location.href = href; }, 450);
  }
  buildQuickRegister();

  /* ---------- 事件委托：跳转 / 提示 / 开关 / 单选 / 筛选 ---------- */
  document.addEventListener('click', function (e) {
    // 一键注册浮层交互
    var regClose = e.target.closest('[data-reg-close]');
    if (regClose) {
      if (typeof onBarActionCancel === 'function') onBarActionCancel();
      closeQuickRegister();
      return;
    }
    var regPhone = e.target.closest('[data-reg-phone]');
    if (regPhone) {
      phoneGranted = true;
      var st = regMask.querySelector('[data-reg-phone-state]');
      st.textContent = '已授权 · 138****5678（真机由 phonenumber.getPhoneNumber 云调用解密并信封加密）';
      st.classList.add('ok');
      regMask.querySelector('[data-reg-error]').style.display = 'none';
      return;
    }
    var regDeny = e.target.closest('[data-reg-deny]');
    if (regDeny) {
      if (typeof onBarActionCancel === 'function') onBarActionCancel();
      regError('未获得手机号授权，无法完成报名身份核验；不创建用户、不发起交易，可重新授权或返回浏览（D-10、D-18）。');
      return;
    }
    var regSubmit = e.target.closest('[data-reg-submit]');
    if (regSubmit) {
      if (!phoneGranted) { regError('请先点击「授权手机号」完成微信手机号授权（getPhoneNumber）。'); return; }
      var nick = (regMask.querySelector('[data-reg-nickname]').value || '').trim();
      if (!nick) { regError('请确认微信昵称（input type="nickname"），提交时将过 security.msgSecCheck 检测。'); return; }
      AUTH_STATE = { registered: true, phoneMasked: '138****5678', nickname: nick };
      saveAuth();
      var action = pendingAction;
      closeQuickRegister();
      applyServerFlags();
      showToast('一键注册成功，正在继续原操作');
      setTimeout(function () { runGatedAction(action); }, 700);
      return;
    }

    // 交易前身份验证门禁：未注册先一键注册
    var gateEl = e.target.closest('[data-identity-gate]');
    if (gateEl && !AUTH_STATE.registered) {
      e.preventDefault();
      e.stopPropagation();
      openQuickRegister(gateEl);
      return;
    }

    // 模态框关闭
    var closeBtn = e.target.closest('[data-modal-close]');
    if (closeBtn) {
      var mask = closeBtn.closest('.modal-mask') || document.querySelector('.modal-mask.show');
      if (mask) mask.classList.remove('show');
      return;
    }
    var openBtn = e.target.closest('[data-modal-open]');
    if (openBtn) {
      var m = document.getElementById(openBtn.getAttribute('data-modal-open'));
      if (m) m.classList.add('show');
      return;
    }

    // 跳转
    var hrefEl = e.target.closest('[data-href]');
    if (hrefEl) {
      var href = hrefEl.getAttribute('data-href');
      if (href && href !== '#') {
        showToast('跳转 → ' + (hrefEl.getAttribute('data-name') || href));
        setTimeout(function () { window.location.href = href; }, 320);
      } else {
        showToast('该入口为占位，目标页面见原型目录');
      }
      return;
    }

    // 轻提示
    var toastEl = e.target.closest('[data-toast]');
    if (toastEl) {
      showToast(toastEl.getAttribute('data-toast'));
      return;
    }

    // 开关
    var swEl = e.target.closest('.switch');
    if (swEl) {
      swEl.classList.toggle('on');
      return;
    }

    // 单选项（缴费方式 / 筛选）
    var choice = e.target.closest('[data-choice]');
    if (choice) {
      var group = choice.closest('[data-choice-group]');
      if (group) {
        group.querySelectorAll('[data-choice]').forEach(function (c) { c.classList.remove('active'); });
      }
      choice.classList.add('active');
      return;
    }

    // 筛选 Tab
    var ft = e.target.closest('[data-filter]');
    if (ft) {
      var tabs = ft.closest('.filter-tabs');
      if (tabs) tabs.querySelectorAll('[data-filter]').forEach(function (t) { t.classList.remove('active'); });
      ft.classList.add('active');
      var key = ft.getAttribute('data-filter');
      document.querySelectorAll('[data-filter-panel]').forEach(function (p) {
        p.style.display = (p.getAttribute('data-filter-panel') === key || key === 'all') ? '' : 'none';
      });
      return;
    }
  });

  /* ---------- 倒计时 ---------- */
  document.querySelectorAll('[data-countdown]').forEach(function (el) {
    var sec = parseInt(el.getAttribute('data-countdown'), 10) || 0;
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function tick() {
      if (sec < 0) sec = 0;
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
      el.innerHTML = '<b>' + pad(h) + '</b>:<b>' + pad(m) + '</b>:<b>' + pad(s) + '</b>';
      if (sec > 0) sec--;
    }
    tick();
    setInterval(tick, 1000);
  });

  /* ---------- 表单校验演示 ---------- */
  document.querySelectorAll('[data-validate]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      var form = btn.closest('form') || document;
      var bad = form.querySelectorAll('.invalid');
      if (bad.length) {
        e.preventDefault();
        showToast('请修正标红的必填项后再提交');
      }
    });
  });

  /* ---------- 客户端首页弹窗：配置驱动（模拟 course.popup 服务端返回） ---------- */
  // 对应 OP-09 当前生效配置 POPUP2026-0007；真机由 course.popup 返回唯一生效且已审核通过的配置
  var POPUP_CONFIG = {
    configId: 'POPUP2026-0007',
    status: 2,
    courseId: 'C-1001',
    courseStatus: 2,
    startTime: '2026-09-01T00:00:00',
    endTime: '2026-10-15T23:59:59',
    coursePage: 'p02-course-detail.html',
    titleImage: '少儿英语启蒙 · 秋季精品班（横向标题图）',
    title: '少儿英语启蒙 · 秋季精品班',
    meta: '2026-09-10 发布 · 报名中 · 剩余名额 12',
    rule: '原价 ¥1280.00（删除线）+ 团购价 ¥980.00，2 人成团（含团长），48 小时有效；到期未成团原路退款。',
    priceInt: '1280',
    priceDec: '.00',
    groupPrice: '980',
    note: '弹窗广告素材随课程发布一并经过内容安全检测与人工复核；不含助力、邀请奖励、个人二维码与站外链接。'
  };
  // 仅在进入首页 P-01 时弹（D-16、IX-09）；其余客户端页面（含 P-05 支付/报名结果页）均不弹
  var POPUP_INCLUDE = ['p01-index.html'];
  var pageName = location.pathname.split('/').pop();

  // 展示窗口、绑定课程状态与服务器时间均由 course.popup 服务端判定（4.1.6 步骤 4、Q-05/Q-16）
  // 原型以模拟服务器时间演示；真机由服务端返回唯一生效且已审核通过的配置，人数/金额/名额不缓存
  var SERVER_NOW = new Date('2026-09-12T10:24:00').getTime();
  function popupVisible(cfg) {
    if (!cfg || cfg.status !== 2 || cfg.courseStatus !== 2) return false;
    if (cfg.startTime && SERVER_NOW < new Date(cfg.startTime).getTime()) return false;
    if (cfg.endTime && SERVER_NOW > new Date(cfg.endTime).getTime()) return false;
    return true;
  }
  if (document.querySelector('.phone') && popupVisible(POPUP_CONFIG) && POPUP_INCLUDE.indexOf(pageName) !== -1) {
    var pop = document.createElement('div');
    pop.className = 'entry-mask';
    pop.id = 'entryPopup';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '最新课程推荐');
    pop.innerHTML =
      '<div class="entry-pop">' +
        '<div class="title-banner" style="height:148px;border-radius:0;">' +
          '<span class="tb-tag">横向标题图</span>' +
          '<span>' + POPUP_CONFIG.titleImage + '</span>' +
          '<button type="button" class="ep-close" data-entry-close aria-label="关闭弹窗">×</button>' +
        '</div>' +
        '<div class="ep-bd">' +
          '<div class="ep-title">' + POPUP_CONFIG.title + '</div>' +
          '<div class="ep-meta">' + POPUP_CONFIG.meta + '</div>' +
          '<div class="ep-rule"><b>团课规则：</b>' + POPUP_CONFIG.rule + '</div>' +
          '<div class="ep-price"><span class="price-pair"><span class="price-old">¥' + POPUP_CONFIG.priceInt + POPUP_CONFIG.priceDec + '</span><span class="price"><span class="cur">¥</span><span class="int">' + POPUP_CONFIG.groupPrice + '</span><span class="dec">' + POPUP_CONFIG.priceDec + '</span></span><span class="tag orange">团购价</span></span><span class="ep-sub">原价 / 团购价（服务端快照）</span></div>' +
          '<div class="ep-foot">' +
            '<button type="button" class="btn" data-href="' + POPUP_CONFIG.coursePage + '" data-name="P-02 课程详情（弹窗绑定课程）">查看课程详情</button>' +
            '<button type="button" class="ep-dismiss" data-entry-close>暂不查看</button>' +
          '</div>' +
          '<div class="ep-note">' + POPUP_CONFIG.note + '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(pop);
    function closeEntry() { pop.classList.add('hide'); }
    pop.querySelectorAll('[data-entry-close]').forEach(function (b) { b.addEventListener('click', closeEntry); });
    pop.addEventListener('click', function (e) { if (e.target === pop) closeEntry(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeEntry(); });

    // 点击主按钮固定直达绑定课程详情（4.1.6 步骤 5、D-16、IX-09）
    // 目标课程已下架 → 提示并返回首页 P-01；展示/点击按 openid + popup + 时间窗写 risk_log 留痕（Q-16 频次口径）
    var mainBtn = pop.querySelector('.ep-foot .btn');
    if (mainBtn) {
      mainBtn.addEventListener('click', function (e) {
        if (POPUP_CONFIG.courseStatus !== 2) {
          e.stopPropagation();
          showToast('绑定课程已下架，返回首页');
          setTimeout(function () { window.location.href = 'p01-index.html'; }, 320);
          return;
        }
        if (window.console && console.info) {
          console.info('[risk_log] openid + popup + 时间窗；configId=' + POPUP_CONFIG.configId + '；不纳入 D-14 限流，仅留痕与异常告警');
        }
      });
    }
  }

  /* ---------- 服务端配置驱动的条件渲染（D-01、D-05、IX-01、Q-03、Q-12） ---------- */
  // 页面 <body> 上的 data-group-enabled / data-offline-pay-enabled / data-is-leader / data-role
  // 与一键注册会话态 AUTH_STATE 模拟服务端返回值；真机一律以服务端快照为准，端侧不推算、不提交状态值
  function applyServerFlags() {
    var b = document.body;
    function flag(name) { return b.getAttribute(name) === 'true'; }
    document.querySelectorAll('[data-require-group]').forEach(function (el) {
      if (!flag('data-group-enabled')) el.style.display = 'none';
    });
    document.querySelectorAll('[data-require-offline]').forEach(function (el) {
      if (!flag('data-offline-pay-enabled')) el.style.display = 'none';
    });
    document.querySelectorAll('[data-require-leader]').forEach(function (el) {
      if (!flag('data-is-leader')) el.style.display = 'none';
    });
    // Q-12 / Q-11：审核日志菜单、补跑与分享入口降级仅管理员可用（表 2-2 M7、需求 5.2）
    document.querySelectorAll('[data-require-admin]').forEach(function (el) {
      if (b.getAttribute('data-role') !== 'admin') el.style.display = 'none';
    });
    // D-18 / FR-M4-04：一键注册前（访客）与注册后（普通用户）资料展示
    document.querySelectorAll('[data-require-registered]').forEach(function (el) {
      el.style.display = AUTH_STATE.registered ? '' : 'none';
    });
    document.querySelectorAll('[data-require-guest]').forEach(function (el) {
      el.style.display = AUTH_STATE.registered ? 'none' : '';
    });
    document.querySelectorAll('[data-reg-display-nickname]').forEach(function (el) {
      el.textContent = AUTH_STATE.nickname || '微信昵称';
    });
    document.querySelectorAll('[data-reg-display-phone]').forEach(function (el) {
      el.textContent = '已注册 · 手机号 ' + (AUTH_STATE.phoneMasked || '138****5678');
    });
  }
  applyServerFlags();

  /* ---------- 按实际进入路径返回（Q-13、P-08 多来源） ---------- */
  document.querySelectorAll('[data-back-source]').forEach(function (el) {
    el.addEventListener('click', function (e) {
      var fallback = el.getAttribute('data-href') || 'p01-index.html';
      var target = fallback;
      try {
        var ref = document.referrer.split('/').pop().split('?')[0];
        var allow = ['p01-index.html', 'p02-course-detail.html', 'p03-rule.html', 'p05-order-result.html',
          'p07-order-detail.html', 'p08-group-detail.html', 'p09-group-records.html', 'p10-user.html'];
        if (allow.indexOf(ref) !== -1) target = ref;
      } catch (err) { /* file:// 下 referrer 可能不可用，走默认返回 */ }
      e.stopPropagation();
      showToast('返回 → ' + target);
      setTimeout(function () { window.location.href = target; }, 320);
    });
  });

  /* ---------- P-02 底部固定悬浮操作栏（FR-M1-06 / IX-12） ----------
     以 body data-* 与 URL 参数模拟 course.detail 服务端快照：
       ?bar=disabled → 名额已满禁用；?bar=fail → 提交失败反馈；?group=off → 隐藏「发起团课」
     端侧不推算、不提交状态值；防抖为前端单飞锁 + 800ms 节流，服务端幂等由云函数保证。
  ------------------------------------ */
  var bar = document.getElementById('courseActionBar');
  if (bar) {
    var btnEnroll = document.getElementById('btnEnroll');
    var btnGroup = document.getElementById('btnGroup');
    var disabledNotice = document.getElementById('barDisabledNotice');
    var LOCK_MS = 800, TIMEOUT_MS = 10000;
    var inFlight = false, lastClickAt = 0, timeoutTimer = null, activeBtn = null;
    var params = new URLSearchParams(location.search);

    if (params.get('bar') === 'disabled') {
      document.body.setAttribute('data-enroll-enabled', 'false');
      document.body.setAttribute('data-disable-reason', '名额已满，暂不可报名或发起团课（服务端快照）');
    }
    if (params.get('group') === 'off') document.body.setAttribute('data-group-enabled', 'false');
    applyServerFlags();

    function snapshot() {
      var b = document.body;
      var rem = parseInt(b.getAttribute('data-remaining'), 10);
      return {
        enrollEnabled: b.getAttribute('data-enroll-enabled') !== 'false',
        remaining: isNaN(rem) ? null : rem,
        reason: b.getAttribute('data-disable-reason') || '',
        fail: params.get('bar') === 'fail'
      };
    }
    function unavailable(s) {
      return !s.enrollEnabled || (s.remaining !== null && s.remaining <= 0);
    }
    function syncAvailability() {
      var s = snapshot();
      var blocked = inFlight || unavailable(s);
      [btnEnroll, btnGroup].forEach(function (btn) {
        if (!btn) return;
        btn.disabled = blocked;
        btn.setAttribute('aria-disabled', blocked ? 'true' : 'false');
      });
      if (disabledNotice) {
        if (unavailable(s)) {
          disabledNotice.textContent = s.reason || '当前课程暂不可报名或发起团课，请以课程状态为准。';
          disabledNotice.style.display = 'block';
        } else {
          disabledNotice.style.display = 'none';
        }
      }
    }
    function resetLoading() {
      clearTimeout(timeoutTimer);
      if (activeBtn) {
        activeBtn.classList.remove('is-loading');
        if (activeBtn.hasAttribute('data-label')) {
          activeBtn.textContent = activeBtn.getAttribute('data-label');
          activeBtn.removeAttribute('data-label');
        }
      }
      activeBtn = null;
      inFlight = false;
      syncAvailability();
    }
    function beginLoading(btn, phase) {
      activeBtn = btn;
      inFlight = true;
      lastClickAt = Date.now();
      clearTimeout(timeoutTimer);
      [btnEnroll, btnGroup].forEach(function (b) {
        if (b) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
      });
      if (!btn.hasAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
      btn.classList.add('is-loading');
      btn.textContent = phase === 'checking' ? '核验中…' : '提交中…';
      timeoutTimer = setTimeout(function () {
        resetLoading();
        showToast('请求超时，请刷新状态后重试');
      }, TIMEOUT_MS);
    }
    function submitAction(btn) {
      var s = snapshot();
      beginLoading(btn, 'loading');
      setTimeout(function () {
        if (s.fail) {
          resetLoading();
          showToast('提交失败：名额不足或课程状态已变更，请刷新状态后重试');
          return;
        }
        showToast(btn.getAttribute('data-toast') || '操作成功，正在跳转');
        // 跳转前保持锁定与禁用，避免连点触发二次跳转
        setTimeout(function () { window.location.href = btn.getAttribute('data-href'); }, 450);
      }, 650);
    }
    onBarActionCancel = function () { resetLoading(); };
    onBarActionReady = function (el) {
      if (!el || !el.hasAttribute('data-bar-action')) return false;
      submitAction(el);
      return true;
    };
    // 捕获阶段拦截，先于公共脚本的 data-identity-gate / data-href 委托，统一控制单飞锁与反馈
    document.addEventListener('click', function (e) {
      if (e.target && e.target.matches && e.target.matches('[data-reg-nickname]')) setKeyboardState(true);
      else if (bar.classList.contains('is-hidden')) setKeyboardState(false);
      var btn = e.target.closest('[data-bar-action]');
      if (!btn || !bar.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      if (bar.classList.contains('is-hidden')) return;
      var s = snapshot();
      if (unavailable(s)) {
        syncAvailability();
        showToast(s.reason || '当前课程暂不可报名或发起团课');
        return;
      }
      if (inFlight || Date.now() - lastClickAt < LOCK_MS) return; // 单飞锁 + 800ms 节流
      beginLoading(btn, 'checking');
      if (!AUTH_STATE.registered) {
        openQuickRegister(btn); // 未注册：一键注册成功后由 runGatedAction 自动恢复原动作
      } else {
        setTimeout(function () { submitAction(btn); }, 220);
      }
    }, true);

    // 键盘弹起：visualViewport 高度缩减 >120px 且输入聚焦时隐藏悬浮栏；桌面以昵称输入 focus 模拟
    var vv = window.visualViewport;
    var baseVvHeight = vv ? vv.height : 0;
    function setKeyboardState(open) {
      bar.classList.toggle('is-hidden', open);
      var mask = document.getElementById('quickRegisterModal');
      if (mask) mask.classList.toggle('kb-open', open);
    }
    if (vv) {
      vv.addEventListener('resize', function () {
        var el = document.activeElement;
        var focused = el && /^(INPUT|TEXTAREA)$/.test(el.tagName);
        setKeyboardState(baseVvHeight - vv.height > 120 && focused);
        if (vv.height > baseVvHeight) baseVvHeight = vv.height;
      });
    }
    function onInputFocus(e) {
      if (e.target && e.target.matches('[data-reg-nickname]')) setKeyboardState(true);
    }
    function onInputBlur(e) {
      if (e.target && e.target.matches('[data-reg-nickname]')) setKeyboardState(false);
    }
    document.addEventListener('focusin', onInputFocus);
    document.addEventListener('focus', onInputFocus, true);
    document.addEventListener('focusout', onInputBlur);
    document.addEventListener('blur', onInputBlur, true);
    window.addEventListener('pagehide', function () { resetLoading(); });
    syncAvailability();
  }

  /* ---------- V2.1 候选说明 ----------
     课程详情内规则语音播报（进入即播）不属于 V2.0 基线，按 DEC-1 / 需求文档 10.4.1 移出提审内容。
     相关实现代码与样式已从交付基线移除；不新增 FR/D/A/AC/DG 编号、音频素材检测范围与页面结构（D-11）。
     正文规则仍以 14px / --ink-2 完整披露、不折叠、不隐藏（D-12、Q-01）。
  ------------------------------------ */
})();
