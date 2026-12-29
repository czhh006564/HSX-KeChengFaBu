const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
Page({
  data: { confirmed: false, state: 'default', done: false },
  onCheck(e) { this.setData({ confirmed: e.detail.value.length > 0 }); },
  async onDelete() {
    if (!this.data.confirmed) return;
    const res = await cloud.call(FN.user, 'user.delete', { confirm: 'CONFIRM_DELETE' });
    if (res.code === 'OK') { this.setData({ done: true }); return; }
    cloud.showToast(res.message);
  },
  goHome() { wx.redirectTo({ url: ROUTES.home }); }
});