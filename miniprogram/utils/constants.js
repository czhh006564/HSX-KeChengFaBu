/**
 * 端侧常量（S1.1）：与 prototypes/js/common.js 的 TAB_ITEMS、表 5-1 路由对齐。
 * 金额、人数、时间、状态一律取服务端返回值，端侧不推算（D-01）。
 */
const ROUTES = {
  home: '/pages/index/index',
  courseDetail: '/pages/course/detail',
  rule: '/pages/rule/disclosure',
  enrollConfirm: '/pages/enroll/confirm',
  orderResult: '/pages/order/result',
  orderList: '/pages/order/list',
  orderDetail: '/pages/order/detail',
  groupDetail: '/pages/group/detail',
  groupRecords: '/pages/group/records',
  groupList: '/pages/group/list',
  user: '/pages/user/index',
  privacy: '/pages/user/privacy',
  userDelete: '/pages/user/delete',
  service: '/pages/service/index',
  codeLanding: '/pages/code/landing'
};

// Q-02：三 Tab 自定义悬浮底栏，「参团」直达 P-15
const TAB_ITEMS = [
  { key: 'home', label: '首页', ico: '🏠', route: ROUTES.home },
  { key: 'group', label: '参团', ico: '👥', route: ROUTES.groupList },
  { key: 'me', label: '我的', ico: '👤', route: ROUTES.user }
];

// IX-09、DG-06：客户端仅进入首页 P-01 时弹出
const POPUP_INCLUDE_PAGES = [ROUTES.home];

// FN 名称与表 7-2 接口编号口径一致
const FN = {
  user: 'fn_user',
  course: 'fn_course',
  order: 'fn_order',
  group: 'fn_group',
  notify: 'fn_notify',
  content: 'fn_content',
  admin: 'fn_admin',
  timer: 'fn_timer',
  code: 'fn_code'
};

module.exports = { ROUTES, TAB_ITEMS, POPUP_INCLUDE_PAGES, FN };
