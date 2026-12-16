# AGENTS.md — cor3-helper (v2)

## 先读

- [架构速读](./docs/architecture/README.md) 覆盖分层、入口、模块和决策。涉及自动化或游戏协议时，按需读 [自动化维护指南](./docs/architecture/automation.md) 或 [游戏协议速查](./docs/cor3-ws-events.md)。
- 扩展源码在 `src/`，开发构建输出到 `dist/`。`v2` 是 2.0 重写分支。通过 `main`、`experimental` 或 `v2` 祖先提交查找 v1 行为，禁止移植旧源码及静态路径表。

## 硬性规则

1. 新源码使用严格 TypeScript（`.ts` / `.tsx`）。领域层不访问 Chrome、DOM、WebSocket、fetch 或 IndexedDB。
2. Application 依赖端口，UI 使用 Preact 并通过门户调用能力。上下文手动组装依赖。禁止全局事件总线和 service locator。
3. 外部数据只在边界用 Zod 校验。禁止持久化 bearer token。日志和导出必须脱敏 token、JWT、cookie 和 session ID。
4. 架构决策变更需在 [架构指南](./docs/architecture/README.md#长期决策adr) 记录 ADR 或待决事项。
5. 每次修改 `src/` 都必须先运行 `npm run bump:build` 增加 `cor3Fork.build` 再构建。确认 `dist/manifest.json` 的 `version_name` 为 `<version>-<releaseLabel>.<build>`。仅改文档无需递增。

## 完成标准

```bash
npm run typecheck
npm test
npm run lint
npm run build
```

压缩构建用 `npm run build:min`。替换功能时核对原有行为。跨模块改动更新相应指南。

## 发布规范

本节适用于受本仓库维护者委托的开发 Agent。贡献者按 [CONTRIBUTING.md](./CONTRIBUTING.md) 提交变更。

- 日常开发和验证期间把改动留在工作区。只有用户明确要求发布新版本时，才按改动内容和依赖关系分批提交。所有批次提交完成后，再打发布 tag、推送并创建 GitHub Release 草稿。
- 用户要求推送新版本时，按 [SemVer](https://semver.org/lang/zh-CN/) 和本次实际改动选择 `package.json` 的 `主版本.次版本.修订号`，同步更新 `package-lock.json`。向下兼容修复及日常小改动通常递增修订号，新增向下兼容功能或弃用公共能力考虑次版本，不兼容变更按主版本处理。**拟递增次版本时，先向用户提交拟用版本号和理由，获批后再改版本、打 tag 和推送。** 主版本变更须核对发布 workflow 的 tag 匹配范围。
- 默认交付 GitHub Release **草稿**。现有 workflow 用 `v<version>-<releaseLabel>` 的 tag 构建并上传 ZIP，tag 和发行包版本省略本地构建计数。只推本次 tag。草稿保留待维护者发布，公开发布须有用户明确要求。
- 草稿正文只写简短、面向用户的变更要点。Markdown 用单层列表，每项开头用行内代码显示分类符号，`+` 新增、`-` 删除、`*` 更新。若无法保留分类符号，则统一使用 `+` 无序列表项。省略多级标题与自动生成的流水账。等 workflow 生成草稿和 ZIP 后，可使用 `gh release edit "$release_tag" --notes-file RELEASE_NOTES.md --draft` 替换自动说明，确认草稿状态、正文和附件。
