[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-js-sdk

[在线文档](https://shawnden-coder.github.io/shotgrid-js-sdk/)

面向 **Autodesk Flow Production Tracking（ShotGrid / Shotgun）** 的 TypeScript 工具集。仓库采用三包 Monorepo 结构，提供核心 SDK、终端与 AI Agent 命令行工具，以及 Pi coding agent 插件。

```mermaid
flowchart LR
  SDK["shotgrid-js-sdk<br/>核心 TypeScript SDK"]
  CLI["shotgrid-cli<br/>终端与 Agent CLI"]
  PI["pi-shotgrid<br/>Pi coding agent 插件"]
  SG["ShotGrid REST API v1.1"]

  SG <--> SDK
  SDK --> CLI
  CLI -.->|"调用 shotgrid 可执行文件"| PI
```

三个包各自独立维护版本，同时发布到 **npmjs.org**（无作用域、免登录直接安装）和 **GitHub Packages**（`@shawnden-coder/*` 镜像）。根项目 `shotgrid-workspace` 为私有工作区，不会发布。

## 选择合适的包

| 使用场景 | 推荐包 | 文档入口 |
| --- | --- | --- |
| 编写服务端脚本、管线工具或全栈 TypeScript 应用 | [`shotgrid-js-sdk`](packages/sdk/README.zh-CN.md)（`1.2.0`） | [SDK 使用指南](packages/sdk/docs/usage.zh-CN.md) |
| 在终端或任意 AI Agent 中查 Schema、筛选记录并安全写入 | [`shotgrid-cli`](packages/cli/README.zh-CN.md)（`0.3.0`） | [安装 Skill](docs/cli/install-skill.zh-CN.md) · [设计说明](docs/cli/brief.zh-CN.md) |
| 在 Pi coding agent 内直接操作 ShotGrid，自带表格/关系图与写入审批 | [`pi-shotgrid`](packages/pi-shotgrid/README.zh-CN.md)（`0.1.0`） | [Pi 插件指南](packages/pi-shotgrid/README.zh-CN.md) |

## 快速开始

三个包均要求 **Node.js 22+**，可直接从 **npmjs.org** 安装，无需任何登录或令牌。

### TypeScript SDK

```sh
npm install shotgrid-js-sdk
```

```ts
import { ShotGridClient, createClientProvider } from 'shotgrid-js-sdk'

export const getShotGrid = createClientProvider(() => new ShotGridClient({
  baseUrl: process.env.SHOTGRID_BASE_URL!,
  auth: {
    type: 'script',
    scriptName: process.env.SHOTGRID_SCRIPT_NAME!,
    scriptKey: process.env.SHOTGRID_SCRIPT_KEY!,
  },
}))

const assets = await getShotGrid()
  .query('Asset')
  .where('project', 'is', { type: 'Project', id: 123 })
  .select('code', 'sg_status_list')
  .limit(50)
  .all()
```

认证方式、前后端安全边界、CRUD、聚合、文件传输和动态实体详见 [SDK README](packages/sdk/README.zh-CN.md)。

### ShotGrid CLI

```sh
npm install -g shotgrid-cli
shotgrid entities -p 91
shotgrid find Task -p 91 -w sg_status_list=ip --fields content,due_date
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff
```

完整命令表、`-f/--input` JSON 规则、退出码、登录 profile 和安全策略详见 [CLI README](packages/cli/README.zh-CN.md)。使用其他编程 Agent 时，可参考 [安装 `shotgrid-cli` skill](docs/cli/install-skill.zh-CN.md)。

### Pi coding agent 插件

```sh
# 先安装 shotgrid-cli，再直接从 npmjs.org / Pi 插件市场安装：
pi install npm:pi-shotgrid
```

在 Pi 中可直接使用结构化 `shotgrid` 工具，或输入 `/sg-find`、`/sg-graph`、`/sg-update`、`/sg-ro` 等斜杠命令。本地源码安装、`.pi-shotgrid.json` 配置与审批策略详见 [Pi 插件 README](packages/pi-shotgrid/README.zh-CN.md)。

> **需要使用 GitHub Packages 镜像？** 三个包也会同步发布为 `@shawnden-coder/*`。注意 GitHub Packages 的 npm 源即便对公开包也强制要求带 `read:packages` 权限的 Token 登录，普通用户优先使用上方 npmjs.org 安装即可。具体镜像命令见各包 README。

## 仓库目录

```text
packages/
  sdk/            核心 TypeScript SDK、专题文档、示例与测试
  cli/            kubectl 风格 ShotGrid CLI 与测试
  pi-shotgrid/    Pi 插件扩展、内置 Skill、Prompt 模板与测试
docs/
  cli/            CLI Skill 安装指南与设计说明
  site/           中英双语 Rspress 文档站
skills/
  shotgrid-cli/   权威 Skill 源文件（与 pi-shotgrid 内置副本保持完全一致）
verification/     三个包共用的脱敏样本、TLA+ 模型与 Lean 4 证明
scripts/          依赖边界、文档校验、打包测试与发布脚本
```

## 本地开发

请使用 Node.js 22 以及根 `package.json` 中指定的 pnpm 版本：

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm docs:check
pnpm lint:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm test:package
```

运行 `pnpm docs:dev` 可在本地预览双语文档站；运行 `pnpm formal` 可校验 TLA+ 与 Lean 4 模型（详见 [verification/README.zh-CN.md](verification/README.zh-CN.md)）。协作规范与独立发版流程见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)。

参考：[ShotGrid Python API](https://developers.shotgridsoftware.com/python-api/reference.html) · [ShotGrid REST API](https://developers.shotgridsoftware.com/rest-api/)
