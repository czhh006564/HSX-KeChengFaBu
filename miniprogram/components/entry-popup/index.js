/**
 * 首页进入弹窗（IX-09、D-16、D-17、DG-06、FR-M1-05）
 * 仅 P-01 挂载；配置来自 course.popup 服务端快照，禁止下发页面结构/跳转/触发时机/频次。
 * 点击直达绑定课程详情由已提审版本的固定逻辑承担，本组件不接受 jumpUrl 等字段。
 */
const FORBIDDEN_FIELDS = ['page', 'jumpUrl', 'triggerTiming', 'frequency', 'helperOpenid', 'reward', 'inviter'];

Component({
  properties: {
    config: { type: Object, value: null },
    visible: { type: Boolean, value: false }
  },
  data: { safeConfig: null },
  observers: {
    config(value) {
      if (!value || FORBIDDEN_FIELDS.some((k) => Object.prototype.hasOwnProperty.call(value, k))) {
        this.setData({ safeConfig: null });
        return;
      }
      // 仅透传内容数据字段与服务端价格/规则快照
      this.setData({
        safeConfig: {
          configId: value.configId,
          courseId: value.courseId,
          title: value.title,
          titleImage: value.titleImage,
          meta: value.meta,
          rule: value.rule,
          priceInt: value.priceInt,
          priceDec: value.priceDec,
          groupPrice: value.groupPrice,
          note: value.note
        }
      });
    }
  },
  methods: {
    onClose() { this.triggerEvent('popupclose', { configId: this.data.safeConfig && this.data.safeConfig.configId }); },
    onOpenCourse() {
      const cfg = this.data.safeConfig;
      if (!cfg || !cfg.courseId) return;
      // 展示/点击留痕由页面按 openid + popup + 时间窗写 risk_log（不纳入 D-14 限流）
      this.triggerEvent('popupclick', { configId: cfg.configId, courseId: cfg.courseId });
    },
    noop() {}
  }
});
