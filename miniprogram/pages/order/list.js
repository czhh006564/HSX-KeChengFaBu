const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { fen2yuan } = require('../../utils/format');
const PAY_TEXT = ['待支付', '已支付', '已退款', '已关闭'];
function decorate(o) {
  return Object.assign({}, o, { amountText: fen2yuan(o.amount), payStatusText: PAY_TEXT[o.payStatus] || '处理中' });
}
Page({
  data: { list: [], cursor: '', hasMore: false, state: 'loading', filter: 'all' },
  onLoad() { this.load(); },
  async load() {
    this.setData({ state: 'loading' });
    const res = await cloud.call(FN.order, 'order.list', { limit: 20 });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    const list = ((res.data && res.data.list) || []).map(decorate);
    this.setData({ list, cursor: res.data.nextCursor, hasMore: res.data.hasMore, state: list.length ? 'default' : 'empty' });
  },
  onReachBottom() { if (this.data.hasMore) this.loadMore(); },
  async loadMore() {
    const res = await cloud.call(FN.order, 'order.list', { limit: 20, cursor: this.data.cursor });
    if (res.code === 'OK') this.setData({ list: this.data.list.concat((res.data.list || []).map(decorate)), cursor: res.data.nextCursor, hasMore: res.data.hasMore });
  },
  goDetail(e) { wx.navigateTo({ url: ROUTES.orderDetail + '?orderNo=' + e.currentTarget.dataset.no }); }
});