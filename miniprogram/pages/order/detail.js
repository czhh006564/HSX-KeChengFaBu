const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { fen2yuan } = require('../../utils/format');
const { createInflight } = require('../../utils/inflight');
const inflight = createInflight();
const PAY_TEXT = ['待支付', '已支付', '已退款', '已关闭'];
Page({
  data: { orderNo: '', order: null, enrollment: null, refund: null, state: 'loading' },
  onUnload() { inflight.release(); },
  onLoad(options) { this.setData({ orderNo: options.orderNo || '' }); this.load(); },
  async load() {
    const res = await cloud.call(FN.order, 'order.detail', { orderNo: this.data.orderNo });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    const order = Object.assign({}, res.data.order, {
      amountText: fen2yuan(res.data.order.amount),
      payStatusText: PAY_TEXT[res.data.order.payStatus] || '处理中'
    });
    this.setData({ order, enrollment: res.data.enrollment, refund: res.data.refund, state: 'default' });
  },
  async onRefund() {
    if (!inflight.acquire()) return;
    try {
      const res = await cloud.call(FN.order, 'order.refund', { orderNo: this.data.orderNo, idempotencyKey: 'IDK' + Date.now() + this.data.orderNo.slice(-6) });
      if (res.code === 'OK') {
        cloud.showToast(res.data && res.data.canceled ? '订单已取消' : '退款申请已提交');
        this.load();
      } else cloud.showToast(res.message);
    } finally { inflight.release(); }
  },
  goService() { wx.navigateTo({ url: ROUTES.service }); }
});