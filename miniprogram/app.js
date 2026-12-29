/**
 * 小程序入口（S1.1）
 * 仅初始化云开发；端侧零直连数据库，所有集合访问经 wx.cloud.callFunction（D-02、AC-T02）。
 */
const config = require('./config/index');
const logger = require('./utils/logger');
const cloud = require('./utils/cloud');

logger.install();

App({
  globalData: {
    guideVersion: config.guideVersion,
    // 交易前身份核验结果由服务端 user.identityCheck 返回，端侧不推算（D-18）
    identity: null
  },

  onLaunch() {
    console.log('[启动] 启航教育培训 onLaunch，云环境：' + config.cloudEnv + '，H5预览：' + cloud.IS_H5_PREVIEW);
    if (cloud.IS_H5_PREVIEW) {
      console.log('[启动] H5 预览使用本地演示数据，真实云函数请在微信开发者工具/真机验证');
      return;
    }
    if (!wx.cloud) {
      console.error('当前基础库不支持云开发，请使用 2.2.3 以上基础库');
      return;
    }
    if (config.cloudEnv === 'CLOUD_ENV_PLACEHOLDER') {
      console.error('云开发环境 ID 仍为占位值：请在 miniprogram/config/index.js 配置 cloudEnv 并部署 cloudfunctions/ 下的云函数，否则所有页面数据均会加载失败');
    }
    try {
      wx.cloud.init({
        env: config.cloudEnv,
        traceUser: true
      });
    } catch (err) {
      console.error('云开发初始化失败', err);
    }
  }
});
