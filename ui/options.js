/**
 * 设置页逻辑（原生 JS，无框架）
 *
 * 数据全部存在 chrome.storage.sync：
 *   rules    : 规则数组
 *   settings : { enabled, theme, rewriteDocumentReferrer }
 * 保存后由后台脚本监听 storage 变化，自动重建请求头规则。
 */

import { hostFromPattern, normalizePattern, urlFilterToRegExp } from '../shared/match.js';

/* ---------------------------------------------------------------- 小工具 */

const $ = (sel) => document.querySelector(sel);

/** 创建元素，属性里的 text 用 textContent 赋值，避免任何 HTML 注入 */
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

const ICONS = {
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5',
  copy: 'M8 8h11v11H8zM5 16V5h11',
  check: 'M20 6 9 17l-5-5',
  info: 'M12 8h.01M11 12h1v5h1',
  inbox: 'M3 12h5l2 3h4l2-3h5M5 5h14l2 7v7H3v-7z',
};

function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.innerHTML = `<path d="${ICONS[name]}"/>`;
  return svg;
}

/* ---------------------------------------------------------------- 状态 */

const DEFAULT_SETTINGS = { enabled: true, theme: 'system', rewriteDocumentReferrer: true };

let state = { rules: [], settings: { ...DEFAULT_SETTINGS } };
let query = { text: '', filter: 'all', sort: 'priority' };

async function load() {
  const stored = await chrome.storage.sync.get(['rules', 'settings']);
  state.rules = Array.isArray(stored.rules) ? stored.rules : [];
  state.settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
}

async function persist(patch) {
  Object.assign(state, patch);
  await chrome.storage.sync.set(patch);
}

/* ---------------------------------------------------------------- 主题 */

const media = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const pref = state.settings.theme || 'system';
  const dark = pref === 'dark' || (pref === 'system' && media.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  for (const btn of document.querySelectorAll('#theme-switch button')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeValue === pref));
  }
  // 缓存一份，下次打开页面时可以在 CSS 加载前就上色，避免闪白
  try {
    localStorage.setItem('rc-theme', pref);
  } catch {
    /* 隐私模式下可能不可写，忽略 */
  }
}

media.addEventListener('change', () => {
  if ((state.settings.theme || 'system') === 'system') applyTheme();
});

/* ---------------------------------------------------------------- 提示 */

function toast(message, kind = 'ok') {
  const area = $('#toasts');
  const node = el('div', { class: 'toast', dataset: { kind } }, [
    icon(kind === 'error' ? 'info' : 'check', 15),
    el('span', { text: message }),
  ]);
  area.append(node);
  setTimeout(() => node.remove(), 2600);
}

/* ---------------------------------------------------------------- 渲染 */

const MODE_LABEL = { set: '设置', remove: '移除', thirdParty: '仅第三方' };
const MODE_CLASS = { set: 'tag-set', remove: 'tag-remove', thirdParty: 'tag-third' };

function visibleRules() {
  const text = query.text.trim().toLowerCase();
  let list = state.rules.filter((rule) => {
    if (query.filter === 'enabled' && !rule.enabled) return false;
    if (query.filter === 'disabled' && rule.enabled) return false;
    if (!text) return true;
    return [rule.pattern, rule.referer, rule.note].filter(Boolean).join(' ').toLowerCase().includes(text);
  });

  const by = {
    priority: (a, b) => (b.priority || 5) - (a.priority || 5) || String(a.pattern).localeCompare(String(b.pattern)),
    recent: (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    pattern: (a, b) => String(a.pattern).localeCompare(String(b.pattern)),
  };
  return list.sort(by[query.sort] || by.priority);
}

function renderStats() {
  const enabled = state.rules.filter((r) => r.enabled);
  const hosts = new Set();
  for (const rule of enabled) {
    const host = hostFromPattern(rule.pattern);
    if (host) hosts.add(host);
  }
  $('#stat-total').textContent = String(state.rules.length);
  $('#stat-enabled').textContent = String(enabled.length);
  $('#stat-hosts').textContent = String(hosts.size);
  $('#global-enabled').checked = Boolean(state.settings.enabled);
  $('#rewrite-doc').checked = Boolean(state.settings.rewriteDocumentReferrer);
}

function renderRule(rule) {
  const mode = rule.mode || 'set';
  const tag = el('span', { class: `tag ${MODE_CLASS[mode] || 'tag-set'}`, text: MODE_LABEL[mode] || mode });

  const valueText =
    mode === 'remove'
      ? '不发 Referer'
      : rule.referer
        ? rule.referer
        : '（空值 → 按移除处理）';

  const meta = el('div', { class: 'rule-meta' }, [
    el('span', { class: 'referer-value', text: valueText, title: valueText }),
    el('span', { class: 'dot', text: '·' }),
    el('span', { text: `优先级 ${rule.priority || 5}` }),
  ]);
  if (rule.note) {
    meta.append(el('span', { class: 'dot', text: '·' }), el('span', { text: rule.note }));
  }

  const checkbox = el('input', {
    type: 'checkbox',
    onchange: (event) => toggleRule(rule.id, event.target.checked),
  });
  checkbox.checked = Boolean(rule.enabled);
  const toggle = el('label', { class: 'switch', title: rule.enabled ? '点击禁用' : '点击启用' }, [
    checkbox,
    el('span', { class: 'track' }),
  ]);

  return el('div', { class: 'rule', dataset: { enabled: String(Boolean(rule.enabled)) } }, [
    toggle,
    el('div', { class: 'rule-body' }, [
      el('div', { class: 'rule-head' }, [
        el('span', { class: 'pattern', text: rule.pattern }),
        tag,
        rule.enabled ? null : el('span', { class: 'tag tag-off', text: '已禁用' }),
      ]),
      meta,
    ]),
    el('div', { class: 'rule-actions' }, [
      el('button', {
        class: 'btn btn-icon btn-ghost',
        type: 'button',
        title: '编辑',
        onclick: () => openEditor(rule.id),
      }, [icon('edit')]),
      el('button', {
        class: 'btn btn-icon btn-danger',
        type: 'button',
        title: '删除',
        onclick: () => removeRule(rule.id),
      }, [icon('trash')]),
    ]),
  ]);
}

function renderList() {
  const list = $('#list');
  list.replaceChildren();

  if (!state.rules.length) {
    list.append(
      el('div', { class: 'empty' }, [
        icon('inbox', 30),
        el('h3', { text: '还没有规则' }),
        el('p', { text: '添加一条规则，指定哪些站点应该携带什么样的 Referer。也可以先在任意网页右键，选择「为这个站点添加 Referer 规则」。' }),
        el('button', { class: 'btn btn-primary', type: 'button', onclick: () => openEditor() }, [
          icon('edit'),
          el('span', { text: '添加第一条规则' }),
        ]),
      ]),
    );
    return;
  }

  const rules = visibleRules();
  if (!rules.length) {
    list.append(
      el('div', { class: 'empty' }, [
        icon('inbox', 30),
        el('h3', { text: '没有匹配的规则' }),
        el('p', { text: '换个关键词，或把筛选条件改成「全部规则」。' }),
      ]),
    );
    return;
  }

  for (const rule of rules) list.append(renderRule(rule));
}

function render() {
  applyTheme();
  renderStats();
  renderList();
}

/* ---------------------------------------------------------------- 编辑 */

const editor = $('#editor');

function openEditor(ruleId) {
  const rule = state.rules.find((r) => r.id === ruleId);
  $('#editor-title').textContent = rule ? '编辑规则' : '添加规则';
  $('#f-pattern').value = rule ? rule.pattern : '';
  $('#f-mode').value = rule ? rule.mode || 'set' : 'set';
  $('#f-referer').value = rule ? rule.referer || '' : '';
  $('#f-priority').value = String(rule ? rule.priority || 5 : 5);
  $('#f-note').value = rule ? rule.note || '' : '';
  $('#f-enabled').checked = rule ? Boolean(rule.enabled) : true;
  editor.dataset.editingId = rule ? rule.id : '';
  syncRefererField();
  editor.showModal();
  $('#f-pattern').focus();
}

function syncRefererField() {
  const mode = $('#f-mode').value;
  $('#field-referer').style.display = mode === 'remove' ? 'none' : '';
}

async function saveEditor(event) {
  event.preventDefault();

  const pattern = normalizePattern($('#f-pattern').value);
  if (!pattern) {
    toast('请填写匹配地址', 'error');
    $('#f-pattern').focus();
    return;
  }
  if (pattern.length > 2000 || !urlFilterToRegExp(pattern)) {
    toast('匹配地址太长或写法无法解析', 'error');
    $('#f-pattern').focus();
    return;
  }

  const mode = $('#f-mode').value;
  const referer = $('#f-referer').value.replace(/[\r\n\t]/g, '').trim();
  if (mode !== 'remove' && referer && !/^https?:\/\//i.test(referer)) {
    toast('Referer 需要是 http(s) 地址', 'error');
    $('#f-referer').focus();
    return;
  }

  const priority = Math.min(10, Math.max(1, Number.parseInt($('#f-priority').value, 10) || 5));
  const editingId = editor.dataset.editingId;

  const draft = {
    pattern,
    mode,
    referer,
    priority,
    note: $('#f-note').value.trim(),
    enabled: $('#f-enabled').checked,
    updatedAt: Date.now(),
  };

  let rules;
  if (editingId) {
    rules = state.rules.map((r) => (r.id === editingId ? { ...r, ...draft } : r));
  } else {
    rules = [...state.rules, { id: crypto.randomUUID(), ...draft }];
  }

  try {
    await persist({ rules });
    editor.close();
    render();
    toast(editingId ? '规则已更新' : '规则已添加');
  } catch (err) {
    console.error(err);
    toast('保存失败：同步存储可能已满', 'error');
  }
}

async function toggleRule(id, enabled) {
  const rules = state.rules.map((r) => (r.id === id ? { ...r, enabled, updatedAt: Date.now() } : r));
  await persist({ rules });
  render();
}

async function removeRule(id) {
  const rule = state.rules.find((r) => r.id === id);
  if (!rule) return;
  if (!confirm(`删除规则「${rule.pattern}」？`)) return;
  await persist({ rules: state.rules.filter((r) => r.id !== id) });
  render();
  toast('规则已删除');
}

/* ---------------------------------------------------------------- 导入导出 */

function exportRules() {
  const data = JSON.stringify({ version: 3, rules: state.rules }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: 'referer-rules.json' });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast('已导出为 referer-rules.json');
}

async function importRules(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const incoming = Array.isArray(parsed) ? parsed : parsed.rules;
    if (!Array.isArray(incoming)) throw new Error('格式不对');

    const cleaned = incoming
      .filter((r) => r && r.pattern)
      .map((r) => ({
        id: typeof r.id === 'string' ? r.id : crypto.randomUUID(),
        pattern: normalizePattern(r.pattern),
        mode: ['set', 'remove', 'thirdParty'].includes(r.mode) ? r.mode : 'set',
        referer: typeof r.referer === 'string' ? r.referer : '',
        priority: Math.min(10, Math.max(1, Number(r.priority) || 5)),
        note: typeof r.note === 'string' ? r.note.slice(0, 80) : '',
        enabled: r.enabled !== false,
        updatedAt: Number(r.updatedAt) || Date.now(),
      }));

    if (!cleaned.length) throw new Error('没有可导入的规则');

    const key = (r) => `${r.pattern}|${r.mode}|${r.referer || ''}`;
    const existing = new Set(state.rules.map(key));
    const added = cleaned.filter((r) => !existing.has(key(r)));
    const merged = [...state.rules, ...added];

    await persist({ rules: merged });
    render();
    toast(`已导入 ${added.length} 条规则${added.length < cleaned.length ? `，跳过 ${cleaned.length - added.length} 条重复` : ''}`);
  } catch (err) {
    console.error(err);
    toast('导入失败，请确认是导出的 JSON 文件', 'error');
  }
}

/* ---------------------------------------------------------------- 绑定事件 */

$('#btn-add').addEventListener('click', () => openEditor());
$('#btn-cancel').addEventListener('click', () => editor.close());
$('#editor-form').addEventListener('submit', saveEditor);
$('#f-mode').addEventListener('change', syncRefererField);

$('#search').addEventListener('input', (e) => {
  query.text = e.target.value;
  renderList();
});
$('#filter').addEventListener('change', (e) => {
  query.filter = e.target.value;
  renderList();
});
$('#sort').addEventListener('change', (e) => {
  query.sort = e.target.value;
  renderList();
});

$('#global-enabled').addEventListener('change', async (e) => {
  await persist({ settings: { ...state.settings, enabled: e.target.checked } });
  renderStats();
  toast(e.target.checked ? '扩展已启用' : '扩展已停用，所有规则暂停生效');
});

$('#rewrite-doc').addEventListener('change', async (e) => {
  await persist({ settings: { ...state.settings, rewriteDocumentReferrer: e.target.checked } });
  toast(e.target.checked ? '将同时改写 document.referrer' : '仅改写请求头，不再注入脚本');
});

$('#theme-switch').addEventListener('click', async (event) => {
  const btn = event.target.closest('button[data-theme-value]');
  if (!btn) return;
  await persist({ settings: { ...state.settings, theme: btn.dataset.themeValue } });
  applyTheme();
});

$('#btn-export').addEventListener('click', exportRules);
$('#btn-import').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', (event) => {
  const file = event.target.files && event.target.files[0];
  if (file) importRules(file);
  event.target.value = '';
});

/* ---------------------------------------------------------------- 启动 */

(async function init() {
  await load();
  render();

  // 右键菜单跳转过来时带上 #new=模式，直接打开新建对话框
  const hash = new URLSearchParams(location.hash.slice(1));
  const presetted = hash.get('new');
  if (presetted) {
    history.replaceState(null, '', location.pathname);
    openEditor();
    $('#f-pattern').value = presetted;
  }
})();
