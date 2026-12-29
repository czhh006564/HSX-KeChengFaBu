const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { createInflight } = require('../../utils/inflight');
const inflight = createInflight();
Page({
  data: { courseId: '', course: null, state: 'loading', payType: 'wechat', regVisible: false, modalOpen: false, pendingAction: '', keyboardOpen: false, regError: '' },
  onLoad(options) { this.setData({ courseId: options.id || options.courseId || '' }); this.load(); },
  onUnload() { inflight.release(); },
  onHide() { inflight.release(); },
  async load() {
    if (!this.data.courseId) { this.setData({ state: 'empty' }); return; }
    this.setData({ state: 'loading' });
    const res = await cloud.call(FN.course, 'course.detail', { courseId: this.data.courseId });
    if (res.code !== 'OK') { this.setData({ state: res.code === 'COURSE_OFFLINE' ? 'empty' : 'error' }); return; }
    this.setData({ course: res.data, payType: res.data.snapshot.offlinePayEnabled ? this.data.payType : 'wechat', state: 'default' });
  },
  choosePay(e) { this.setData({ payType: e.currentTarget.dataset.pay }); },
  /** 悬浮操作栏单飞（5.6、IX-14）：禁用态不调用任何云函数 */
  async onBarAction(e) {
    const action = e.currentTarget.dataset.action;
    const c = this.data.course;
    if (!c || !c.snapshot || !c.snapshot.enrollEnabled) return;
    if (action === 'group' && !c.snapshot.groupEnabled) return;
    if (!inflight.acquire()) return;
    try {
      const identity = await cloud.call(FN.user, 'user.identityCheck', {});
      if (identity.code !== 'OK') { cloud.showToast(identity.message); return; }
      if (!identity.data.registered) {
        this.setData({ regVisible: true, modalOpen: true, pendingAction: action });
        return; // 注册浮层打开时保持单飞锁，成功后恢复原动作
      }
      this.continueAction(action);
    } finally {
      if (!this.data.regVisible) inflight.release();
    }
  },
  continueAction(action) {
    const url = ROUTES.enrollConfirm + '?courseId=' + this.data.courseId + '&action=' + action + '&payType=' + this.data.payType;
    wx.navigateTo({ url });
    inflight.release();
  },
  async onRegSubmit(e) {
    const res = await cloud.call(FN.user, 'user.quickRegister', e.detail);
    if (res.code !== 'OK') {
      this.setData({ regError: res.message });
      return;
    }
    this.setData({ regVisible: false, modalOpen: false, regError: '' });
    cloud.showToast('注册成功，正在继续原操作');
    this.continueAction(this.data.pendingAction);
  },
  onRegDeny() { this.setData({ regVisible: false, modalOpen: false, regError: '' }); inflight.release(); cloud.showToast('已取消授权，可继续浏览'); },
  onRegError(e) {
    const detail = e.detail || {};
    if (detail.clear) { this.setData({ regError: '' }); return; }
    this.setData({ regError: detail.message || '获取手机号失败，请重试' });
  },
  goRule() { wx.navigateTo({ url: ROUTES.rule + '?courseId=' + this.data.courseId }); },
  goService() { wx.navigateTo({ url: ROUTES.service }); }
});