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

/** 去掉 || 锚与 scheme，留下 host / path 部分 */
function stripFilterHead(filter) {
  return String(filter || '')
    .trim()
    .replace(/^\|\|?/, '')
    .replace(/^[a-z*][a-z0-9+.*-]*:\/\//i, ''); // 去掉 scheme:// 或 *://
}

/**
 * 从规则里尽力解析出「域名」，用来决定是否要在该站点注入
 * document.referrer 改写脚本。解析不出来就返回 null（不注入）。
 */
export function hostFromPattern(filter) {
  const s = stripFilterHead(filter);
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

/* ------------------------------------------------------------ 规则重叠判断 */

/** 尽力取出规则里的路径前缀：||a.com/static/* → /static */
function pathOf(filter) {
  const s = stripFilterHead(filter);
  const slash = s.indexOf('/');
  const raw = slash === -1 ? '/' : s.slice(slash);
  const cut = raw.search(/[*^?#]/); // 通配符之前的部分才是固定前缀
  const path = cut === -1 ? raw : raw.slice(0, cut);
  return path.replace(/\/+$/, '') || '/';
}

/** 由一条规则造几个「它大概会命中」的 URL，用来做交集验证 */
function probesOf(filter) {
  const host = hostFromPattern(filter);
  if (!host) return [];
  const base = pathOf(filter);
  const urls = [];
  for (const h of [host, `sub.${host}`]) {
    urls.push(`https://${h}${base}`); // base 为 '/' 时就是首页
    if (base !== '/') urls.push(`https://${h}${base}/x`); // 路径下再挂一层，覆盖 /foo/* 这类写法
  }
  return urls;
}

/**
 * 两条 urlFilter 是否可能命中同一个请求（启发式）。
 * 先比较域名是否相容，再用候选 URL 双向验证，宁可漏报也不误报。
 */
export function mayOverlap(filterA, filterB) {
  const a = String(filterA || '').trim();
  const b = String(filterB || '').trim();
  if (!a || !b) return false;
  if (a === b) return true;

  const ha = hostFromPattern(a);
  const hb = hostFromPattern(b);
  // 两个域名互不包含，肯定不可能命中同一请求
  if (ha && hb && ha !== hb && !ha.endsWith(`.${hb}`) && !hb.endsWith(`.${ha}`)) return false;

  return [...probesOf(a), ...probesOf(b)].some((url) => testUrl(url, a) && testUrl(url, b));
}

/** 规则的优先级，缺省按 5 处理（与后台脚本一致） */
function priorityOf(rule) {
  return Number(rule.priority) || 5;
}

/** 两条规则的实际效果是否完全一样（效果相同就不必提示冲突） */
function sameEffect(a, b) {
  return (a.mode || 'set') === (b.mode || 'set') && String(a.referer || '') === String(b.referer || '');
}

/** 同优先级、效果不同、又可能命中同一个请求 = 哪条生效不确定 */
function conflictsWith(a, b) {
  return priorityOf(a) === priorityOf(b) && !sameEffect(a, b) && mayOverlap(a.pattern, b.pattern);
}

/** 找出与 target 冲突的其他规则 */
export function samePriorityConflicts(rules, target) {
  return (rules || []).filter((r) => r && r.enabled && r.id !== target.id && conflictsWith(r, target));
}

/**
 * 全量扫描：id → 与它冲突的其他规则 pattern 列表。
 * 用于在规则行上标「优先级冲突」。
 */
export function conflictMap(rules) {
  const map = new Map();
  const active = (rules || []).filter((r) => r && r.enabled);
  const add = (from, to) => {
    const patterns = map.get(from.id) || [];
    patterns.push(to.pattern);
    map.set(from.id, patterns);
  };

  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (!conflictsWith(a, b)) continue;
      add(a, b);
      add(b, a);
    }
  }
  return map;
}
