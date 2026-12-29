/**
 * H5 预览本地演示数据（仅 IDE 小程序卡片预览使用）
 * 微信 H5 预览不支持 wx.cloud 云函数，故在检测到浏览器环境时由本模块返回
 * 与 cloudfunctions/ 同结构的演示数据；真机与微信开发者工具仍走真实云函数。
 * 数据保存在内存中，支持报名、开团、参团、退款、资料与隐私设置的完整交互。
 */
const { fen2yuan, yuanParts, countdown } = require('./format');

const DAY = 24 * 3600 * 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

function ruleText(c) {
  return [
    '报名价（原价）¥' + fen2yuan(c.enrollPrice) + '；团购价（团课价）¥' + fen2yuan(c.groupPrice) + '。',
    '成团人数 ' + c.groupSize + ' 人（含团长），有效时长 ' + c.durationHours + ' 小时。',
    '团长与团员各自按团课价支付；成团即开课并生成团课记录，到期未成团逐笔原路退款。',
    '线下缴费以机构确认收款为准，确认时限 48 小时；售后与投诉请通过客服与帮助中心提交。'
  ].join('\n');
}

const COURSES = [
  {
    _id: 'C2026001', title: '少儿编程启蒙班 · 春季', category: '少儿编程',
    enrollPrice: 128000, groupPrice: 98000, groupEnabled: true,
    groupSize: 2, durationHours: 48, remaining: 30,
    publicJoinEnabled: true, offlinePayEnabled: true,
    titleImage: '', images: [],
    schedule: '每周六 09:30–11:00，共 8 次课（含 2 次作品展示）',
    introduction: '面向 7–12 岁学员，通过图形化编程掌握顺序、循环与条件判断，完成 4 个可运行的小游戏作品。',
    startTime: iso(now - DAY), endTime: iso(now + 90 * DAY),
    publishedAt: iso(now - DAY), createdAt: iso(now - 2 * DAY)
  },
  {
    _id: 'C2026002', title: '英语口语进阶小班', category: '英语口语',
    enrollPrice: 158000, groupPrice: 118000, groupEnabled: true,
    groupSize: 3, durationHours: 72, remaining: 18,
    publicJoinEnabled: true, offlinePayEnabled: false,
    titleImage: '', images: [],
    schedule: '每周日 14:00–15:30，共 10 次课，4–6 人小班互动',
    introduction: '围绕日常场景对话与主题演讲，纠正发音并积累高频表达，配套课后语音打卡反馈。',
    startTime: iso(now - DAY), endTime: iso(now + 90 * DAY),
    publishedAt: iso(now - 3 * DAY), createdAt: iso(now - 4 * DAY)
  },
  {
    _id: 'C2026003', title: '数学思维训练营', category: '数学思维',
    enrollPrice: 99000, groupPrice: 79000, groupEnabled: false,
    groupSize: 2, durationHours: 48, remaining: 25,
    publicJoinEnabled: false, offlinePayEnabled: true,
    titleImage: '', images: [],
    schedule: '每周五 18:30–20:00，共 6 次课',
    introduction: '以生活问题为线索训练逻辑推理、枚举与画图策略，夯实校内同步知识并拓展思维深度。',
    startTime: iso(now - DAY), endTime: iso(now + 90 * DAY),
    publishedAt: iso(now - 5 * DAY), createdAt: iso(now - 6 * DAY)
  }
];

const GROUPS = [
  {
    _id: 'G2026001', courseId: 'C2026001', currentSize: 1, groupSize: 2,
    groupPrice: 98000, enrollPrice: 128000, durationHours: 48,
    publicJoinEnabled: true, status: 0, leaderMasked: '张**',
    expireAt: iso(now + 36 * 3600 * 1000), createdAt: iso(now - 6 * 3600 * 1000)
  },
  {
    _id: 'G2026002', courseId: 'C2026002', currentSize: 1, groupSize: 3,
    groupPrice: 118000, enrollPrice: 158000, durationHours: 72,
    publicJoinEnabled: true, status: 0, leaderMasked: '李**',
    expireAt: iso(now + 52 * 3600 * 1000), createdAt: iso(now - 4 * 3600 * 1000)
  }
];

const state = {
  registered: true,
  profile: { nickname: '体验学员', avatar: '', phoneMasked: '138****8888' },
  privacy: { guideVersion: 'v1.3', authorized: true, purposes: [] },
  orders: [{
    _id: 'O_DEMO_1', orderNo: 'BM202612260001', orderType: 'enroll',
    courseId: 'C2026001', amount: 128000, payStatus: 1, payType: 'wechat',
    idempotencyKey: 'DEMO', createdAt: iso(now - 2 * 3600 * 1000)
  }],
  enrollments: [{
    _id: 'E_DEMO_1', orderNo: 'BM202612260001', courseId: 'C2026001', status: 1,
    createdAt: iso(now - 2 * 3600 * 1000)
  }],
  refunds: [],
  groupRecords: [],
  scenes: {},
  seq: 2
};

function ok(data) { return { code: 'OK', message: '', data: data === undefined ? null : data }; }
function fail(code) { return { code, message: '', data: null }; }

function pageByCursor(list, cursor, limit) {
  const start = Math.max(0, Number(cursor) || 0);
  const size = Math.max(1, Math.min(Number(limit) || 20, 100));
  const slice = list.slice(start, start + size);
  const next = start + slice.length;
  return { list: slice, nextCursor: next < list.length ? String(next) : '', hasMore: next < list.length };
}

function courseSnapshot(c) {
  return {
    enrollEnabled: true,
    disableReason: '',
    remaining: c.remaining,
    groupEnabled: !!c.groupEnabled,
    offlinePayEnabled: !!c.offlinePayEnabled,
    publicJoinEnabled: !!c.publicJoinEnabled,
    enrollPrice: c.enrollPrice,
    groupPrice: c.groupPrice,
    groupSize: c.groupSize,
    durationHours: c.durationHours,
    endTime: c.endTime,
    serverNow: iso(Date.now())
  };
}

function groupSnapshot(g) {
  const c = COURSES.find((x) => x._id === g.courseId);
  const seconds = Math.max(0, Math.floor((new Date(g.expireAt).getTime() - Date.now()) / 1000));
  const openable = g.status === 0 && seconds > 0;
  return {
    status: g.status,
    remainingSeconds: seconds,
    currentSize: g.currentSize,
    groupSize: g.groupSize,
    groupPrice: g.groupPrice,
    enrollPrice: g.enrollPrice,
    durationHours: g.durationHours,
    publicJoinEnabled: !!g.publicJoinEnabled,
    offlinePayEnabled: !!(c && c.offlinePayEnabled),
    isMember: false,
    isLeader: false,
    joinEnabled: !!(openable && g.currentSize < g.groupSize),
    disableReason: openable ? '' : '团已结束或课程已下架',
    serverNow: iso(Date.now())
  };
}

function nextOrderNo(prefix) {
  const d = new Date();
  const stamp = '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  return prefix + stamp + String(state.seq++).padStart(4, '0');
}

function addOrder(courseId, amount, orderType, payType, groupId) {
  const orderNo = nextOrderNo(orderType === 'group' ? 'TG' : 'BM');
  const order = {
    _id: 'O_' + orderNo, orderNo, orderType, courseId,
    amount, payStatus: 1, payType,
    groupId: groupId || '', createdAt: iso(Date.now())
  };
  state.orders.unshift(order);
  if (orderType !== 'group') {
    state.enrollments.unshift({ _id: 'E_' + orderNo, orderNo, courseId, status: 1, createdAt: order.createdAt });
  }
  return order;
}

function publicGroup(g) {
  const seconds = Math.max(0, Math.floor((new Date(g.expireAt).getTime() - Date.now()) / 1000));
  return {
    groupId: g._id, courseId: g.courseId, currentSize: g.currentSize,
    groupSize: g.groupSize, groupPrice: g.groupPrice, expireAt: g.expireAt,
    remainingSeconds: seconds, countdownText: countdown(seconds), leaderMasked: g.leaderMasked
  };
}

const ACTIONS = {
  'course.list': (e) => ok(pageByCursor(COURSES, e.cursor, e.limit)),
  'course.detail': (e) => {
    const c = COURSES.find((x) => x._id === e.courseId);
    if (!c) return fail('COURSE_OFFLINE');
    const parts = yuanParts(c.enrollPrice);
    const gparts = yuanParts(c.groupPrice);
    return ok({
      courseId: c._id, title: c.title, titleImage: c.titleImage, images: c.images,
      category: c.category, enrollPrice: c.enrollPrice, enrollPriceText: fen2yuan(c.enrollPrice),
      groupPrice: c.groupPrice, groupPriceText: fen2yuan(c.groupPrice),
      priceInt: parts.int, priceDec: parts.dec, groupPriceInt: gparts.int,
      groupEnabled: !!c.groupEnabled, remaining: c.remaining,
      schedule: c.schedule, introduction: c.introduction,
      startTime: c.startTime, endTime: c.endTime, rule: ruleText(c),
      offlinePayEnabled: !!c.offlinePayEnabled, publicJoinEnabled: !!c.publicJoinEnabled,
      snapshot: courseSnapshot(c)
    });
  },
  'course.rule': (e) => {
    const c = COURSES.find((x) => x._id === e.courseId);
    return c ? ok({ courseId: e.courseId, text: ruleText(c), serviceRoute: '/pages/service/index' }) : fail('NOT_FOUND');
  },
  'course.popup': () => {
    const c = COURSES[0];
    const price = yuanParts(c.enrollPrice);
    return ok({
      configId: 'POPUP_DEMO_1', courseId: c._id, title: c.title,
      titleImage: '', meta: '限时团购 · 2 人成团', rule: ruleText(c),
      note: '演示预览数据（真实数据以云函数 course.popup 为准）',
      priceInt: price.int, priceDec: price.dec,
      groupPrice: fen2yuan(c.groupPrice), enrollPrice: c.enrollPrice,
      groupSize: c.groupSize, durationHours: c.durationHours
    });
  },

  'user.identityCheck': () => ok({
    registered: state.registered, profile: state.profile,
    guideVersion: 'v1.3', privacyAuthorized: state.privacy.authorized
  }),
  'user.quickRegister': (e) => {
    state.registered = true;
    state.profile.nickname = e.nickname || '体验学员';
    return ok({ registered: true, phoneMasked: '138****8888', guideVersion: 'v1.3' });
  },
  'user.getProfile': () => state.registered ? ok(state.profile) : fail('NOT_FOUND'),
  'user.updateProfile': (e) => {
    if (!state.registered) return fail('NOT_FOUND');
    state.profile.nickname = e.nickname || state.profile.nickname;
    return ok(state.profile);
  },
  'user.getPrivacySetting': () => ok(state.privacy),
  'user.authorizePrivacy': () => {
    state.privacy.authorized = true;
    state.privacy.guideVersion = 'v1.3';
    return ok({ authorized: true, guideVersion: 'v1.3' });
  },
  'user.delete': () => {
    const pending = state.orders.some((o) => o.payStatus === 0 || o.payStatus === 1);
    if (pending) return fail('DELETE_BLOCKED');
    state.registered = false;
    state.privacy.authorized = false;
    return ok({ deleted: true, scope: '用户资料、隐私授权、订阅与通知记录', progressQueryable: true });
  },

  'order.createEnroll': (e) => {
    const c = COURSES.find((x) => x._id === e.courseId);
    if (!c) return fail('NOT_FOUND');
    const o = addOrder(c._id, c.enrollPrice, 'enroll', e.payType, '');
    return ok({ orderNo: o.orderNo, amount: o.amount, payStatus: o.payStatus, payType: o.payType, offlinePending: e.payType === 'offline' });
  },
  'order.createGroup': (e) => {
    const c = COURSES.find((x) => x._id === e.courseId);
    if (!c || !c.groupEnabled) return fail('INVALID_PARAM');
    const g = {
      _id: 'G' + String(state.seq).padStart(6, '0'), courseId: c._id,
      currentSize: 1, groupSize: c.groupSize, groupPrice: c.groupPrice,
      enrollPrice: c.enrollPrice, durationHours: c.durationHours,
      publicJoinEnabled: c.publicJoinEnabled, status: 0, leaderMasked: '张**',
      expireAt: iso(Date.now() + c.durationHours * 3600 * 1000), createdAt: iso(Date.now())
    };
    GROUPS.unshift(g);
    const o = addOrder(c._id, c.groupPrice, 'group', e.payType, g._id);
    return ok({ orderNo: o.orderNo, groupId: g._id, amount: o.amount, payStatus: o.payStatus, payType: o.payType });
  },
  'order.joinGroup': (e) => {
    const g = GROUPS.find((x) => x._id === e.groupId);
    if (!g) return fail('NOT_FOUND');
    if (g.status !== 0 || g.currentSize >= g.groupSize) return fail('GROUP_EXPIRED');
    g.currentSize += 1;
    const o = addOrder(g.courseId, g.groupPrice, 'group', e.payType, g._id);
    return ok({ orderNo: o.orderNo, groupId: g._id, amount: o.amount, payStatus: o.payStatus, payType: o.payType });
  },
  'order.list': (e) => ok(pageByCursor(state.orders, e.cursor, e.limit)),
  'order.detail': (e) => {
    const order = state.orders.find((x) => x.orderNo === e.orderNo);
    if (!order) return fail('NOT_FOUND');
    return ok({
      order,
      enrollment: state.enrollments.find((x) => x.orderNo === e.orderNo) || null,
      refund: state.refunds.find((x) => x.orderNo === e.orderNo) || null,
      serviceRoute: '/pages/service/index'
    });
  },
  'order.refund': (e) => {
    const order = state.orders.find((x) => x.orderNo === e.orderNo);
    if (!order) return fail('NOT_FOUND');
    const exists = state.refunds.find((x) => x.orderNo === e.orderNo);
    if (exists) return ok({ refundNo: exists.refundNo, repeated: true });
    const refundNo = nextOrderNo('RF');
    order.payStatus = 2;
    const refund = { refundNo, orderNo: order.orderNo, amount: order.amount, status: 0, createdAt: iso(Date.now()) };
    state.refunds.push(refund);
    return ok({ refundNo, amount: order.amount, status: 0 });
  },

  'group.publicList': (e) => {
    const list = GROUPS.filter((g) => g.status === 0 && g.publicJoinEnabled && new Date(g.expireAt).getTime() > Date.now())
      .map(publicGroup);
    return ok(pageByCursor(list, e.cursor, e.limit));
  },
  'group.detail': (e) => {
    const g = GROUPS.find((x) => x._id === e.groupId);
    if (!g) return fail('NOT_FOUND');
    const c = COURSES.find((x) => x._id === g.courseId);
    return ok({
      groupId: g._id, courseId: g.courseId, title: c ? c.title : '', titleImage: '',
      members: ['张**'], memberTotal: 1, memberExtraText: '',
      schedule: c ? c.schedule : '', introduction: c ? c.introduction : '',
      contentRoute: c ? '/pages/course/detail?courseId=' + c._id : '',
      snapshot: groupSnapshot(g)
    });
  },
  'group.myList': (e) => ok(pageByCursor(GROUPS.map((g) => Object.assign({ _id: g._id }, publicGroup(g))), e.cursor, e.limit)),
  'group.records': (e) => ok(pageByCursor(state.groupRecords, e.cursor, e.limit)),

  'scene.create': (e) => {
    const scene = Math.random().toString(36).slice(2, 10).toUpperCase() + Date.now().toString(36).slice(-8).toUpperCase();
    state.scenes[scene] = { bizType: e.bizType, bizId: e.bizId, expireAt: iso(Date.now() + 30 * DAY) };
    return ok({ scene, expireAt: state.scenes[scene].expireAt });
  },
  'scene.resolve': (e) => {
    const doc = state.scenes[e.scene];
    return doc ? ok({ valid: true, bizType: doc.bizType, bizId: doc.bizId, status: 0 }) : ok({ valid: false, reason: 'NOT_FOUND' });
  },
  'code.get': (e) => ok({ fileID: '', scene: e.scene, page: e.page }),
  'notify.subscribe': () => ok({ subscribed: true })
};

function call(name, action, body) {
  const handler = ACTIONS[action];
  console.log('[预览Mock] ' + name + '.' + action + ' → ' + (handler ? '演示数据' : '未实现'));
  return Promise.resolve(handler ? handler(body || {}) : fail('ACTION_NOT_IMPLEMENTED'));
}

module.exports = { call, isMockAction: (action) => !!ACTIONS[action] };
