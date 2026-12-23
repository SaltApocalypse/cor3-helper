# 自动化维护指南

## 生命周期与状态

- 先同步注册闹钟、游戏通知和桥接入口，再等待同一个后台恢复 Promise。恢复失败要能重试。调度、快照与锁的状态由后台持有，面板负责显示和发出请求。
- 共享 `NetworkOperationQueue` 串行化会修改游戏端点等共享状态的工作。按 0／1 个游戏页设计。操作开始时绑定唯一主文档，重载、关闭或失效后停止该批次。新文档就绪后重新检查。入口见 [标签页端口](../../src/infrastructure/auth/chrome-tabs-message-port.ts)。
- 协调器通过 [run-guard.ts](../../src/contexts/background/automation/run-guard.ts) 租约避免重叠，各自控制批次生命周期。新状态使用版本化存储与 [automation-state.ts](../../src/contracts/automation-state.ts) schema，保留未知字段兼容降级。任务锁单独兼容旧格式。
- 服务端推送带接收时间。`PushSnapshot` 支持新鲜度判断，降级读应记录原因和缓存年龄。推送独有的字段由后台合并进 UI 视图。去重使用完整业务身份与有效期，例如无人机 `missionId:eventId`，远征 `expeditionId:messageId`。
- 普通临时传输错误用 [failure.ts](../../src/application/automation/failure.ts)。可能已生效的 `Complete` 单独判定。响应超时或连接断开时先对账。

## 市场任务与解密

1. `AutoJobsCoordinator` 负责市场读取、快照与周期刷新。后台启动、面板打开、游戏就绪可触发必要的读取。开启 Auto Finish 后由后台计划首轮。手动执行、到期复核和页面恢复走同一网络队列，执行前重查设置和页面状态。
2. 冷却与复查依据保存在 `JobLockRegistry`，按 `marketKey + jobId` 索引并记录已知的 `resetAt`。`AutoFinishCoordinator` 从全部待检记录重建最早闹钟，保留未参与本轮的市场计划。到期后重读相关市场并对账。手动 `forceRefresh` 扩大读取范围，仍须通过锁与完成保护。
3. 任务顺序执行。可交付任务走独立 `Complete` 路径。其他任务根据实时市场和网络状态做预检、接单、作业、交付。解密用同一游戏连接上的启动回包确认锁定期限。窗口仍开或状态未知时暂停派发并安排复查；只有明确的游戏冷却才写锁。交付条件滞后时先读任务和文件，确认仍加密且窗口安全后才允许一次受控重开。
4. 自动与手动交付均先持久化意图。故障后遗留的 `claiming`、结果未知记录及独立完成存储均参与保护。使用新鲜的游戏状态和可信市场周期对账，缓存的可交付状态不足以解除保护。自动路径可用完成存储保存备用意图，意图写入失败则停止发送。
5. 用户取消、禁用、小游戏保护暂停和页面恢复分别处理。保护暂停需保留到期计划。曾有回归把暂停当作取消，导致虽然记录了解锁时间，闹钟却未注册；修改收尾或普通刷新时应覆盖这个场景。
6. 「【实验性】自动处理服务器问题」默认关闭。日志下载／删除、数据下载和 IP 清理，只有在读取成功且无匹配目标时才尝试。扩展使用已拥有且匹配服务器类型的 SEARCH 配装，按市场、任务及周期记录一次搜索，再读任务资源。搜索可能触发维护，能否刷新目标仍取决于游戏。

入口：[调度](../../src/contexts/background/automation/auto-finish.ts) · [任务锁](../../src/contexts/background/automation/job-locks.ts) · [单任务执行](../../src/application/auto-job/execution-service.ts) · [交付对账](../../src/application/auto-job/job-state-reconciler.ts) · [生命周期测试](../../src/contexts/background/automation/auto-finish-lifecycle.test.ts)

现场报告“解密文件锁定”时，核对同次运行的真实冷却回包、第一条求解失败、窗口状态、路由和重载顺序。单独一条 `desktop:decrypt.file` 超时只能说明没确认结果。历史版本存在把开窗等待写成本地锁的路径。可用同账号、同装备、同类新鲜任务做对照，每轮只启用一个扩展，并记录版本、任务、小游戏、完整脱敏日志和游戏倒计时。Relay 使用了不同的求解和中断恢复逻辑，已有比较缺少用户现场日志与同条件成功率。实服冷却回包形态与计时仍待复核。[Relay 对照版本](https://github.com/RedeatI/cor3-relay/tree/v2.5.0-relay)

## 其他自动化约束

- **无人机。** `drone.view` 把待答决策推送与 `get.options` 合并。成功发送决策后 MAIN world 会清本地事件，清空缓存不能证明游戏接受。改视图或去重时看 [无人机契约测试](../../src/contexts/drone-event-contract.test.ts)。
- **远征。** `EVENT` 占槽。按 `occupyingExpeditions` 读取归一化后的 active 清单，归档只由映射器提升仍在运行的行。发车前复核槽位。收款跳过与占槽在服务端返回矛盾标记时可能分歧，先用 `readyUnclaimed` 日志核对。玄机蛋条件、奖池和持久化见 [mystery-egg.ts](../../src/application/expeditions/mystery-egg.ts) 与 [远征周期](../../src/contexts/background/automation/expedition-cycle.ts)。
- **贵重品维护。** 后台订阅维护事件，搜索、出售及维护操作共用网络队列。改动从 [valuable.ts](../../src/contexts/background/automation/valuable.ts)、[seller.ts](../../src/application/valuable/seller.ts) 和 [维护监视器](../../src/application/valuable/maintenance-monitor.ts) 入手，核对取消、进度、服务端状态和对市场路线的影响。
