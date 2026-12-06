# Docs Cleanup & Navigation Polish 报告（v2）

- 日期：2026-12-06
- 分支：`v2`
- 构建：`2.0.19-salta.359`
- Community 功能去向：`v2-branched`

> 本报告描述保留在 `v2` 的文档清理和导航优化。Community 页面及相关 Registry 功能已移动到 `v2-branched`，不再属于 `v2`。

---

## 1. 文档清理

### 1.1 从仓库删除

| 文件 | 原因 |
|---|---|
| `docs/architecture/cor3-helper-2.0-architecture-audit.md` | 2026-11-08 历史快照；94 KB。 |
| `docs/architecture/cor3-helper-2.0-feature-inventory-and-tech-debt.md` | 198 KB 追加式历史清单，包含大量旧 build/计数。 |
| `docs/architecture/cor3-helper-2.0-market-jobs-loadout-fix-design.md` | 标注“设计审阅稿，未实施”，但相关修复已实现；无人引用。 |

### 1.2 保留

- `docs/architecture/cor3-helper-2.0-architecture-decision-record.md`（ADR）
- `docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md`
- `docs/architecture/cor3-helper-2.0-settings-sync-assessment.md`
- `docs/architecture/cor3-helper-2.0-panel-layout-design.md`
- `docs/architecture/cor3-helper-2.0-expedition-mystery-egg-design.md`
- `docs/architecture/cor3-helper-2.0-valuable-maintenance-force-design.md`
- `docs/cor3-ws-events.md`、`docs/faq.md`、`docs/security.md`

### 1.3 更新引用与计数

`AGENTS.md`、`ARCHITECTURE.md`、`MODULES.md`、`README.md`、`README.zh-CN.md`、`CONTRIBUTING.md`、ADR、H8 和 settings sync 文档已同步：

- 移除 audit / feature inventory 链接。
- 保留 ADR、H8、settings sync 等当前文档。
- 更新 build 和测试计数到 `2.0.19-salta.359` / `143 files / 1209 tests`。

---

## 2. 顶层导航顺序

`v2` 上的新顺序：

```text
Overview → Progress → Automation → Game → Settings → FAQ → Developer
```

- FAQ 位于 Settings 之后。
- Community 导航入口已移除；Community 页面位于 `v2-branched`。
- Automation 仍受 Helper Mode 隐藏。
- Developer 仍受 Developer Mode 控制。

实现：

- `AppShell.tsx` 导出纯函数 `buildNavigationPages(language, helperMode, developerMode)`，供 shell 和测试共用。
- `AppShell.test.ts` 验证顺序和隐藏逻辑。

---

## 3. 导航滚动优化

- 导航中间改为独立横向滚动容器。
- 左右箭头按需显示：
  - 起始位置只显示右箭头。
  - 中间显示左右箭头。
  - 末尾只显示左箭头。
  - 不溢出时全部隐藏。
- 隐藏箭头使用 `visibility:hidden` 保留宽度，避免布局抖动；同时 `aria-hidden` + `tabIndex=-1`。
- 鼠标滚轮在导航上转换为横向滚动，并阻止页面同时上下滚动。
- 默认滚动条已隐藏（`scrollbar-width:none` + WebKit 规则）。
- `AppShell.test.ts` 覆盖箭头状态和导航顺序。

---

## 4. 测试与构建结果

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm test` | **143 files / 1209 tests passed** |
| `npm run build` | 通过，`Built 2.0.19-salta.359` |
| `dist/manifest.json` version_name | `2.0.19-salta.359` |
| `git diff --check` | 通过 |

测试数量变化：

- 移除 Community 相关测试后，Vitest 为 143 files / 1209 tests。
- Community 版本的完整测试（149 files / 1277 tests）保留在 `v2-branched`。

---

## 5. 分支与发布状态

- `v2`：不包含 Community 页面/Registry；保留文档清理和导航优化。
- `v2-branched`：保留 Community 版本，指向提交 `37ac01d`；`v2.1.0-salta` 草稿 Release 已改为指向该分支。
- `v2` 版本：`2.0.19`，构建 `2.0.19-salta.359`。
- `v2-branched` 版本：`2.1.0`，构建 `2.1.0-salta.358`。

Community 的远程 Registry 测试步骤只适用于 `v2-branched`，不在 `v2` 范围内。
