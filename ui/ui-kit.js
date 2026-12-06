/**
 * 设置页与工具栏弹窗共用的小工具
 *
 * 两个页面原本各自实现了一套 DOM 构造、图标和主题切换，
 * 这里合并成一份，避免两边改一处漏一处。
 */

export const DEFAULT_SETTINGS = {
  enabled: true,
  theme: 'system',
  rewriteDocumentReferrer: true,
};

export const MODE_LABEL = { set: '设置', remove: '移除', thirdParty: '仅第三方' };
export const MODE_CLASS = { set: 'tag-set', remove: 'tag-remove', thirdParty: 'tag-third' };

const ICONS = {
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5',
  check: 'M20 6 9 17l-5-5',
  info: 'M12 8h.01M11 12h1v5h1',
  inbox: 'M3 12h5l2 3h4l2-3h5M5 5h14l2 7v7H3v-7z',
};

/**
 * 创建元素。
 * 文本一律走 textContent，属性用 setAttribute，避免任何 HTML 注入。
 * 以 on 开头的键当作事件名（onclick → click 监听）。
 */
export function el(tag, props = {}, children = []) {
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

/** 生成线性图标（统一 24 网格、1.8 描边） */
export function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<path d="${ICONS[name]}"/>`;
  return svg;
}

/** 按 light / dark / system 设置根节点的 data-theme */
export function applyTheme(pref) {
  const dark =
    pref === 'dark' ||
    (pref !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
