# 架构速读

先读根目录 [AGENTS.md](../../AGENTS.md) 和本页。按任务进入 [自动化](./automation.md) 或 [游戏协议](../cor3-ws-events.md)，再打开对应的源码和测试。

## 分层与运行入口

| 位置 | 职责 |
| --- | --- |
| `src/kernel/` | `Result`、时钟、ID 等通用基础类型 |
| `src/domains/` | 纯 TypeScript 业务模型、选择规则、寻路和配装计算 |
| `src/application/` | 用例、流程与端口，依赖领域和端口 |
| `src/contracts/` | 消息、游戏响应和存储的边界 schema |
| `src/infrastructure/` | 实现端口，适配 Chrome、存储、WebSocket、日志和更新检查 |
| `src/contexts/` | 各运行上下文的入口和依赖组装 |
| `src/ui/`、`src/html/` | Preact 页面、hooks、view models、i18n 和页面资源 |

调用链为 **UI → background → content（ISOLATED）→ MAIN world → 游戏**。游戏推送沿逆向链路回到后台。弹窗、侧栏、独立窗口与 DevTools 均通过各自的门户适配器读取状态。独立窗口复用侧栏页面。跨上下文使用有版本的消息，接收方校验来源和载荷。

后台从 [index.ts](../../src/contexts/background/index.ts) 进入。依赖组装在 [composition](../../src/contexts/background/composition)，按 core、game 和 automation 划分。请求入口在 [handlers](../../src/contexts/background/handlers)，调度在 [automation](../../src/contexts/background/automation)。查游戏推送看 [messaging.ts](../../src/contexts/background/messaging.ts)，查闹钟看 [alarms.ts](../../src/contexts/background/alarms.ts)，查恢复看 [bootstrap.ts](../../src/contexts/background/bootstrap.ts)。

## 按改动定位

| 改动 | 先读 |
| --- | --- |
| 市场任务与解密 | 后台 `auto-jobs.ts`、`auto-finish.ts`，然后 `src/application/auto-job/execution-service.ts` |
| 路由、网络刷新 | `src/application/network/` 的 `route-executor.ts`、`snapshot-service.ts` 和 `operation-queue.ts` |
| 配装、解密前置 | `src/application/loadout/service.ts`、`src/domains/loadout/optimizer.ts`，后台自动化组装注入预检与换装 |
| 库存、邮件、日常、远征、无人机 | 从后台同名 handler 和 coordinator 进入，再追同名 application 模块 |
| 面板行为 | `src/ui/app/SidePanelApp.tsx` → `panels/`、`hooks/`、`view-models/`。顶层卡用 `PanelCard`、`SortablePanelGroup`，稳定 ID 和 `panelOrderState` 支持隐藏、重新出现与键盘排序 |
| 存储与设置 | `src/infrastructure/storage/`、`src/contracts/`、后台 `handlers/settings.ts` |
| 构建、发布、物品目录 | 根目录 `build.js`、`manifest.json`、[发布规范](../../AGENTS.md#发布规范)、[目录工具](../../catalog/README.md) |

先跑改动附近的测试。跨层改动同时检查 [分层约束](../../src/architecture-boundaries.test.ts)、[后台桥接契约](../../src/contexts/background/contract.test.ts) 和相关存储迁移测试。合入前的命令与构建号规则见 [AGENTS.md](../../AGENTS.md)。

## 长期决策（ADR）

- **D-001 至 D-004、D-009。** 在 `v2` 维护重写版。v1 从 Git 历史查行为，禁止移植旧实现及静态路由表。新源码用严格 TypeScript，Zod 放在边界，UI 用 Preact。上下文手动组装依赖，应用通过端口访问环境，预期失败用 `Result`。
- **D-005、D-010、D-011。** Bearer token 只在运行时使用，游戏认证通过 content 层转接。日志和导出要脱敏，避免记录原始请求体，新增日志路径要测脱敏。以 `manifest.json` 为权限清单。2.0 本地与发布版共用独立扩展身份，用户从 GitHub Releases 手动更新。
- **D-006 至 D-008。** 静态物品定义、实际拥有库存、计算计划分开。游戏运行时定义按 ID 优先，缺少静态目录也可运行。支持非满账号，界面与自动解密共用 `LoadoutService`；已知文件类型用对应 DECRYPT 能力计算。默认选最大 `psuPower`，保留策略接口，安装顺序受当前与目标供电限制。
- **O-016。** 设置当前走 `chrome.storage.local`，会话诊断使用 `chrome.storage.session`。设置同步尚未批准。若提案重启，先定义设置白名单、冲突策略和配额测试。缓存、身份、日志和运行状态仍保存在本地或会话。
- 未结事项集中在真实静态物品目录及分发授权、v1 到 v2 的迁移策略、真实浏览器的跨上下文覆盖和游戏实服验证。改动已批准的决策前，在此记录提案、理由和影响。

原 ADR 的批准记录（2026-11-08 的 D-001 至 D-010，2026-12-08 的 D-011）及 H8 拆分细节，可用 `git ls-tree -r --name-only c8d7087 docs/architecture` 定位，再用 `git show c8d7087:<路径>` 读取。
