const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { countdown } = require('../../utils/format');
Page({
  data: { list: [], cursor: '', hasMore: false, state: 'loading' },
  onLoad() { this.load(); },
  onUnload() { if (this.timer) clearInterval(this.timer); },
  async load() {
    this.setData({ state: 'loading' });
    const res = await cloud.call(FN.group, 'group.publicList', { limit: 20 });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    const list = ((res.data && res.data.list) || []).map((g) => Object.assign({}, g, { countdownText: countdown(g.remainingSeconds) }));
    this.setData({ list, cursor: res.data.nextCursor, hasMore: res.data.hasMore, state: list.length ? 'default' : 'empty' });
    this.startCountdown();
  },
  /** 仅展示服务端返回的剩余秒数，不产生业务判定（D-01） */
  startCountdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      const list = this.data.list.map((g) => Object.assign({}, g, {
        remainingSeconds: Math.max(0, g.remainingSeconds - 1),
        countdownText: countdown(Math.max(0, g.remainingSeconds - 1))
      }));
      this.setData({ list });
    }, 1000);
  },
  onReachBottom() { if (this.data.hasMore) this.loadMore(); },
  async loadMore() {
    const res = await cloud.call(FN.group, 'group.publicList', { limit: 20, cursor: this.data.cursor });
    if (res.code === 'OK') {
      const more = (res.data.list || []).map((g) => Object.assign({}, g, { countdownText: countdown(g.remainingSeconds) }));
      this.setData({ list: this.data.list.concat(more), cursor: res.data.nextCursor, hasMore: res.data.hasMore });
    }
  },
  goDetail(e) { wx.navigateTo({ url: ROUTES.groupDetail + '?id=' + e.currentTarget.dataset.id }); }
});