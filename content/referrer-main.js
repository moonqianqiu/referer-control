/**
 * 页面主环境脚本（world: MAIN，document_start）
 *
 * 唯一职责：接管 document.referrer。
 * 注意三点：
 *   1. 刚注入时先返回「浏览器原本的值」，拿到规则配置后才替换。
 *      这样即使配置还没到，页面看到的也是真实值，不会凭空变成空字符串。
 *   2. 如果本站没有规则，直接把自有属性删掉，恢复浏览器原生行为，
 *      让没有配置规则的站点和我们不存在时完全一致。
 *   3. 2 秒内没收到任何配置就自动还原，避免异常情况下一直挂着。
 */
(() => {
  const KEY = '__referer_control__';
  const nativeReferrer = document.referrer;
  let override; // undefined = 配置尚未到达

  Object.defineProperty(document, 'referrer', {
    configurable: true,
    enumerable: true,
    get() {
      return override === undefined ? nativeReferrer : override;
    },
  });

  const restore = () => {
    // 删除自有属性，露出 Document.prototype 上浏览器原生的 getter
    delete document.referrer;
  };

  window.addEventListener(
    'message',
    (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.key !== KEY) return;

      if (data.value === null) {
        restore();
      } else if (typeof data.value === 'string') {
        override = data.value;
      }
    },
    true,
  );

  // 兜底：隔离环境没回消息时，别留下可被页面检测到的痕迹
  setTimeout(() => {
    if (override === undefined) restore();
  }, 2000);
})();
