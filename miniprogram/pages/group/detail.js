const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { createInflight } = require('../../utils/inflight');
const inflight = createInflight();
const NEUTRAL_TITLE = '课程团课详情';
Page({
  data: { groupId: '', group: null, state: 'loading', scene: '', codeFileId: '', payType: 'wechat', regVisible: false, modalOpen: false, regError: '' },
  async onLoad(options) {
    let groupId = options.id || options.groupId || '';
    if (options.scene) {
      const r = await cloud.call(FN.code, 'scene.resolve', { scene: options.scene });
      if (r.code === 'OK' && r.data && r.data.valid && r.data.bizType === 'group') groupId = r.data.bizId;
      else { this.setData({ state: 'empty' }); return; }
    }
    this.setData({ groupId });
    this.load();
    this.prepareShare();
  },
  onUnload() { inflight.release(); },
  async load() {
    const res = await cloud.call(FN.group, 'group.detail', { groupId: this.data.groupId });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    this.setData({ group: res.data, payType: res.data.snapshot.offlinePayEnabled ? this.data.payType : 'wechat', state: 'default' });
  },
  /** 短码由服务端生成，仅用于业务对象定位；禁止端侧拼装明文「用户 ID + 团 ID」（D-13） */
  async prepareShare() {
    const r = await cloud.call(FN.code, 'scene.create', { bizType: 'group', bizId: this.data.groupId, share: true });
    if (r.code !== 'OK') return;
    this.setData({ scene: r.data.scene });
    const code = await cloud.call(FN.code, 'code.get', { scene: r.data.scene, page: 'pages/code/landing' });
    if (code.code === 'OK') this.setData({ codeFileId: code.data.fileID });
  },
  /** 转发 / 朋友圈 / 群分享：固定中性文案，无计奖归因与助力话术（D-09、DG-08、IX-01/02） */
  onShareAppMessage() {
    return { title: NEUTRAL_TITLE, path: '/pages/code/landing?scene=' + this.data.scene, imageUrl: this.data.codeFileId || '' };
  },
  onShareTimeline() { return { title: NEUTRAL_TITLE, query: 'scene=' + this.data.scene }; },
  onJoin() {
    const snap = this.data.group && this.data.group.snapshot;
    if (!snap || !snap.joinEnabled) return;
    if (!inflight.acquire()) return;
    (async () => {
      try {
        const identity = await cloud.call(FN.user, 'user.identityCheck', {});
        if (identity.code !== 'OK') { cloud.showToast(identity.message); inflight.release(); return; }
        if (!identity.data.registered) { this.setData({ regVisible: true, modalOpen: true }); return; }
        await this.joinGroup();
      } catch (err) { inflight.release(); }
    })();
  },
  async joinGroup() {
    const key = 'IDK' + Date.now() + Math.random().toString(36).slice(2, 8);
    const res = await cloud.call(FN.order, 'order.joinGroup', {
      groupId: this.data.groupId, payType: this.data.payType, idempotencyKey: key, scene: this.data.scene
    });
    if (res.code !== 'OK') { cloud.showToast(res.message); inflight.release(); return; }
    if (res.data.payParams) {
      try { await wx.requestPayment(res.data.payParams); }
      catch (err) { cloud.showToast('支付已取消或超时'); inflight.release(); return; }
    }
    inflight.release();
    if (res.data.payDegraded) cloud.showToast('微信支付未开通，已转为线下缴费待机构确认');
    wx.redirectTo({ url: ROUTES.orderResult + '?orderNo=' + res.data.orderNo + '&offline=' + (res.data.offlinePending ? '1' : '0') });
  },
  async onRegSubmit(e) {
    const res = await cloud.call(FN.user, 'user.quickRegister', e.detail);
    if (res.code !== 'OK') { this.setData({ regError: res.message }); return; }
    this.setData({ regVisible: false, modalOpen: false, regError: '' });
    cloud.showToast('注册成功，正在继续原操作');
    await this.joinGroup();
  },
  onRegDeny() { this.setData({ regVisible: false, modalOpen: false, regError: '' }); inflight.release(); cloud.showToast('已取消授权，可继续浏览'); },
  onRegError(e) {
    const detail = e.detail || {};
    if (detail.clear) { this.setData({ regError: '' }); return; }
    this.setData({ regError: detail.message || '获取手机号失败，请重试' });
  },
  goRule() { wx.navigateTo({ url: ROUTES.rule + '?courseId=' + (this.data.group ? this.data.group.courseId : '') }); },
  goContent() { if (this.data.group && this.data.group.contentRoute) wx.navigateTo({ url: this.data.group.contentRoute }); }
});