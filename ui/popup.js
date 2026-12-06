/**
 * 工具栏弹窗：显示当前站点的规则状态，并提供两个快捷入口。
 */

import { testUrl, hostOf } from '../shared/match.js';

const $ = (sel) => document.querySelector(sel);

const MODE_LABEL = { set: '设置', remove: '移除', thirdParty: '仅第三方' };
const MODE_CLASS = { set: 'tag-set', remove: 'tag-remove', thirdParty: 'tag-third' };

const DEFAULT_SETTINGS = { enabled: true, theme: 'system', rewriteDocumentReferrer: true };

/** 跟随设置切换深浅色 */
function applyTheme(settings) {
  const pref = settings.theme || 'system';
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function renderRule(rule) {
  const mode = rule.mode || 'set';
  const row = document.createElement('div');
  row.className = 'popup-rule';

  const pattern = document.createElement('span');
  pattern.className = 'pattern';
  pattern.textContent = rule.pattern;
  pattern.title = rule.pattern;

  const tag = document.createElement('span');
  tag.className = `tag ${MODE_CLASS[mode] || 'tag-set'}`;
  tag.textContent = MODE_LABEL[mode] || mode;

  row.append(pattern, tag);
  return row;
}

(async function init() {
  const stored = await chrome.storage.sync.get(['rules', 'settings']);
  const rules = Array.isArray(stored.rules) ? stored.rules : [];
  const settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };

  applyTheme(settings);
  $('#global-enabled').checked = Boolean(settings.enabled);

  const tab = await getActiveTab();
  const url = tab && tab.url ? tab.url : '';
  const host = hostOf(url);
  const matched = settings.enabled
    ? rules.filter((rule) => rule.enabled && testUrl(url, rule.pattern))
    : [];

  if (!host) {
    $('#site-host').textContent = '不可用';
    $('#site-desc').textContent = '当前页面不支持改写（例如浏览器内置页面）。';
  } else if (!settings.enabled) {
    $('#site-host').textContent = host;
    $('#site-count').textContent = '已停用';
    $('#site-desc').textContent = '总开关已关闭，当前不会改写任何请求。';
  } else {
    $('#site-host').textContent = host;
    $('#site-count').textContent = `${matched.length} 条规则`;
    $('#site-desc').textContent =
      matched.length > 0
        ? '本页请求会按下列规则改写 Referer：'
        : '本页没有命中任何规则，浏览器使用默认 Referer。';
    const box = $('#site-rules');
    for (const rule of matched.slice(0, 4)) box.append(renderRule(rule));
  }

  // 总开关
  $('#global-enabled').addEventListener('change', async (event) => {
    const next = { ...settings, enabled: event.target.checked };
    await chrome.storage.sync.set({ settings: next });
    window.close();
  });

  // 为当前站点添加规则
  $('#btn-add').addEventListener('click', async () => {
    const target = chrome.runtime.getURL('ui/options.html') + (host ? `#new=${encodeURIComponent('||' + host)}` : '');
    await chrome.tabs.create({ url: target });
    window.close();
  });

  // 打开设置
  $('#btn-settings').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
})();
