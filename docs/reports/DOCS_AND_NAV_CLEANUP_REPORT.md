# Docs Cleanup & Navigation Polish 报告

- 日期：2026-12-06

> Historical report. Current verification is tracked in `ARCHITECTURE.md` / `MODULES.md` (2.2.0-salta.374, 155 files / 1335 tests).

- 分支：`v2`
- HEAD：`d46ff61`
- 构建：`2.1.1-salta.361`
- 状态：**未提交、未推送、未创建 PR、未合并**

---

## 1. 实施摘要

本次完成：

- 清理 `docs/architecture` 中 3 个历史/过时文档，保留 ADR 和仍相关的设计文档。
- 更新根文档中的旧 build / 测试计数和已失效链接。
- 调整顶层导航顺序：FAQ 在 Settings 后，Branch 在 Developer 前。
- 顶层导航增加左右箭头、滚轮横向滚动，并隐藏默认滚动条。
- 新增导航顺序和箭头显示逻辑的单元测试。
- 更新 build 到 `2.1.1-salta.361`。

明确结论：

| 项目 | 结果 |
|---|---|
| 是否删除整个 `docs/architecture` | **否** |
| 是否保留 ADR | **是** |
| 是否修改 Manifest / 权限 / 远程 URL | **否** |
| 是否新增依赖 | **否** |
| 是否有未提交、未推送内容 | **是** |

---

## 2. 文档清理

### 2.1 删除（用户已确认本地有副本）

| 文件 | 原因 |
|---|---|
| `docs/architecture/cor3-helper-2.0-architecture-audit.md` | 2026-11-08 历史快照，明确标注“不要当作当前状态”；94 KB。 |
| `docs/architecture/cor3-helper-2.0-feature-inventory-and-tech-debt.md` | 198 KB 追加式历史清单，包含大量旧 build/计数，维护成本高。 |
| `docs/architecture/cor3-helper-2.0-market-jobs-loadout-fix-design.md` | 标注“设计审阅稿，未实施”，但相关修复已实现；无人引用，已过时。 |

### 2.2 保留

- `docs/architecture/cor3-helper-2.0-architecture-decision-record.md`（ADR，权威决策记录）
- `docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md`（H8 后台拆分）
- `docs/architecture/cor3-helper-2.0-settings-sync-assessment.md`（O-016 提案）
- `docs/architecture/cor3-helper-2.0-panel-layout-design.md`
- `docs/architecture/cor3-helper-2.0-expedition-mystery-egg-design.md`
- `docs/architecture/cor3-helper-2.0-valuable-maintenance-force-design.md`
- `docs/cor3-ws-events.md`
- `docs/faq.md`
- `docs/security.md`

### 2.3 更新引用与过时内容

| 文件 | 更新 |
|---|---|
| `AGENTS.md` | 移除 audit/feature inventory 链接，改为 ADR、H8、settings sync；增加历史文档外置说明。 |
| `ARCHITECTURE.md` | 更新 build 358 / 149 files / 1277 tests；移除 audit 链接；用当前已知缺口替代 feature inventory 链接。 |
| `MODULES.md` | 移除 feature inventory 链接；更新 build/测试计数；保留 ADR/H8/settings sync 链接。 |
| `README.md` / `README.zh-CN.md` | 更新 build/测试计数；移除 audit/feature inventory 链接；保留 H8/settings sync。 |
| `CONTRIBUTING.md` | “feature inventory”改为“ADR and design notes”。 |
| `docs/architecture/...architecture-decision-record.md` | 更新 build/测试计数；移除 audit/feature inventory 引用；保留 H8/settings sync。 |
| `docs/architecture/...h8-background-decomposition-design.md` | 移除过时的固定计数，改为指向 `ARCHITECTURE.md` / `MODULES.md`；标注 body 计数为历史。 |
| `docs/architecture/...settings-sync-assessment.md` | 重新检查 build 更新为 358；仍为 Proposal / O-016。 |

> 删除的 3 个文档当前是**已跟踪文件的删除（git status 显示 D）**。提交后它们会从仓库移除；本地副本由用户自行保管。

---

## 3. 顶层导航顺序

新顺序：

```text
Overview → Progress → Automation → Game → Settings → FAQ → Branch → Developer
```

变化：

- FAQ 从最后移动到 Settings 之后。
- Branch 从 Settings 前移动到 Developer 之前。
- Automation 仍受 Helper Mode 隐藏。
- Developer 仍受 Developer Mode 控制。
- FAQ 和 Branch 的相对位置满足“FAQ 在 Settings 后、Branch 在 Developer 前”。

实现：

- `AppShell.tsx` 导出纯函数 `buildNavigationPages(language, helperMode, developerMode)`，供 shell 和测试共用。
- 新增 `AppShell.test.ts` 验证顺序和隐藏逻辑。

---

## 4. 导航滚动优化

### 4.1 左右箭头

- 导航外层保留 sticky 背景和底边框。
- 中间新增 `.v2-top-nav-scroll` 作为横向滚动容器。
- 左右各有一个箭头按钮：
  - 左箭头在 `scrollLeft > 0` 时显示。
  - 右箭头在还有右侧内容时显示。
  - 不可滚动时箭头 `visibility:hidden`，但保留宽度，避免布局抖动。
  - 隐藏时 `aria-hidden=true` 且 `tabIndex=-1`。
- 点击箭头调用 `scrollBy`，滚动距离约为可视宽度的 80%（至少 80px），使用平滑滚动。

### 4.2 滚轮横向滚动

- 在导航滚动容器上监听 `wheel`。
- 当 `deltaY` 为主时，转换为 `scrollLeft += deltaY`，并 `preventDefault()`，避免页面同时上下滚动。
- 当 `deltaX` 为主（触控板横向）时，交给浏览器原生处理。
- 导航不可横向滚动时不拦截滚轮。

### 4.3 隐藏默认滚动条

```css
.v2-top-nav-scroll {
    scrollbar-width: none;
    -ms-overflow-style: none;
}
.v2-top-nav-scroll::-webkit-scrollbar {
    display: none;
}
```

### 4.4 可访问性

- 箭头有 `aria-label` / `title`：`Scroll navigation left/right`（中文：向左/向右滚动导航）。
- 隐藏箭头不可聚焦。
- 导航按钮仍保留原有键盘焦点和 active 样式。

### 4.5 测试

`src/ui/app/AppShell.test.ts`：

- 导航顺序（含 Automation / Developer 隐藏）。
- 中文标签。
- 箭头状态：
  - 起始位置：只显示右箭头。
  - 中间：左右都显示。
  - 末尾：只显示左箭头。
  - 不溢出：都不显示。

---

## 5. 测试与构建结果

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm test` | **149 files / 1277 tests passed** |
| `npm run build` | 通过，`Built 2.1.1-salta.361` |
| `dist/manifest.json` version_name | `2.1.1-salta.361` |
| `npm run branch:validate` | 通过（Phase 1 Registry 仍为 1 个项目） |
| `npm run branch:test` | 通过（32 tests） |
| `git diff --check` | 通过 |

测试数量变化：Phase 2/Features alignment 时 148 files / 1270 tests；新增 `AppShell.test.ts` 7 个测试后为 149 files / 1277 tests。

---

## 6. 如何测试远程 Registry 可访问性

> **前提：** Phase 1 的 `branch/registry.json` 必须已经提交并推送到远程 `v2`。当前工作区的 Phase 1 文件仍未提交，所以远程 URL 现在可能返回 404；这是预期状态，不是 UI bug。

### 6.1 直接检查 Raw 主源

```bash
curl -i https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/v2/branch/registry.json
```

期望：

- `HTTP/2 200`
- `content-type: text/plain; charset=utf-8`
- body 是包含 `projects` 的 JSON。

下载并校验：

```bash
curl -fsSL \
  https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/v2/branch/registry.json \
  -o /tmp/cor3-branch-registry.json

node scripts/branch/registry.ts validate /tmp/cor3-branch-registry.json
```

期望：`Valid registry: N project(s).`

对比本地文件：

```bash
sha256sum /tmp/cor3-branch-registry.json branch/registry.json
```

### 6.2 检查 jsDelivr 备用源

```bash
curl -i https://cdn.jsdelivr.net/gh/SaltApocalypse/cor3-helper@v2/branch/registry.json
```

期望：`HTTP/2 200` 和相同 JSON。

注意：

- jsDelivr 对 branch URL 有 CDN 缓存，推送后可能不会立即更新。
- 如确认需要刷新缓存，可访问：
  `https://purge.jsdelivr.net/gh/SaltApocalypse/cor3-helper@v2/branch/registry.json`
- 扩展的主源是 Raw；jsDelivr 只是备用，不要求它实时同步。

### 6.3 在扩展中验证

1. `npm run build`。
2. 打开 `chrome://extensions`，重新加载 `dist/`。
3. 打开侧边栏，点击 **Branch**。
4. 期望：
   - 显示 1 个 `salta-fork` 卡片；
   - Branch `v2`；
   - 2 条 Features；
   - Repository / Releases 链接可打开；
   - Last Updated 显示 Registry 中的日期。

### 6.4 如果显示 Failed to load

按顺序检查：

1. 远程 URL 是否 200（6.1）。
2. Phase 1 是否真的推送到 `v2`，而不是只在本地工作区。
3. 扩展是否重新加载过（`chrome://extensions` → Reload）。
4. Service Worker 是否报错：
   - `chrome://extensions` → COR3 Helper → Inspect views: service worker。
   - 查看 Network / Console 是否有 `raw.githubusercontent.com` 或 `cdn.jsdelivr.net` 的权限/CORS/404。
5. Host permissions 是否仍在 `manifest.json`：
   - `https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/*`
   - `https://cdn.jsdelivr.net/gh/SaltApocalypse/*`
6. 是否存在本地缓存：如果之前成功过，刷新失败应显示 `Showing cached data`，而不是清空列表。

### 6.5 测试备用源

单元测试已覆盖主源失败 → jsDelivr 成功。若要做浏览器级验证：

1. 打开 Service Worker 的 DevTools → Network。
2. 对 `raw.githubusercontent.com` 启用 request blocking。
3. 回到 Branch 页面点击刷新。
4. 期望仍能显示数据，来源为 jsDelivr；Service Worker 网络记录中应出现 jsDelivr 请求。

### 6.6 测试缓存回退

1. 先成功加载一次 Branch。
2. 在 Service Worker DevTools 中设为 Offline，或暂时阻断两个 Registry host。
3. 点击刷新。
4. 期望：已有卡片保留，并显示 `Showing cached data · Last fetched: ...`。
5. 清除 `chrome.storage.local` 的 `v2.branchRegistry` 后，在离线状态重新加载：
   - 期望显示 `Failed to load branches.`（首次访问且无缓存）。

---

## 7. Git 状态与提交声明

- 分支：`v2`
- HEAD：`d46ff61`
- 构建：`358`
- 删除的 tracked 文档：
  - `docs/architecture/cor3-helper-2.0-architecture-audit.md`
  - `docs/architecture/cor3-helper-2.0-feature-inventory-and-tech-debt.md`
  - `docs/architecture/cor3-helper-2.0-market-jobs-loadout-fix-design.md`
- 本次新增/修改的导航与文档文件见 `git status`。

**本次执行未提交 Git commit，未推送远程分支，未创建或合并 PR。**

### 尚未完成/需要人工确认

- 真实 Chrome 侧边栏视觉检查（360px 宽度、箭头位置、滚轮手感、隐藏滚动条）。
- Phase 1 推送后，按第 6 节做一次真实远程 Registry 加载。
- `docs/reports/COMMUNITY_REGISTRY_PHASE1_REPORT.md`、`COMMUNITY_REGISTRY_PHASE2_REPORT.md`、`COMMUNITY_REGISTRY_FEATURES_ALIGNMENT_REPORT.md` 当前不在工作区（此前已验收，可能已被本地清理）；本次只新增 `DOCS_AND_NAV_CLEANUP_REPORT.md`。如需保留历史报告，可从对话记录或本地副本恢复。
