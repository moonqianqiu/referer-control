/**
 * 后台服务（MV3 Service Worker）
 *
 * 只做四件事：
 *   1. 把用户规则翻译成 declarativeNetRequest 规则（真正改 Referer 头的就是它）
 *   2. 维护「域名 → Referer 值」索引，供页面内的 document.referrer 改写脚本读取
 *   3. 在工具栏图标上显示当前站点命中的规则数
 *   4. 右键菜单：为当前站点快速建规则
 *
 * 全程没有网络请求，不读取页面内容，不上传任何数据。
 */

import { testUrl, hostFromPattern, hostOf } from './shared/match.js';

/* ---------------------------------------------------------------- 常量 */

// 一个规则要作用于哪些请求类型（含页面导航本身）
const RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other',
];

const DEFAULT_SETTINGS = {
  enabled: true,                 // 总开关
  theme: 'system',               // system | light | dark
  rewriteDocumentReferrer: true, // 是否改写页面内的 document.referrer
};

const CONTENT_SCRIPT_IDS = ['rc-referrer-main', 'rc-referrer-bridge'];

// 上一次同步时的状态指纹，存在 storage.session（浏览器重启即清空）
const SYNC_HASH_KEY = 'syncHash';

/* ---------------------------------------------------------------- 读写状态 */

/** 读出 { rules, settings }，并补齐默认值 */
async function loadState() {
  const stored = await chrome.storage.sync.get(['rules', 'settings']);
  return {
    rules: Array.isArray(stored.rules) ? stored.rules : [],
    settings: { ...DEFAULT_SETTINGS, ...(stored.settings || {}) },
  };
}

/** 内存缓存：标签页切换时只查角标，不必每次读 storage */
let stateCache = null;

async function getState() {
  if (!stateCache) stateCache = await loadState();
  return stateCache;
}

/** 状态指纹：规则与设置没变时跳过整轮重建 */
function fingerprint({ rules, settings }) {
  return JSON.stringify({
    e: settings.enabled,
    w: settings.rewriteDocumentReferrer,
    r: rules.map((r) => [r.id, r.enabled ? 1 : 0, r.pattern, r.mode || 'set', r.referer || '', r.priority || 5]),
  });
}

/* ---------------------------------------------------------------- 网络层规则 */

/** 把一条业务规则翻译成 declarativeNetRequest 规则；不合法则返回 null */
function toDnrRule(rule, id) {
  const pattern = String(rule.pattern || '').trim();
  if (!pattern) return null;

  const mode = rule.mode || 'set';
  // 请求头里不能有换行等控制字符，否则 Chrome 会拒绝整批规则
  const value = String(rule.referer || '').replace(/[\r\n\t]/g, '').trim();

  // 「设置为指定值」但没填值：按移除处理；
  // 「仅第三方」没填值：仍然只作用于第三方请求，只是不带 Referer
  const effectiveMode = mode === 'set' && !value ? 'remove' : mode;

  const condition = { urlFilter: pattern, resourceTypes: RESOURCE_TYPES };
  if (effectiveMode === 'thirdParty') condition.domainType = 'thirdParty';

  // 只要没有值（或本来就是移除），就是移除；否则设为指定值
  const requestHeaders =
    effectiveMode === 'remove' || !value
      ? [{ header: 'Referer', operation: 'remove' }]
      : [{ header: 'Referer', operation: 'set', value }];

  return {
    id,
    priority: Math.min(10, Math.max(1, Number(rule.priority) || 5)),
    action: { type: 'modifyHeaders', requestHeaders },
    condition,
  };
}

/** 按当前设置全量重建动态规则 */
async function syncNetworkRules({ rules, settings }) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);

  const addRules = [];
  if (settings.enabled) {
    let id = 1;
    for (const rule of rules) {
      if (!rule.enabled) continue;
      const dnr = toDnrRule(rule, id);
      if (!dnr) continue;
      addRules.push(dnr);
      id += 1;
    }
  }

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (err) {
    // 只要有一条规则的 urlFilter 不合法，整批会被拒绝。
    // 这里退化成逐条添加，让合法的规则仍然生效。
    console.warn('[Referer Control] 批量更新规则失败，改为逐条应用：', err);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
    for (const dnr of addRules) {
      try {
        await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [dnr] });
      } catch (e) {
        console.warn('[Referer Control] 跳过非法规则', dnr.condition.urlFilter, e);
      }
    }
  }
}

/* --------------------------------------------------- document.referrer 改写 */

/**
 * 生成「域名 → Referer 值」索引（纯函数）。
 * 页面里的桥接脚本只读这一份小表，不必每次解析全部规则。
 * 只收录 set / remove 两种模式；thirdParty 只影响请求头，与页面自身的
 * document.referrer 无关。
 */
function buildReferrerIndex({ rules, settings }) {
  const index = {};
  if (!settings.enabled || !settings.rewriteDocumentReferrer) return index;

  // 同一域名有多条规则时，保留优先级最高的那条
  const best = new Map();
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const mode = rule.mode || 'set';
    if (mode !== 'set' && mode !== 'remove') continue;

    const host = hostFromPattern(rule.pattern);
    if (!host) continue;

    const priority = Number(rule.priority) || 5;
    const prev = best.get(host);
    if (!prev || priority > prev.priority) {
      best.set(host, {
        priority,
        value: mode === 'remove' ? '' : String(rule.referer || ''),
      });
    }
  }
  for (const [host, item] of best) index[host] = item.value;
  return index;
}

/**
 * 打开/关闭页面内改写脚本的注入。
 * 只注册到「配过规则的域名」，没配规则的站点根本不会加载这两个脚本，
 * 不配置规则就等于没装这个扩展。
 */
async function syncContentScripts({ settings }, index) {
  const hosts = Object.keys(index).filter((h) => h && !h.includes('['));
  const wanted = Boolean(settings.enabled && settings.rewriteDocumentReferrer && hosts.length > 0);

  // 每个域名同时覆盖自身与子域
  const matches = hosts.flatMap((h) => [`*://${h}/*`, `*://*.${h}/*`]);
  const signature = matches.join('|');

  const registered = await chrome.scripting.getRegisteredContentScripts();
  const mine = registered.filter((s) => CONTENT_SCRIPT_IDS.includes(s.id));

  const upToDate =
    mine.length === CONTENT_SCRIPT_IDS.length &&
    mine.every((s) => (s.matches || []).join('|') === signature);

  if (wanted && upToDate) return; // 配置没变，别重复装卸
  if (mine.length) {
    await chrome.scripting.unregisterContentScripts({ ids: mine.map((s) => s.id) });
  }
  if (!wanted) return;

  const scripts = [
    {
      id: 'rc-referrer-main',
      js: ['content/referrer-main.js'],
      matches,
      allFrames: true,
      runAt: 'document_start',
      world: 'MAIN', // 必须进页面主环境才能改 document.referrer
      persistAcrossSessions: true,
    },
    {
      id: 'rc-referrer-bridge',
      js: ['content/referrer-bridge.js'],
      matches,
      allFrames: true,
      runAt: 'document_start',
      world: 'ISOLATED', // 隔离环境里才有 chrome.storage
      persistAcrossSessions: true,
    },
  ];

  try {
    await chrome.scripting.registerContentScripts(scripts);
  } catch (err) {
    // 少数情况下（并发注册 / 上一次没清干净）会报重复 ID，清空后重试一次
    console.warn('[Referer Control] 注册注入脚本失败，重试一次：', err);
    await chrome.scripting.unregisterContentScripts({ ids: CONTENT_SCRIPT_IDS }).catch(() => {});
    await chrome.scripting.registerContentScripts(scripts);
  }
}

/* ---------------------------------------------------------------- 角标 */

function setBadge(tabId, text) {
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (text) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#4b7bec' }).catch(() => {});
  }
}

/** 单个标签页命中多少条规则 */
function countMatches(url, rules) {
  if (!url || !/^https?:/i.test(url)) return 0;
  return rules.filter((r) => r.enabled && testUrl(url, r.pattern)).length;
}

async function updateBadgeForTab(tabId, url) {
  const { rules, settings } = await getState();
  const count = settings.enabled ? countMatches(url, rules) : 0;
  setBadge(tabId, count ? String(count) : '');
}

async function refreshAllBadges() {
  const { rules, settings } = await getState();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    const count = settings.enabled ? countMatches(tab.url, rules) : 0;
    setBadge(tab.id, count ? String(count) : '');
  }
}

/* ---------------------------------------------------------------- 右键菜单 */

async function createContextMenu() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: 'rc-add-rule',
    title: '为这个站点添加 Referer 规则',
    contexts: ['page', 'frame', 'link'],
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'rc-add-rule') return;

  const url = info.linkUrl || info.frameUrl || info.pageUrl || (tab && tab.url) || '';
  const host = hostOf(url);
  if (!host) return;

  // 打开设置页并预填规则
  const target = chrome.runtime.getURL('ui/options.html') + '#new=' + encodeURIComponent('||' + host);
  await chrome.tabs.create({ url: target });
});

/* ---------------------------------------------------------------- 事件 */

/**
 * 一次性把几件事全对齐：注入索引、网络规则、注入脚本、角标。
 * 规则与设置都没变时直接跳过——动态规则和注入脚本本来就已经在浏览器里了。
 */
async function syncAll(force = false) {
  const state = await loadState();
  stateCache = state;

  const hash = fingerprint(state);
  if (!force) {
    const { [SYNC_HASH_KEY]: lastHash } = await chrome.storage.session.get(SYNC_HASH_KEY);
    if (lastHash === hash) return;
  }

  const index = buildReferrerIndex(state);

  // 先写索引，页面脚本才读得到
  await chrome.storage.local.set({ referrerIndex: index });

  await syncNetworkRules(state);
  await syncContentScripts(state, index);
  await refreshAllBadges();

  await chrome.storage.session.set({ [SYNC_HASH_KEY]: hash });
}

/**
 * 串行化同步：onInstalled 和 Service Worker 启动可能同时触发，
 * 两个 syncAll 并发会互相覆盖动态规则。这里排成一条队列。
 */
let syncQueue = Promise.resolve();
function scheduleSync(force = false) {
  syncQueue = syncQueue
    .then(() => syncAll(force))
    .catch((err) => {
      console.warn('[Referer Control] 同步失败：', err);
    });
  return syncQueue;
}

chrome.runtime.onInstalled.addListener(async () => {
  await createContextMenu();
  await scheduleSync(true); // 安装/升级后强制重建一次
});

chrome.runtime.onStartup.addListener(() => {
  scheduleSync();
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync') return;
  if (!('rules' in changes) && !('settings' in changes)) return;
  await scheduleSync();
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await updateBadgeForTab(tabId, tab.url);
  } catch {
    /* 标签页可能已关闭，忽略 */
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url) return;
  await updateBadgeForTab(tabId, tab.url);
});

// Service Worker 每次被唤醒都对齐一次（例如浏览器重启后）
scheduleSync();
