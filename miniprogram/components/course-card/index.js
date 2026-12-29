/**
 * 课程卡片（FR-M1-02、IX-14）：列表仅返回并展示 titleImage（标题图）。
 * 金额与状态取服务端 course.list 快照，端侧不推算（D-01、Q-19）。
 */
const { fen2yuan } = require('../../utils/format');

Component({
  properties: {
    courseId: { type: String, value: '' },
    title: { type: String, value: '' },
    titleImage: { type: String, value: '' },
    enrollPrice: { type: Number, value: 0 },
    groupPrice: { type: Number, value: 0 },
    groupEnabled: { type: Boolean, value: false },
    statusText: { type: String, value: '' }
  },
  data: { enrollPriceText: '0.00', groupPriceText: '0.00' },
  observers: {
    'enrollPrice, groupPrice'(enrollPrice, groupPrice) {
      this.setData({ enrollPriceText: fen2yuan(enrollPrice), groupPriceText: fen2yuan(groupPrice) });
    }
  },
  methods: {
    onTap() {
      this.triggerEvent('tapcard', { courseId: this.data.courseId });
    }
  }
});
