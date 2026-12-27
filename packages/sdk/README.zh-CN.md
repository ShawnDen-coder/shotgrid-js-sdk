[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-js-sdk

面向 **Autodesk Flow Production Tracking（ShotGrid / Shotgun）** 的 TypeScript SDK，提供类型安全的链式查询、OAuth 令牌管理和贴近 Python SDK 习惯的实体方法，适用于 Node.js 22+ 服务端工具、管线脚本和全栈 TypeScript 应用。

- 同时提供 **ESM + CommonJS** 产物与完整 TypeScript 声明
- **不可变、惰性求值**的链式查询，支持按选定字段推导返回类型
- **单一运行时依赖**（`axios`）——不捆绑 oRPC、React、Vue、Zod 或日志库
- 提供纯类型子路径 `shotgrid-js-sdk/types`，方便浏览器端安全共享 DTO 类型

## 安装

直接从 **npmjs.org** 安装，无需登录或配置令牌：

```sh
npm install shotgrid-js-sdk
# or
pnpm add shotgrid-js-sdk
```

> **GitHub Packages 镜像：** 本包同时发布为 `@shawnden-coder/shotgrid-js-sdk`。注意 GitHub Packages 的 npm 源即便对公开包也强制要求带 `read:packages` 权限的 Token 鉴权：
>
> ```sh
> npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
> npm install @shawnden-coder/shotgrid-js-sdk
> ```

> **从源码打包安装？** 在仓库根目录依次运行 `pnpm install --frozen-lockfile`、`pnpm --filter shotgrid-js-sdk build` 和 `pnpm --filter shotgrid-js-sdk pack`，再安装生成的本地 `.tgz`。

## 快速开始（服务端）

每个站点与身份导出一个共享的客户端 provider，在路由、服务和后台任务间复用，以共享进行中的认证和轮换令牌对：

```ts
// server/shotgrid.ts
import { ShotGridClient, createClientProvider } from 'shotgrid-js-sdk'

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

请勿在每次请求处理函数或前端组件内重新调用 `createClientProvider(...)`。仅当站点、身份和权限范围相同时复用。详见 [客户端生命周期与租户隔离](docs/client-lifecycle.zh-CN.md)。

## 保持凭据不进入浏览器

请将 ShotGrid 密钥留在服务端，通过受限的应用接口向前端提供数据。前端只从 `/types` 子路径导入类型：

```ts
// 浏览器端代码 —— 编译后擦除，不打包任何 SDK 运行时代码
import type { SelectedEntity } from 'shotgrid-js-sdk/types'

type AssetDto = SelectedEntity<'Asset', readonly ['code', 'sg_status_list']>

export async function loadAssets(projectId: number, signal?: AbortSignal): Promise<AssetDto[]> {
  const response = await fetch(`/api/assets?projectId=${projectId}`, { signal })
  if (!response.ok) throw new Error('Could not load assets.')
  return response.json()
}
```

仓库 [`examples/fullstack/`](examples/fullstack) 提供普通 HTTP、**oRPC**、**React Query**、**Vue Query** 与 **SSR** 的可运行范本。详见 [全栈集成](docs/fullstack.zh-CN.md)。

## 核心能力一览

| 能力 | 示例 | 说明 |
| --- | --- | --- |
| 链式查询 | `sg.query('Asset').where('code', 'is', 'Hero').select('code').first()` | 不可变、惰性执行、不做隐式缓存 |
| Python 风格读取 | `sg.findOne('Asset', [['code', 'is', 'Hero']], ['code'])` | 提供 `find`、`findOne`、`iterate` |
| 写操作 | `sg.create(...)`、`sg.update(..., modes?)`、`sg.delete(...)`、`sg.revive(...)` | 支持多实体 `set` / `add` / `remove` 模式 |
| 批处理与聚合 | `sg.batch(requests)`、`sg.summarize(entity, filters, fields, options)` | 原子 REST 批处理与服务端汇总 |
| Schema 读取 | `sg.schema.entityRead()`、`sg.schema.fieldRead('Asset')` | 自动去掉 REST 外层结构 |
| 动态实体 | `sg.dynamic.findOne(entityName, filters, fields)` | 用于运行时或自定义实体名 |
| 非分片文件 | `sg.files.upload(...)`、`sg.files.downloadThumbnail(...)` | 独立签名上传，不携带站点令牌 |
| 原始 REST | `sg.rest.search('assets', { filters: [] })` | 保留原始响应结构与 REST 端点名 |

```ts
// 基于公共构建器派生不同查询，互不修改原对象
const projectAssets = getShotGrid()
  .query('Asset')
  .where('project', 'is', { type: 'Project', id: 123 })

const hero = await projectAssets.where('code', 'is', 'Hero').select('code', 'project').first()
const inProgress = await projectAssets.where('sg_status_list', 'is', 'ip').select('code').all()
```

- `first()` / `findOne()` 返回扁平实体或 `null`。
- `all()` / `find()` 返回扁平实体数组。
- 只有调用终结方法（`all`、`first` 或 `iterate`）才会发出 HTTP 请求。
- 大结果集请用 `iterate()` 流式读取；界面数据缓存请交给 TanStack Query 等应用层方案。

## 错误处理、日志与功能边界

- **错误**：HTTP 与认证错误抛出 `ShotGridClientError`（`kind: 'http_error' | 'auth_failed' | 'unexpected'`）；独立令牌交换抛出 `AuthServiceError`。`cause` 设为不可枚举以降低意外序列化风险，但仍请勿把原始错误直接返给浏览器。
- **日志**：默认静默，通过 `logger` 选项按需接入。不依赖 Node 日志库，也不读取环境变量；内置认证日志不记录原始错误和凭据，日志回调抛错不会影响业务请求。
- **重放安全**：`authReplay` 默认 `'always'`（401 后最多恢复一次）。对单次写入建议设为 `'read-only'` 或 `'never'`。网络或服务端写入错误绝不自动重放。
- **当前范围**：`sg.files` 仅覆盖非分片附件与缩略图。暂不覆盖分片上传、文本搜索兼容层、过滤预设、Schema 写入和 Schema 转 TypeScript 生成。日期保持 API 字符串。测试基于协议样本，不连接真实站点。

## 专题文档

- [使用、认证与链式查询](docs/usage.zh-CN.md)
- [客户端生命周期、性能与租户隔离](docs/client-lifecycle.zh-CN.md)
- [全栈集成（HTTP、oRPC、React、Vue、SSR）](docs/fullstack.zh-CN.md)
- [Python 兼容性与迁移指南](docs/python-compatibility.zh-CN.md)
- [运行时依赖与校验边界](docs/dependencies.zh-CN.md)
- [模块架构](docs/architecture.zh-CN.md)
- [类型化工作流示例](examples/python-compatible.ts)

需要命令行工具或 Pi coding agent 插件？请前往 [仓库首页](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.zh-CN.md)。
