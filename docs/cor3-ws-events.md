# 游戏协议速查

协议名来自已观察到的 COR3 流量，载荷会随游戏版本变化。改动前先读 [GameSocketHub](../src/infrastructure/game-ws/game-socket-hub.ts)、对应 mapper 和测试。未验证的字段不要变成必填。

## 消息边界

- 游戏层使用 Engine.IO / Socket.IO 帧和 MessagePack。文本事件常以 `42` 开头，发送使用 `["event", { event: { name, action }, data }]`；接收解析游戏命名空间、动作、数据和错误。不要假定每个响应都带可用的请求 ID。
- 普通请求按动作串行，实际发送后绑定 socket。有明确资源 ID 时校验 ID。切换连接丢弃未发送帧，对已发送但未确认的帧返回未知结果。旧连接的推送不更新当前缓存；空 ACK 在同 socket 上仍依赖动作匹配。
- 扩展消息有独立协议。MAIN ↔ content 见 [window transport](../src/infrastructure/bridge/window-transport.ts)。content ↔ background 见 [tab envelope](../src/contracts/tab.ts) 和 [命令/通知 schema](../src/contracts/tab-commands.ts)。UI ↔ background 见 [bridge envelope](../src/contracts/bridge.ts) 和 [Chrome transport](../src/infrastructure/bridge/chrome-runtime-transport.ts)。
- 增加游戏用例时，先在协议边界适配帧并验证返回数据，再通过现有端口接入 application。从需要该能力的上下文接线，跨层变更增加对应的契约或回归测试。日志使用脱敏样本。

## 常用游戏事件

| 命名空间 | 维护时关注 |
| --- | --- |
| `market`、`desktop`、`minigames` | `market` 的 `get.options`、`get.lots`、`get.jobs` 分别更新快照组件。`desktop:decrypt.file` 的 ACK 可能先到，另有 `minigames:start.minigame` 启动或锁定回包。期限需来自同连接上对应请求的可信游戏字段。 |
| `network-map`、`sai` | `get.map` 提供路由与维护视图，维护推送经 content 转为 `V2_MAINTENANCE_STARTED`。 |
| `mail` | `get.state` 与 `update.state` 提供邮件状态，`claim.all` 和 `claim.item` 用于领取。领取前检查仓库余量，按来源及 `sourceId` 识别奖励。 |
| `stash`、`gameplay` | `stash:sort` 是服务端排序。排序桌仍有格子或物品时先 `close.sorting-table`，结合 `gameplay:update.state` 的阻塞状态判断。布局由游戏决定。 |
| `expeditions` | `configure` 与 `launch` 必须用相同的 `hasInsurance`。`open.container` 确认收款后奖励走邮件。奖励可以是扁平物品，或带收集标记的嵌套物品。 |
| `drone-missions` | `get.options` 给任务和电量；`event` 提供待答决策，`resolve.event` 使用 `missionId`、`eventId`、`optionId`；`completed` 后按任务来源找邮件。事件模板 ID 可跨任务复用。 |

奖励与库存入口见 `src/application/{mail,inventory,expeditions,drone}/`。历史抓包字段可用 `git show c8d7087:docs/cor3-ws-events.md` 查看。
