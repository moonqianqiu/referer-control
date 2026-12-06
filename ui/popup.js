/**
 * 工具栏弹窗：显示当前站点的规则状态，并提供两个快捷入口。
 */

import { testUrl, hostOf } from '../shared/match.js';
import { DEFAULT_SETTINGS, MODE_CLASS, MODE_LABEL, applyTheme, el } from './ui-kit.js';

const $ = (sel) => document.querySelector(sel);

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function renderRule(rule) {
  const mode = rule.mode || 'set';
  return el('div', { class: 'popup-rule' }, [
    el('span', { class: 'pattern', text: rule.pattern, title: rule.pattern }),
    el('span', { class: `tag ${MODE_CLASS[mode] || 'tag-set'}`, text: MODE_LABEL[mode] || mode }),
  ]);
}

(async function init() {
  const stored = await chrome.storage.sync.get(['rules', 'settings']);
  const rules = Array.isArray(stored.rules) ? stored.rules : [];
  const settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };

  applyTheme(settings.theme || 'system');
  $('#global-enabled').checked = Boolean(settings.enabled);
  $('#version').textContent = `v${chrome.runtime.getManifest().version}`;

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
    if (matched.length > 4) {
      box.append(el('div', { class: 'popup-more', text: `还有 ${matched.length - 4} 条规则，见设置页` }));
    }
  }

  // 总开关
  $('#global-enabled').addEventListener('change', async (event) => {
    const next = { ...settings, enabled: event.target.checked };
    try {
      await chrome.storage.sync.set({ settings: next });
      window.close();
    } catch (err) {
      // 同步存储写满时会失败，别让开关停在错误状态
      console.error(err);
      event.target.checked = !event.target.checked;
      $('#site-desc').textContent = '保存失败：同步存储可能已满，请在设置页清理规则。';
    }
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
