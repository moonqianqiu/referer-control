/**
 * 桥接脚本（world: ISOLATED，document_start）
 *
 * 隔离环境里才能读 chrome.storage，主环境读不到，所以由这里
 * 查一次「当前域名对应的 Referer 值」，再通过 postMessage 交给主环境。
 *
 * 只读 storage.local 里一张很小的索引表，不做任何其他事情。
 */
(async () => {
  const KEY = '__referer_control__';

  let value = null;
  try {
    const { referrerIndex } = await chrome.storage.local.get('referrerIndex');
    if (referrerIndex) {
      // 依次尝试当前域名、父域名，支持 ||example.com 覆盖子域
      const labels = location.hostname.toLowerCase().split('.');
      for (let i = 0; i < labels.length - 1; i += 1) {
        const candidate = labels.slice(i).join('.');
        if (Object.prototype.hasOwnProperty.call(referrerIndex, candidate)) {
          value = String(referrerIndex[candidate]);
          break;
        }
      }
    }
  } catch {
    value = null;
  }

  window.postMessage({ key: KEY, value }, '*');
})();
