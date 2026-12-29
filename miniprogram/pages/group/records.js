const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
Page({
  data: { tab: 'my', list: [], cursor: '', hasMore: false, state: 'loading' },
  onLoad() { this.load(); },
  switchTab(e) { this.setData({ tab: e.currentTarget.dataset.tab, cursor: '', list: [] }); this.load(); },
  async load() {
    this.setData({ state: 'loading' });
    const action = this.data.tab === 'records' ? 'group.records' : 'group.myList';
    const res = await cloud.call(FN.group, action, { limit: 20 });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    const list = (res.data && res.data.list) || [];
    this.setData({ list, cursor: res.data.nextCursor, hasMore: res.data.hasMore, state: list.length ? 'default' : 'empty' });
  },
  onReachBottom() { if (this.data.hasMore) this.loadMore(); },
  async loadMore() {
    const action = this.data.tab === 'records' ? 'group.records' : 'group.myList';
    const res = await cloud.call(FN.group, action, { limit: 20, cursor: this.data.cursor });
    if (res.code === 'OK') this.setData({ list: this.data.list.concat(res.data.list), cursor: res.data.nextCursor, hasMore: res.data.hasMore });
  },
  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: this.data.tab === 'records' ? (e.currentTarget.dataset.route || ROUTES.courseDetail) : ROUTES.groupDetail + '?id=' + id });
  },
  goGroupList() { wx.navigateTo({ url: ROUTES.groupList }); }
});