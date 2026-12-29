/**
 * 一键注册浮层（IX-11、D-10、D-18、FR-M4-04、DG-07）
 * 仅由用户主动交易动作触发；phoneCode 一次性使用不缓存；成功后由页面恢复原动作。
 * 微信手机号授权失败/拒绝/未开通时，切换为手动填写手机号，后续沿用同一注册事务。
 * 服务端 user.quickRegister 解密 phoneCode 或校验手动手机号并信封加密，端侧不落明文。
 */
const config = require('../../config/index');

const PHONE_RE = /^1[3-9]\d{9}$/;

Component({
  properties: {
    visible: { type: Boolean, value: false },
    errorText: { type: String, value: '' }
  },
  data: {
    nickname: '', phoneAuthorized: false, phoneCode: '',
    manualMode: false, manualPhone: '', manualTip: '', localError: '', canSubmit: false,
    guideVersion: config.guideVersion
  },
  methods: {
    _syncCanSubmit() {
      const d = this.data;
      const phoneReady = d.manualMode ? PHONE_RE.test(String(d.manualPhone || '').trim()) : !!d.phoneCode;
      const nickname = String(d.nickname || '').trim();
      this.setData({ canSubmit: phoneReady && !!nickname && nickname.length <= 32 });
    },
    onGetPhone(e) {
      const detail = e.detail || {};
      const code = detail.code;
      if (code) {
        // phoneCode 仅在本次提交内存留，不落 storage（Q-17）
        this.setData({ phoneAuthorized: true, phoneCode: code, manualMode: false, manualTip: '', localError: '' });
        this.triggerEvent('regerror', { message: '', clear: true });
        this._syncCanSubmit();
        return;
      }
      const errMsg = String(detail.errMsg || '');
      console.warn('[quick-register] getPhoneNumber 未返回 code，切换手动填写:', errMsg);
      let tip = '微信授权未成功，请手动填写手机号后继续';
      if (/user deny|deny|取消/i.test(errMsg)) {
        tip = '已取消微信手机号授权，可手动填写手机号后继续';
      } else if (/no permission|权限|unauthorised|unauthorized/i.test(errMsg)) {
        tip = '当前未开通「获取手机号」能力，请手动填写手机号后继续';
      } else if (/privacy|隐私/i.test(errMsg)) {
        tip = '需先同意《用户隐私保护指引》，也可手动填写手机号后继续';
      }
      this.setData({ phoneAuthorized: false, phoneCode: '', manualMode: true, manualTip: tip, localError: '' });
      this._syncCanSubmit();
    },
    onUseManual() {
      this.setData({
        manualMode: true, phoneAuthorized: false, phoneCode: '',
        manualTip: '请手动填写手机号完成身份核验', localError: ''
      });
      this._syncCanSubmit();
    },
    onManualPhone(e) {
      this.setData({ manualPhone: e.detail && e.detail.value ? e.detail.value : '', localError: '' });
      this._syncCanSubmit();
    },
    onNickname(e) {
      this.setData({ nickname: e.detail && e.detail.value ? e.detail.value : '' });
      this._syncCanSubmit();
    },
    onDeny() {
      this.setData({
        phoneCode: '', phoneAuthorized: false, manualPhone: '',
        manualTip: '', localError: '', canSubmit: false
      });
      this.triggerEvent('regdeny', { reason: 'PHONE_DENIED' });
    },
    onSubmit() {
      const d = this.data;
      const nickname = String(d.nickname || '').trim();
      const detail = { nickname, guideVersion: d.guideVersion };
      if (d.manualMode) {
        const phone = String(d.manualPhone || '').trim();
        if (!PHONE_RE.test(phone)) {
          this.setData({ localError: '请输入正确的11位手机号' });
          return;
        }
        // 服务端禁止 event 携带 phone 字段（D-02），手动手机号使用 manualPhone 传输
        detail.manualPhone = phone;
      } else {
        if (!d.phoneCode) return;
        detail.phoneCode = d.phoneCode;
        this.setData({ phoneCode: '', phoneAuthorized: false });
      }
      this.setData({ localError: '' });
      this.triggerEvent('regsubmit', detail);
    },
    noop() {}
  }
});
