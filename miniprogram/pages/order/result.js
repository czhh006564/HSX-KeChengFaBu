const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { createInflight } = require('../../utils/inflight');
const config = require('../../config/index');
const inflight = createInflight();
Page({
  data: { orderNo: '', offline: false, subscribed: false },
  onLoad(options) {
    this.setData({ orderNo: options.orderNo || '', offline: options.offline === '1' });
    // IX-05 / S-11：支付完成自动尝试订阅；拒绝授权不阻断流程
    this.subscribeOnResult(true);
  },
  async subscribeOnResult(silent) {
    const tmplId = config.templateIds.groupFormed;
    if (!tmplId || /PLACEHOLDER/i.test(tmplId)) {
      if (!silent) cloud.showToast('订阅消息模板尚未配置，暂无法开启提醒');
      return;
    }
    if (!inflight.acquire()) return;
    try {
      const res = await wx.requestSubscribeMessage({ tmplIds: [tmplId] });
      if (res && res[tmplId] === 'accept') {
        await cloud.call(FN.notify, 'notify.subscribe', { templateId: tmplId });
        this.setData({ subscribed: true });
        if (!silent) cloud.showToast('已开启开课提醒');
      } else if (!silent) {
        cloud.showToast('未同意订阅，可稍后再次开启');
      }
    } catch (err) {
      if (!silent) cloud.showToast('开启提醒失败，请稍后再试');
    } finally {
      inflight.release();
    }
  },
  onEnableReminder() { this.subscribeOnResult(false); },
  goOrderList() { wx.redirectTo({ url: ROUTES.orderList }); },
  goHome() { wx.redirectTo({ url: ROUTES.home }); }
});
