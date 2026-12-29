const { ROUTES } = require('../../utils/constants');
Page({
  data: { serviceHours: '09:00–21:00', inService: false },
  onLoad() {
    const h = new Date().getHours();
    this.setData({ inService: h >= 9 && h < 21 });
  },
  noop() {},
  goBack() { wx.navigateBack({ delta: 1 }); },
  goHome() { wx.redirectTo({ url: ROUTES.home }); }
});