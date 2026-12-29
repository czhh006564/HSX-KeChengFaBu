const cloud = require("../../utils/cloud");
const { FN, ROUTES } = require("../../utils/constants");
Page({
  data: { courseId: '', text: '', state: 'loading' },
  onLoad(options) { this.setData({ courseId: options.courseId || '' }); this.load(); },
  async load() {
    if (!this.data.courseId) { this.setData({ state: 'empty' }); return; }
    const res = await cloud.call(FN.course, 'course.rule', { courseId: this.data.courseId });
    if (res.code !== 'OK') { this.setData({ state: 'error' }); return; }
    this.setData({ text: res.data.text, state: 'default' });
  },
  goService() { wx.navigateTo({ url: ROUTES.service }); }
});