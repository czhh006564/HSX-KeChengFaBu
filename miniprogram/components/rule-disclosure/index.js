/**
 * 规则披露块（D-12、Q-01、A-06）：14px / --ink-2，与正文一致，不折叠、不隐藏。
 * 内容均取服务端 course.rule / course.detail 快照，端侧不推算金额、人数与时间（D-01）。
 */
Component({
  properties: {
    items: { type: Array, value: [] },
    text: { type: String, value: '' }
  },
  data: {},
  methods: {}
});
