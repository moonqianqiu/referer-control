/**
 * 规则匹配工具（被后台脚本、设置页、弹窗共用）
 *
 * 规则里的 pattern 用的是 declarativeNetRequest 的 urlFilter 语法，
 * 这里实现其中常用的一部分，用于「角标计数」「当前站点命中提示」这类
 * 纯 UI 用途。真正拦改请求的是 Chrome 自己，不依赖这段代码。
 */

/**
 * 把 urlFilter 转成正则。
 * 支持：||domain  开头锚 |  结尾锚 |  * 通配  ^ 分隔符
 * 结果做了缓存——角标刷新会对每条规则 × 每个标签页反复调用。
 */
const cache = new Map();

export function urlFilterToRegExp(filter) {
  const key = String(filter || '').trim();
  if (!key) return null;
  if (cache.has(key)) return cache.get(key);

  const result = buildRegExp(key);
  if (cache.size > 500) cache.clear(); // 规则改来改去时别无限涨
  cache.set(key, result);
  return result;
}

function buildRegExp(f) {
  let rest = f;
  let prefix = '';
  let suffix = '';

  if (rest.startsWith('||')) {
    // ||example.com  → 匹配任何协议下的 example.com 及其子域
    prefix = '^[a-z][a-z0-9+.-]*://([^/?#]*\\.)?';
    rest = rest.slice(2);
  } else if (rest.startsWith('|')) {
    prefix = '^';
    rest = rest.slice(1);
  }
  if (rest.endsWith('|')) {
    suffix = '$';
    rest = rest.slice(0, -1);
  }

  let body = '';
  for (const ch of rest) {
    if (ch === '*') body += '.*';
    else if (ch === '^') body += '(?:[^a-zA-Z0-9_.%-]|$)';
    else body += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  try {
    return new RegExp(prefix + body + suffix, 'i');
  } catch {
    return null;
  }
}

/** 判断一个 URL 是否命中某条规则 */
export function testUrl(url, filter) {
  const re = urlFilterToRegExp(filter);
  return re ? re.test(url) : false;
}

/**
 * 从规则里尽力解析出「域名」，用来决定是否要在该站点注入
 * document.referrer 改写脚本。解析不出来就返回 null（不注入）。
 */
export function hostFromPattern(filter) {
  let s = String(filter || '').trim().replace(/^\|\|?/, '');
  s = s.replace(/^[a-z*][a-z0-9+.*-]*:\/\//i, ''); // 去掉 scheme:// 或 *://
  let host = s.split(/[/?#^]/)[0].replace(/^\*\.?/, '').replace(/\*.*$/, '');
  host = host.replace(/:\d+$/, ''); // 去掉端口，页面里比对的是 hostname
  host = host.toLowerCase().trim();
  if (!host || host.includes('*')) return null;
  return host;
}

/** 从 URL 取 hostname，失败返回空串 */
export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** 把任意输入整理成规则的匹配模式：只填域名时自动补成 ||域名 */
export function normalizePattern(input) {
  const v = String(input || '').trim();
  if (!v) return '';
  if (/^[|*]/.test(v)) return v;              // 已经是 urlFilter 写法
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v; // 完整 URL
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)) return '||' + v; // 纯域名
  return v;
}
