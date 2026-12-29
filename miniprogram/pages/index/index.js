const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
const { POPUP_INCLUDE_PAGES } = require('../../utils/constants');
Page({
  data: { courses: [], cursor: '', hasMore: false, state: 'loading', popupConfig: null, popupVisible: false, modalOpen: false },
  onLoad() { this.loadCourses(); },
  onShow() {
    const pages = getCurrentPages();
    const route = '/' + (pages.length ? pages[pages.length - 1].route : '');
    this.setData({ popupVisible: false, modalOpen: false });
    if (POPUP_INCLUDE_PAGES.includes(route)) this.loadPopup();
  },
  async loadCourses() {
    this.setData({ state: 'loading' });
    const res = await cloud.call(FN.course, 'course.list', { limit: 20 });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    const list = (res.data && res.data.list) || [];
    this.setData({ courses: list, cursor: (res.data && res.data.nextCursor) || '', hasMore: !!(res.data && res.data.hasMore), state: list.length ? 'default' : 'empty' });
  },
  onReachBottom() { if (this.data.hasMore) this.loadMore(); },
  async loadMore() {
    const res = await cloud.call(FN.course, 'course.list', { limit: 20, cursor: this.data.cursor });
    if (res.code !== 'OK') return;
    this.setData({ courses: this.data.courses.concat(res.data.list), cursor: res.data.nextCursor, hasMore: res.data.hasMore });
  },
  async loadPopup() {
    const res = await cloud.call(FN.course, 'course.popup', {});
    if (res.code !== 'OK' || !res.data) return;
    this.setData({ popupConfig: res.data, popupVisible: true, modalOpen: true });
  },
  onPopupClose() { this.setData({ popupVisible: false, modalOpen: false }); },
  onPopupClick(e) {
    this.setData({ popupVisible: false, modalOpen: false });
    if (e.detail && e.detail.courseId) wx.navigateTo({ url: ROUTES.courseDetail + '?id=' + e.detail.courseId });
  },
  onCardTap(e) { wx.navigateTo({ url: ROUTES.courseDetail + '?id=' + e.detail.courseId }); },
  goGroupList() { wx.navigateTo({ url: ROUTES.groupList }); },
  goRule() { wx.navigateTo({ url: ROUTES.rule }); },
  goService() { wx.navigateTo({ url: ROUTES.service }); }
});