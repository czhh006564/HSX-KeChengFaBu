/**
 * 管理端 token 与角色中间件（S1.7、DG-05、Q-12、表 2-1/2-2、AC-T02）
 * Web SDK 匿名登录仅获得云函数调用资格；运营权限由本模块在云函数内校验 token 与角色。
 * token 结构：base64url({ account, role, exp }) + '.' + HMAC-SHA256(密文, MPS_ADMIN_TOKEN_KEY)
 */
const crypto = require('crypto');
const { AppError, CODES } = require('./errors');
const { maskAccount } = require('./mask');

const ROLES = { OPS: 'ops', ADMIN: 'admin' };
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

function tokenKey(env) {
  const secret = (env || process.env).MPS_ADMIN_TOKEN_KEY;
  if (!secret) throw new AppError(CODES.INTERNAL_ERROR, '缺少 MPS_ADMIN_TOKEN_KEY');
  return secret;
}

function sign(payload, env) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', tokenKey(env)).update(body).digest('hex');
  return body + '.' + sig;
}

function issueToken(account, role, env, now) {
  const ts = now || Date.now();
  const payload = { account, role, iat: ts, exp: ts + TOKEN_TTL_MS };
  return { token: sign(payload, env), exp: payload.exp, role, accountMasked: maskAccount(account) };
}

function verifyToken(token, env, now) {
  if (typeof token !== 'string' || !token.includes('.')) throw new AppError(CODES.NO_PERMISSION);
  const [body, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', tokenKey(env)).update(body).digest('hex');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new AppError(CODES.NO_PERMISSION);
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch (err) {
    throw new AppError(CODES.NO_PERMISSION);
  }
  if (!payload || !payload.role || !payload.exp || payload.exp < (now || Date.now())) {
    throw new AppError(CODES.NO_PERMISSION);
  }
  return payload;
}

function tokenFrom(event) {
  const e = event || {};
  return e.token || (e.payload && e.payload.token) || '';
}

/** 校验 token 与角色；管理端统一失败文案，不泄露账号枚举 */
function assertAdmin(event, allowedRoles, env, now) {
  const payload = verifyToken(tokenFrom(event), env, now);
  const roles = Array.isArray(allowedRoles) && allowedRoles.length ? allowedRoles : [ROLES.OPS, ROLES.ADMIN];
  if (!roles.includes(payload.role)) throw new AppError(CODES.NO_PERMISSION);
  return { account: payload.account, accountMasked: maskAccount(payload.account), role: payload.role };
}

/** 密码校验：op_admins 存 salt:scryptHash，不在仓库内保存任何真实凭据 */
function hashPassword(password, salt, env) {
  const pepper = tokenKey(env);
  return crypto.scryptSync(String(password || ''), salt + ':' + pepper, 32).toString('hex');
}

function verifyPassword(password, stored, env) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const actual = hashPassword(password, salt, env);
  const a = Buffer.from(actual);
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  ROLES, TOKEN_TTL_MS, tokenKey, sign, issueToken, verifyToken, tokenFrom,
  assertAdmin, hashPassword, verifyPassword
};
