# COR3 Helper 2.0 — Salta 分支

[English](./README.md) · **简体中文**

这是一个用于 [cor3.gg](https://cor3.gg) 的 Chrome 扩展，可监控市场、任务、远征、日常任务、库存与配装，并提供可选自动化。

当前 `v2` 分支包含 **2.0 发布线**。它不是稳定的 v1 扩展。

> **个人分支：** [SaltApocalypse/cor3-helper](https://github.com/SaltApocalypse/cor3-helper)，基于 [Femtoce11/cor3-helper](https://github.com/Femtoce11/cor3-helper)。并非上游官方发布。
>
> - 本分支发布页：<https://github.com/SaltApocalypse/cor3-helper/releases>
> - 上游项目：<https://github.com/Femtoce11/cor3-helper>

## 当前状态

- 版本：发布版见 `package.json` 的 `version` + `cor3Fork.releaseLabel`；本地构建追加 `cor3Fork.build`
- 分支：`v2`
- 架构：分层、强类型的 2.0 重写（domain / application / infrastructure / contexts）
- 构建输出：`dist/`（Manifest V3）
- 验证状态：`2.2.1-salta.382` 下 typecheck、lint、Vitest（159 个文件 / 1373 个测试）和构建均通过；PR 会运行同样的 CI 检查
- 已知缺口：静态物品目录仍需真实模块转储，后台/内容/portal 与 UI 渲染测试仍不完整，签名自更新流程仍需真实浏览器验证

## 环境要求

- Node.js 24+
- npm 11+
- Chrome 120+（Chromium；完整界面可在侧边栏或独立窗口中运行）

## 构建

```bash
npm install
npm run build       # -> dist/
```

加载扩展：

1. 打开 `chrome://extensions`
2. 开启 **开发者模式**
3. 点击 **加载已解压的扩展程序**，选择 `dist/` 目录
4. 打开 <https://cor3.gg>

压缩构建：

```bash
npm run build:min
```

## 自更新

对于解压/开发者安装，扩展提供带签名的用户驱动更新：

1. 从设置页或欢迎弹窗打开更新页。
2. 选择扩展安装目录并授予写入权限。
3. 扩展验证 Ed25519 签名的 `checksums.json`，从 `v2` 分支下载 `bundle.tar.gz`，暂存文件并重载。

更新不会静默执行，不会新增 Chrome 权限，也不使用 GitHub Release 附件（其重定向 host 不在权限内）。需要支持 File System Access 的 Chromium 浏览器和可写安装目录。信任链、回滚和密钥轮换见 [自更新设计](./docs/architecture/cor3-helper-2.0-self-update-design.md)。

## 发布

发布由 tag 驱动：修改 `package.json` 的 `version`，推送匹配的 tag，GitHub Actions 会自动构建并发布 `COR3 Helper v<version>-salta.zip` 和 `SHA256SUMS.txt`。同一工作流还会构建并签名自更新包，发布到 `v2` 的 `bundles/<version>/`。

```bash
# package.json: "version": "2.2.0"
git add package.json
git commit -m "chore(release): v2.2.0-salta"
git tag v2.2.0-salta
git push origin v2
git push origin v2.2.0-salta
```

tag 必须等于 `<version>-<cor3Fork.releaseLabel>`。本地构建使用 `<version>-salta.<build>`；发布版使用 `<version>-salta`。两者共用 `COR3 Helper 2.0` 身份和扩展 key。

自更新包使用 CI secret `RELEASE_SIGNING_KEY` 签名；如果未配置该 secret，工作流会跳过自更新包发布，Release 仅提供手动下载。

## 常用命令

| 命令 | 用途 |
|---|---|
| `npm run build` | 构建到 `dist/` |
| `npm run build:min` | 压缩构建 |
| `npm run typecheck` | 严格 TypeScript 检查 |
| `npm run lint` | 对 `src/` 运行 oxlint |
| `npm test` | 运行 Vitest 单元测试 |
| `npm run format` | 使用 Prettier 格式化源码 |
| `npm run clean` | 删除 `dist/` 与 `dist-tools/` |
| `npm run bump:build` | 功能性更新时递增 `cor3Fork.build` |
| `npm run check:permissions` | 检查 manifest 是否新增了冻结基线之外的权限 |
| `npm run release:bundle` | 生成确定性的自更新 `bundle.tar.gz` 与 `checksums.json` |
| `npm run release:sign` | 使用 Ed25519 签名/验证 release checksums |
| `npm run release:rotate-key` | 生成发布密钥对并输出轮换步骤 |
| `npm run catalog` | 构建/校验静态物品目录 CLI |

## 目录结构

```
src/
  kernel/          Result、ID、时钟等基础类型
  contracts/       Zod 边界 schema（bridge、storage、game、tab）
  domains/         纯领域模型与规则
  application/     用例与端口
  infrastructure/  Chrome、存储、WebSocket、日志适配器
  contexts/        background、content、main-world、popup、sidepanel、devtools、update
  ui/              Preact 组件、hooks、view models、i18n、更新页
  html/            Popup / 侧边栏 / DevTools / 更新页 HTML 与 CSS
  tools/           目录 CLI、发布打包/签名与开发工具
build.js           esbuild 构建脚本
manifest.json      Manifest V3 源文件（构建时注入版本号）
```

`dist/` 为生成目录，已被 git 忽略。

## 文档入口

- [架构说明](./ARCHITECTURE.md)
- [模块状态](./MODULES.md)
- [架构决策记录](./docs/architecture/cor3-helper-2.0-architecture-decision-record.md)
- [自更新设计](./docs/architecture/cor3-helper-2.0-self-update-design.md)
- [H8 后台拆分设计](./docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md)
- [设置同步评估](./docs/architecture/cor3-helper-2.0-settings-sync-assessment.md)
- [静态物品目录生成](./catalog/README.md)
- [安全说明](./docs/security.md)

## 参与开发

请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [AGENTS.md](./AGENTS.md)，其中包含模块边界、硬性规则和完成标准。

## 免责声明

本扩展与 cor3.gg、Fragmentary Order、Rant Gaming Studios 无任何关联、合作或背书关系。

自动化行为可能被游戏开发者检测到，并可能导致账号风险。启用功能前请确认其作用。作者不对使用后果承担责任。

## 许可证

见 [LICENSE](./LICENSE)。
