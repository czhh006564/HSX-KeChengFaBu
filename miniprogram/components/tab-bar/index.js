/**
 * 自定义三 Tab 悬浮底栏（Q-02、IX-14、实施原则 5）
 * 与 prototypes/js/common.js 的 TAB_ITEMS 注入契约一致；不使用原生 app.json tabBar。
 * 键盘弹起隐藏、模态浮层出现时不可点击，内容区由页面 .screen 内部滚动。
 */
const { TAB_ITEMS } = require('../../utils/constants');

Component({
  properties: {
    active: { type: String, value: '' },
    keyboardOpen: { type: Boolean, value: false },
    modalOpen: { type: Boolean, value: false }
  },
  data: { items: TAB_ITEMS },
  methods: {
    onTap(e) {
      // 模态出现时不可点击（IX-14）
      if (this.data.modalOpen || this.data.keyboardOpen) return;
      const route = e.currentTarget.dataset.route;
      if (!route || route === '/pages/' + this.data.active) return;
      wx.redirectTo({ url: route });
    }
  }
});
