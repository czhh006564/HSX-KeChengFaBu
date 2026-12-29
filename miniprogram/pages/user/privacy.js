const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
Page({
  data: { privacy: null, state: 'loading' },
  onLoad() { this.load(); },
  async load() {
    const res = await cloud.call(FN.user, 'user.getPrivacySetting', { guideVersion: 'v1.3' });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    this.setData({ privacy: res.data, state: 'default' });
  },
  async onAuthorize() {
    const items = ['phoneNumber', 'nickname', 'avatar', 'subscribeMessage'];
    const res = await cloud.call(FN.user, 'user.authorizePrivacy', { items, purposes: items.map(function (x) { return { item: x, purpose: '交易前身份核验与课程服务' }; }) });
    if (res.code === 'OK') { cloud.showToast('授权状态已更新'); this.load(); } else cloud.showToast(res.message);
  },
  goDelete() { wx.navigateTo({ url: ROUTES.userDelete }); }
});