[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-js-sdk

[在线文档](https://shawnden-coder.github.io/shotgrid-js-sdk/)

面向 Autodesk Flow Production Tracking（ShotGrid / Shotgun）的 TypeScript SDK，提供类型安全的链式查询、OAuth 令牌管理和接近 Python SDK 习惯的实体方法，适用于服务端工具和全栈 TypeScript 应用。

仓库中的 `shotgrid-js-sdk` 和 `shotgrid-cli` 分别位于 `packages/sdk/src/` 和 `packages/cli/src/`。两个包独立发布到 GitHub Packages，安装时使用 `@shawnden-coder` 作用域。根项目 `shotgrid-workspace` 不发布。

## 服务端：初始化一次，在路由间复用

```ts
// server/shotgrid.ts — import this provider from your server routes/services
import { ShotGridClient, createClientProvider } from '@shawnden-coder/shotgrid-js-sdk'

export const getShotGrid = createClientProvider(() => new ShotGridClient({
  baseUrl: process.env.SHOTGRID_BASE_URL!,
  auth: {
    type: 'script',
    scriptName: process.env.SHOTGRID_SCRIPT_NAME!,
    scriptKey: process.env.SHOTGRID_SCRIPT_KEY!,
  },
}))
```

```ts
// server/assets.ts
import { getShotGrid } from './shotgrid'

export async function listAssets(projectId: number) {
  return getShotGrid()
    .query('Asset')
    .where('project', 'is', { type: 'Project', id: projectId })
    .select('code', 'sg_status_list')
    .orderBy('code')
    .limit(50)
    .all()
}
```

每个 provider 在第一次调用时创建一个客户端，复用进行中的认证请求以及轮换的令牌对。请在一个公共模块中导出 provider，不要在每个处理函数或组件中重复创建。仅当站点、身份及权限范围相同时复用。[实例生命周期与多用户指引](packages/sdk/docs/client-lifecycle.zh-CN.md)。

## 前端：调用应用自己的 API

脚本密钥留在服务端。经过用户认证的应用路由检查项目访问权限，再返回数量受限的列表。仓库提供[普通 HTTP 示例](packages/sdk/examples/fullstack/server/http.ts)。

```ts
// Browser code — import only the DTO type, not the credential-bearing server module
import type { SelectedEntity } from '@shawnden-coder/shotgrid-js-sdk/types'

type AssetDto = SelectedEntity<'Asset', readonly ['code', 'sg_status_list']>

export async function loadAssets(projectId: number, signal?: AbortSignal): Promise<AssetDto[]> {
  const response = await fetch(`/api/assets?projectId=${projectId}`, { signal })
  if (!response.ok) throw new Error('Could not load assets.')
  return response.json()
}
```

需要端到端推导参数和返回类型时，可以参考 [oRPC 示例](packages/sdk/docs/fullstack.zh-CN.md)：包含输入校验、Fetch 处理器、类型化浏览器客户端，以及基于 TanStack Query 的 React hooks 和 Vue composables。这些是供应用采用的范本，不是 SDK 的必选依赖。SSR 可以直接调用同一个路由，无需向自身发送 HTTP 请求。

## 安装

在本机使用 GitHub 用户名和具备 `read:packages` 权限的个人访问令牌（classic）登录 GitHub Packages。仅将 `@shawnden-coder` 作用域指向该服务，令牌在密码提示处输入，不要提交到仓库。

以下安装命令要求 GitHub Packages 已有 SDK 版本。若尚未发布，请在仓库根目录依次运行 `pnpm install --frozen-lockfile`、`pnpm --filter shotgrid-js-sdk build` 和 `pnpm --filter shotgrid-js-sdk pack`。在应用中安装本地 `.tgz` 时，导入名为 `shotgrid-js-sdk`，不带作用域。

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install @shawnden-coder/shotgrid-js-sdk
# or
pnpm add @shawnden-coder/shotgrid-js-sdk
```

SDK 支持 Node.js 22+，为 ESM 和 CommonJS 入口提供 TypeScript 声明。

## 按习惯选择查询方式

```ts
// Fluent: immutable, lazy builders with selected-field and operand inference
const base = getShotGrid().entity('Asset').query()
  .where('project', 'is', { type: 'Project', id: 123 })

const hero = await base.where('code', 'is', 'Hero').select('code', 'project').first()
const active = await base.where('sg_status_list', 'is', 'ip').select('code').all()

// Python-style calls remain available
const same = await getShotGrid().findOne('Asset', [['code', 'is', 'Hero']], ['code', 'project'])
```

`first()` / `findOne()` 返回实体或 `null`，`all()` / `find()` 返回扁平实体数组。只有执行终结方法才会发送 HTTP 请求。查询构建器可以派生分支，但不缓存结果。大型数据集使用 `iterate()`，界面数据缓存交给应用查询库。

此外还提供带类型的 CRUD、批处理、汇总和 schema 读取。`sg.rest` 保留原始 REST 数据结构。工作室自定义字段可以通过扩展实体注册表声明。

- [使用、认证与链式 API](packages/sdk/docs/usage.zh-CN.md)
- [实例生命周期、性能与租户隔离](packages/sdk/docs/client-lifecycle.zh-CN.md)
- [HTTP、oRPC、React、Vue 与 SSR 集成](packages/sdk/docs/fullstack.zh-CN.md)
- [Python 兼容性与迁移](packages/sdk/docs/python-compatibility.zh-CN.md)
- [依赖与运行时校验](packages/sdk/docs/dependencies.zh-CN.md)
- [类型化工作流示例](packages/sdk/examples/python-compatible.ts)

## 功能范围与日志

核心运行时不依赖 oRPC、React、Vue、查询缓存或日志库。日志默认关闭，启用时也不使用 Node 专属日志库或读取环境变量。内置认证日志不记录原始错误和凭据；日志实现抛出异常不会影响请求结果。

错误保留 `cause` 以便调试，但将其设为不可枚举，减少意外序列化 Axios 配置的机会。这并不意味着可以把整个错误发给浏览器：请像示例一样返回应用定义的消息和选定字段。

`sg.files` 支持非分片附件及缩略图传输。当前高层 API 尚未覆盖完整 Python SDK、分片上传、文本搜索兼容层、过滤预设、schema 写入及 schema 转 TypeScript 生成。日期保留 API 字符串。测试使用协议范本，不连接真实 ShotGrid 站点。

## ShotGrid CLI

如果使用编程 Agent，可以[从 GitHub 安装 `shotgrid-cli` skill](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.zh-CN.md)。

CLI 是面向终端用户和 AI Agent 的独立 `kubectl` 风格命令行包。按上面的步骤登录 GitHub Packages 后，运行 `npm install -g @shawnden-coder/shotgrid-cli`，再运行 `shotgrid --help`。如需从源码运行，使用 Node.js 22+ 和仓库指定的 pnpm：

```sh
pnpm install --frozen-lockfile
pnpm --dir packages/cli build
pnpm --silent cli --help
pnpm --silent cli commands --json
pnpm --silent cli inspect update --json
pnpm --silent cli find Task -p 91 -w sg_status_list=ip --fields content,due_date --validate --json
```

顶层语义动词覆盖站点模型自省（`entities`、`explain`）、有界查询与聚合（`get`、`find`、`summarize`）、安全变更（`create`、`update`、`delete`、`revive`）、认证管理（`auth`）以及离线契约自省（`commands`、`inspect`）。使用 `-n / --dry-run`（`update` 与 `revive` 可加 `--diff`）预演变更，非交互写入需显式传 `-y / --yes`，`--read-only`（或 `SHOTGRID_READ_ONLY=1`）可锁定只读模式。

复杂嵌套过滤或 Agent 请求可将 UTF-8 JSON 保存为 `query.json`，通过 `-f query.json`（或管道 `-f -`）传入：

```json
{
  "entity": "Task",
  "fields": ["content", "task_assignees"],
  "filters": {
    "filter_operator": "all",
    "filters": [
      ["project", "is", {"type": "Project", "id": 91}],
      ["sg_status_list", "in", ["ip", "wtg"]]
    ]
  },
  "limit": 25
}
```

```sh
node packages/cli/dist/main.js find -f query.json --validate --json
```

不要将 `-f / --input` 与行内业务旗标混用。重复键、未知属性与同字段冲突操作会在联网前直接拦截。JSON 上限为 1 MiB、32 层、10000 个值。

指定 `--json`（或 `-o json`）时，成功只写 stdout，失败只写 stderr，各为单份 JSON。退出码区分输入错误（`2`）、认证错误（`3`）、只读或缺少确认（`4`）、记录不存在（`5`）、请求超时（`6`）、写入结果未知（`7`，返回只读 `verify_result` 核验命令，禁止自动重放）与 `SIGINT` 中断（`130`）。详见 [packages/cli/README.zh-CN.md](packages/cli/README.zh-CN.md) 与 [docs/cli/brief.zh-CN.md](docs/cli/brief.zh-CN.md)。

## 开发

[贡献指南](CONTRIBUTING.zh-CN.md)介绍 Biome、提交前检查、类型断言、浏览器构建和发布包检查。[模块架构](packages/sdk/docs/architecture.zh-CN.md)说明内部职责划分。

参考：[Python SDK](https://developers.shotgridsoftware.com/python-api/reference.html)、[REST API](https://developers.shotgridsoftware.com/rest-api/)。
