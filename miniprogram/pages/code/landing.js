/**
 * P-14 小程序码承载页（S1.5、表 5-1、FR-M7-01、D-13、Q-05、AC-F07）
 * 短码仅用于业务对象定位，不含计奖归因；scene.resolve 由服务端校验归属与访客可见范围。
 * 页面须在首个提审版本存在（S0.5）；四状态：默认 / 加载中 / 空状态 / 错误提示。
 */
const cloudUtil = require('../../utils/cloud');
const { FN, ROUTES } = require('../../utils/constants');

Page({
  data: {
    scene: '',
    state: 'loading',
    result: null,
    errorText: ''
  },

  onLoad(options) {
    const scene = options && options.scene ? String(options.scene) : '';
    this.setData({ scene });
    if (!scene) {
      this.setData({ state: 'empty' });
      return;
    }
    this.resolve(scene);
  },

  async resolve(scene) {
    this.setData({ state: 'loading' });
    const res = await cloudUtil.call(FN.code, 'scene.resolve', { scene });
    if (res.code === 'NOT_FOUND' || res.code === 'NO_PERMISSION' || res.code === 'INVALID_PARAM') {
      this.setData({ state: 'empty' });
      return;
    }
    if (res.code !== 'OK') {
      this.setData({ state: 'error', errorText: res.message });
      return;
    }
    if (!res.data || !res.data.valid) {
      this.setData({ state: 'empty' });
      return;
    }
    this.setData({ state: 'default', result: res.data });
    // 由服务端返回的 bizType 决定去向，客户端不拼装明文「用户 ID + 团 ID」
    const target = res.data.bizType === 'course' ? ROUTES.courseDetail : ROUTES.groupDetail;
    wx.redirectTo({ url: target + '?id=' + res.data.bizId });
  },

  goHome() {
    wx.redirectTo({ url: ROUTES.home });
  },

  onRetry() {
    if (this.data.scene) this.resolve(this.data.scene);
  }
});
