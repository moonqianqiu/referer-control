# Referer Control 3.0

按域名控制请求携带的 `Referer` 的 Chrome 扩展，Manifest V3，原生 JavaScript 实现，无需构建。

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4a8cff)
![No build step](https://img.shields.io/badge/build-none-brightgreen)
![Permissions](https://img.shields.io/badge/permissions-4-6f9df0)
![License](https://img.shields.io/badge/license-MPL--2.0-blue)

3.0 是对 Referer Control 2.0.0 的一次重写：去掉框架打包产物，代码改为可以直接读完的原生实现，
权限从 8 项减到 4 项，并修正了 2.0.0 中全站清空 `document.referrer` 的行为。

## 界面

| 设置页 · 浅色 | 设置页 · 深色 |
| --- | --- |
| ![设置页浅色](docs/options-light.png) | ![设置页深色](docs/options-dark.png) |

| 弹窗 · 浅色 | 弹窗 · 深色 |
| --- | --- |
| ![弹窗浅色](docs/popup-light.png) | ![弹窗深色](docs/popup-dark.png) |

规则编辑对话框（深色）：

![规则编辑对话框](docs/editor-dark.png)

## 功能

| 功能 | 说明 |
| --- | --- |
| 按域名规则改写 Referer | 命中规则的请求，浏览器发出的 `Referer` 头会被替换 |
| 三种处理方式 | 设为指定值 / 移除 Referer / 仅第三方请求时设置 |
| 优先级 1–10 | 同一请求命中多条规则时，数字大的生效 |
| 右键菜单 | 在任意页面右键「为这个站点添加 Referer 规则」，自动带域名打开设置页 |
| 图标角标 | 显示当前标签页命中的规则数量 |
| 导入 / 导出 | 规则以 JSON 保存与恢复，方便备份和迁移 |
| 浅色 / 深色 / 跟随系统 | 三种外观，共用一套设计变量 |
| 总开关 | 一键停用，立即撤销所有改写 |
| 中英双语 | 跟随浏览器语言 |

## 安装

从源码加载（未上架商店）：

1. 克隆或下载本仓库，解压到任意目录。
2. 打开 `chrome://extensions`，右上角开启「开发者模式」。
3. 点「加载已解压的扩展程序」，选择本仓库根目录（`manifest.json` 所在目录）。
4. 需要隐身窗口生效时，在扩展详情页打开「在隐身模式下启用」。

要求 Chrome 116 及以上（用到 `declarativeNetRequest` 的动态规则与 `scripting.registerContentScripts`
的 `world: MAIN`）。

## 使用

### 规则写法

匹配地址沿用 Chrome `urlFilter` 语法，常用几种：

| 写法 | 含义 |
| --- | --- |
| `example.com` | 自动补成 `\|\|example.com`，匹配该域名及其子域 |
| `\|\|example.com/path` | 域名 + 路径前缀 |
| `*://*.example.com/*` | 通配写法 |
| `\|\|cdn.com/static/*` | 域名下的某个目录 |

### 三种处理方式

- **设置为指定值**：把 `Referer` 换成你填的地址，例如绕过某些站点的图片防盗链。
- **移除 Referer**：请求完全不携带 `Referer` 头，适合不想暴露来源链接的场景。
- **仅第三方请求时设置**：只在「跨站」请求上改写。判定按注册域（eTLD+1）比较：
  页面是 `a.com`，请求 `a.com` 或 `cdn.a.com` 视为第一方、不改；请求 `b.com` 视为第三方、才改写。
  这样能保留站内跳转和同域资源的正常来源信息，只在对外请求时隐藏来源。
  该模式只作用于请求头，不参与页面内的 `document.referrer`。

## 工作原理

```
                       ┌─────────────────────────────┐
   规则（storage.sync） │  background.js              │
   ──────────────────► │  1. 翻译成 DNR 动态规则      │ ──► 请求头 Referer（网络层）
                       │  2. 维护 referrerIndex 索引  │
                       │  3. 角标 / 右键菜单           │
                       └──────────┬──────────────────┘
                                  │ 写入 storage.local
                       ┌──────────▼──────────────────┐
   页面内 JS 读到的值   │  referrer-bridge.js（隔离）  │
   ◄────────────────── │  查索引 → postMessage        │
                       └──────────┬──────────────────┘
                       ┌──────────▼──────────────────┐
                       │  referrer-main.js（主世界）  │
                       │  接管 document.referrer      │
                       └─────────────────────────────┘
```

两条通道互不依赖：

- **网络层**：`declarativeNetRequest` 声明式改写，请求不经过扩展进程，性能开销接近零。
- **页面层**：`document.referrer` 是 JS 属性，只能靠注入脚本改。**只有配置过规则的域名才会注入**，
  并且先返回原生值，收到配置后才替换；2 秒内没收到配置就还原原生值。

## 权限说明

| 权限 | 为什么需要 |
| --- | --- |
| `storage` | 保存规则与设置（`storage.sync`，随 Chrome 账号同步） |
| `declarativeNetRequestWithHostAccess` | 改写请求头，改写范围受 host 权限约束 |
| `contextMenus` | 右键菜单入口 |
| `scripting` | 按需注册 `document.referrer` 改写脚本，关掉开关后完全不注入 |
| `host_permissions: <all_urls>` | 规则可以指向任意站点，扩展无法预知用户会配置哪些域名 |

**没有申请**：`tabs`、`webRequest`、`cookies`、`history`、`downloads`、`management`、`activeTab`。

扩展不发起任何网络请求，不读取页面 DOM 内容，不收集浏览记录，不上传任何数据。规则只存在
`chrome.storage.sync`（本地 + 浏览器账号同步），卸载即消失。代码里没有 `fetch` / `XMLHttpRequest` /
`WebSocket` / `sendBeacon`，也没有 `eval` 或远程脚本，可以直接搜索验证。

## 与 2.0.0 的差异

**保留**：按域名规则、三种模式、优先级、右键菜单、角标、导入导出、隐身支持、中英双语。

**移除**：

- `webRequest` 权限与「请求计数」功能——需要监听全部网络请求，收益极低；
- `tabs` 权限——角标用 host 权限即可读取标签页 URL；
- 未使用的 `activeTab`；
- React + Radix + 若干 UI 库的打包产物（压缩前约 380 KB 的 JS），改为原生实现。

**修正**：

- 2.0.0 会在**所有网站**把 `document.referrer` 变成空字符串，不管有没有配置规则，
  会破坏支付回跳、SSO 单点登录，还会成为一个可被探测的指纹特征。3.0 只在配置过规则的域名上生效，
  其余站点完全不受影响。
- 2.0.0 的「隐身模式下应用」逐条开关在 MV3 内容脚本里恒为 `false`（`chrome.extension` 已不存在），
  规则实际上照样生效。3.0 去掉这个误导性开关，改由 Chrome 的「在隐身模式下启用」统一控制。
- 2.0.0 每条网络请求都要读两次 `storage` 并查一次 `tabs`，会拖慢浏览；3.0 不再监听请求。

## 已知限制

- `document.referrer` 是 JS 层面的值，必须注入脚本才能改。极少数在脚本执行前就读取它的页面，可能先读到原值。
- 页面脚本可以监听并伪造那条 `postMessage`，从而修改自己页面内的 `document.referrer`。
  这仅影响该页面自身，且改的是 JS 可见值而非请求头。
- `storage.sync` 有容量上限（单条 8 KB、总计 100 KB），规则过多时保存会失败，设置页会提示。
- 未上架 Chrome Web Store，需要开发者模式加载。

## 开发

无构建步骤，改完文件在 `chrome://extensions` 点「重新加载」即可。

```
referer-control/
├── manifest.json            # 扩展声明（4 项权限）
├── background.js            # 后台：规则翻译成 DNR、索引、角标、右键菜单、脚本注册
├── shared/match.js          # 规则匹配与域名解析（前后台共用）
├── content/
│   ├── referrer-main.js     # 页面主世界：接管 document.referrer
│   └── referrer-bridge.js   # 隔离世界：查索引并转交主世界
├── ui/
│   ├── options.html/js      # 设置页
│   ├── popup.html/js        # 工具栏弹窗
│   └── styles.css           # 浅色 / 深色设计令牌
├── icons/                   # 16 / 32 / 48 / 128
└── _locales/                # zh_CN / en
```

语法自检（无需依赖）：

```bash
for f in background.js shared/match.js content/*.js ui/*.js; do node --check "$f"; done
```

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。

## 致谢与声明

本项目是对 Chrome 扩展 **Referer Control**（作者 a.mashkovtcev，2.0.0 版）的独立重写，
沿用了「按域名控制 Referer」的产品思路与名称，代码为全新实现，与原扩展作者无隶属或背书关系。
原扩展若涉及商标或名称权益，以原作者为准。

## License

[Mozilla Public License 2.0](LICENSE)

---

## English

Referer Control 3.0 is a Manifest V3 reimplementation of the "Referer Control" extension: control the
`Referer` header per domain with three modes (set a value / remove it / only for third-party requests),
priorities 1–10, a context-menu shortcut, a badge with the matched rule count, and JSON import/export.

It is written in plain JavaScript with no build step and requests only four permissions (`storage`,
`declarativeNetRequestWithHostAccess`, `contextMenus`, `scripting`). It makes no network requests and
reads no page content. Unlike 2.0.0, it never blanks `document.referrer` on sites you have not configured.

Load it via `chrome://extensions` → Developer mode → Load unpacked.
