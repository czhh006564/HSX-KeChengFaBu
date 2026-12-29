const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { createInflight } = require('../../utils/inflight');
const inflight = createInflight();
Page({
  data: { courseId: '', action: 'enroll', payType: 'wechat', course: null, state: 'loading', idempotencyKey: '' },
  onLoad(options) {
    this.setData({ courseId: options.courseId || '', action: options.action || 'enroll', payType: options.payType || 'wechat' });
    this.load();
  },
  onUnload() { inflight.release(); },
  async load() {
    const res = await cloud.call(FN.course, 'course.detail', { courseId: this.data.courseId });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    this.setData({ course: res.data, state: 'default' });
  },
  async onSubmit() {
    if (!inflight.acquire()) return;
    try {
      const key = 'IDK' + Date.now() + Math.random().toString(36).slice(2, 8);
      this.setData({ idempotencyKey: key });
      // 金额与缴费方式由服务端快照驱动，端侧不算金额（D-01、FR-M2-01）
      const action = this.data.action === 'group' ? 'order.createGroup' : 'order.createEnroll';
      const res = await cloud.call(FN.order, action, { courseId: this.data.courseId, payType: this.data.payType, idempotencyKey: key });
      if (res.code !== 'OK') { cloud.showToast(res.message); return; }
      if (res.data.payParams) {
        try {
          await wx.requestPayment(res.data.payParams);
        } catch (err) { cloud.showToast('支付已取消或超时'); return; }
      }
      if (res.data.payDegraded) cloud.showToast('微信支付未开通，已转为线下缴费待机构确认');
      wx.redirectTo({ url: ROUTES.orderResult + '?orderNo=' + res.data.orderNo + '&offline=' + (res.data.offlinePending ? '1' : '0') });
    } finally { inflight.release(); }
  },
  goRule() { wx.navigateTo({ url: ROUTES.rule + '?courseId=' + this.data.courseId }); }
});