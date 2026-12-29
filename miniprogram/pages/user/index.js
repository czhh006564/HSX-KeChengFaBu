const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
Page({
  data: { profile: null, registered: false, state: 'loading', editing: false, nickname: '' },
  onShow() { this.load(); },
  async load() {
    const res = await cloud.call(FN.user, 'user.getProfile', {});
    if (res.code === 'OK') this.setData({ profile: res.data, registered: true, nickname: res.data.nickname || '', state: 'default' });
    else if (res.code === 'NOT_FOUND') this.setData({ registered: false, state: 'default' });
    else this.setData({ state: 'error' });
  },
  onNickname(e) { this.setData({ nickname: e.detail.value }); },
  async onSave() {
    const res = await cloud.call(FN.user, 'user.updateProfile', { nickname: this.data.nickname });
    if (res.code === 'OK') { this.setData({ editing: false }); this.load(); } else cloud.showToast(res.message);
  },
  onEdit() { this.setData({ editing: true }); },
  goPrivacy() { wx.navigateTo({ url: ROUTES.privacy }); },
  goDelete() { wx.navigateTo({ url: ROUTES.userDelete }); },
  goOrderList() { wx.navigateTo({ url: ROUTES.orderList }); },
  goGroupRecords() { wx.navigateTo({ url: ROUTES.groupRecords }); },
  goService() { wx.navigateTo({ url: ROUTES.service }); }
});