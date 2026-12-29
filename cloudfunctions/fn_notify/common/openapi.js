/**
 * 微信云调用实例构造（云函数 V2 / PG 环境适配）
 * V2 环境的云调用（cloud.openapi.*）只识别账号级腾讯云 AK/SK，
 * 环境级 CLOUDBASE_APIKEY 仅用于数据库、云存储与云函数调用。
 * 未配置 AK/SK 时回退默认实例，保持云函数 V1 环境兼容。
 */
function createOpenapi(cloud, env) {
  const vars = env || process.env;
  const secretId = vars.TCB_SECRET_ID;
  const secretKey = vars.TCB_SECRET_KEY;
  if (secretId && secretKey && typeof cloud.createNewInstance === 'function') {
    return cloud.createNewInstance({
      env: cloud.DYNAMIC_CURRENT_ENV,
      secretId,
      secretKey
    });
  }
  return cloud;
}

module.exports = { createOpenapi };
