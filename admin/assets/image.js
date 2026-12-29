/* ============================================================
   管理端图片压缩（三处上传共用）
   - Canvas 等比缩放 + JPEG 质量逐级下调，循环直到 ≤256KB
   - 返回压缩后的 Blob 与真实字节数；极端情况仍超限才报错
   ============================================================ */
(function (root) {
  'use strict';

  var MAX_BYTES = 256 * 1024;
  var QUALITIES = [0.9, 0.82, 0.72, 0.62, 0.52, 0.42, 0.32, 0.22];
  var SCALES = [1, 0.8, 0.64, 0.5, 0.38, 0.28];

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      img.src = url;
    });
  }

  function toBlob(canvas, quality) {
    return new Promise(function (resolve) {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob(function (blob) { resolve(blob); }, 'image/jpeg', quality);
      } else {
        var dataUrl = canvas.toDataURL('image/jpeg', quality);
        var base64 = dataUrl.split(',')[1] || '';
        var binary = atob(base64);
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        resolve(new Blob([bytes], { type: 'image/jpeg' }));
      }
    });
  }

  /**
   * 压缩图片至 maxBytes 以内
   * @param {File|Blob} file 原始图片
   * @param {number} maxBytes 字节上限，默认 256KB
   * @returns {Promise<{blob: Blob, size: number, width: number, height: number}>}
   */
  async function compressImage(file, maxBytes) {
    var limit = Number(maxBytes) > 0 ? Number(maxBytes) : MAX_BYTES;
    if (!file || !/^image\//.test(file.type || '')) throw new Error('请选择图片文件');
    var img = await loadImage(file);
    var width = img.naturalWidth || img.width;
    var height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error('图片尺寸无效');

    var best = null;
    for (var s = 0; s < SCALES.length; s++) {
      var w = Math.max(1, Math.round(width * SCALES[s]));
      var h = Math.max(1, Math.round(height * SCALES[s]));
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      // JPEG 不支持透明通道，先铺白底避免透明区域变黑
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      for (var q = 0; q < QUALITIES.length; q++) {
        var blob = await toBlob(canvas, QUALITIES[q]);
        if (!blob) continue;
        var item = { blob: blob, size: blob.size, width: w, height: h };
        if (blob.size <= limit) return item;
        if (!best || blob.size < best.size) best = item;
      }
    }
    throw new Error('图片压缩后仍超过 ' + Math.round(limit / 1024) + 'KB，请更换更小的图片');
  }

  var api = { MAX_BYTES: MAX_BYTES, compressImage: compressImage };
  root.MPSImage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
