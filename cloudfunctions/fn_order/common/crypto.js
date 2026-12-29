/**
 * 手机号信封加密与摘要（S1.3、6.5、Q-17、A-10、AC-T09）
 * phoneEnc：AES-256-GCM，密钥由云函数环境变量 MPS_PHONE_ENC_KEY（32 字节 base64）管理；
 * 密钥可由 KMS 下发，缺失时直接失败而不降级；密文格式 base64(iv | tag | ciphertext)。
 * phoneHash：HMAC-SHA256(phone, MPS_PHONE_HASH_KEY)，仅用于去重与冲突校验，唯一索引。
 */
const crypto = require('crypto');
const { AppError, CODES } = require('./errors');
const { maskPhone } = require('./mask');

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

function keyOf(env, name) {
  const source = env || process.env;
  const raw = source[name];
  if (!raw) throw new AppError(CODES.INTERNAL_ERROR, '缺少密钥环境变量 ' + name);
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new AppError(CODES.INTERNAL_ERROR, name + ' 需为 32 字节 base64');
  return key;
}

function encryptPhone(phone, env) {
  const s = String(phone || '');
  if (!/^\d{7,20}$/.test(s)) throw new AppError(CODES.INVALID_PARAM, '手机号格式不合法');
  const key = keyOf(env, 'MPS_PHONE_ENC_KEY');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(s, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

function decryptPhone(phoneEnc, env) {
  const key = keyOf(env, 'MPS_PHONE_ENC_KEY');
  const buf = Buffer.from(String(phoneEnc || ''), 'base64');
  if (buf.length <= IV_BYTES + 16) throw new AppError(CODES.INVALID_PARAM, '密文长度不合法');
  const iv = buf.subarray(0, IV_BYTES);
  const tag = buf.subarray(IV_BYTES, IV_BYTES + 16);
  const body = buf.subarray(IV_BYTES + 16);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

function phoneHash(phone, env) {
  const s = String(phone || '');
  const source = env || process.env;
  const secret = source.MPS_PHONE_HASH_KEY;
  if (!secret) throw new AppError(CODES.INTERNAL_ERROR, '缺少密钥环境变量 MPS_PHONE_HASH_KEY');
  return crypto.createHmac('sha256', secret).update(s, 'utf8').digest('hex');
}

/** 一键注册落库字段：不存明文（表 6-2、Q-17） */
function phoneFields(phone, env) {
  return {
    phoneEnc: encryptPhone(phone, env),
    phoneMasked: maskPhone(phone),
    phoneHash: phoneHash(phone, env)
  };
}

module.exports = { ALGORITHM, IV_BYTES, keyOf, encryptPhone, decryptPhone, phoneHash, phoneFields };
