[English](README.md) · [简体中文](README.zh-CN.md)

# pi-shotgrid

面向 **`shotgrid-cli`** 的完整 [Pi coding agent](https://github.com/badlogic/pi-mono) 插件。提供结构化 `shotgrid` 工具、16 个斜杠命令、内置 Skill 与 Prompt 模板、Markdown/Mermaid 渲染，以及 fail-closed 的 Diff 预演审批机制。

本包以 `pi-package` 关键词和 `pi` 清单发布到 **npmjs.org**，可在 [Pi 插件市场（pi.dev/packages）](https://pi.dev/packages) 中检索并安装。

## 前置条件

请另行安装 **`shotgrid-cli`**（本插件通过外部 `shotgrid` 可执行文件工作，自身没有任何 npm 运行时依赖）：

```sh
npm install -g shotgrid-cli
shotgrid --version
```

如果 `shotgrid` 不在 `PATH` 中，请通过 `SHOTGRID_CLI_BIN` 或 `.pi-shotgrid.json` 指定路径。认证配置见 [CLI README](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/packages/cli/README.zh-CN.md)。

## 安装

需要 **Node.js 22+**。

### 从 npmjs.org / Pi 插件市场安装

```sh
pi install npm:pi-shotgrid
```

> **GitHub Packages 镜像：** 本包同时发布为 `@shawnden-coder/pi-shotgrid`。注意 GitHub Packages 的 npm 源即便对公开包也强制要求带 `read:packages` 权限的 Token 鉴权：
>
> ```sh
> npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
> pi install npm:@shawnden-coder/pi-shotgrid
> ```

### 从本地源码安装

```sh
pi install ./packages/pi-shotgrid
```

或者仅在当前会话临时加载：

```sh
pi -e ./packages/pi-shotgrid/extensions/index.ts
```

## 结构化 `shotgrid` 工具（面向模型）

通过 `pi.registerTool(...)` 注册，让模型用结构化参数调用 ShotGrid，彻底告别 shell 转义问题：

```json
{
  "command": "find",
  "target": "Task",
  "args": ["-w", "sg_status_list=ip", "--fields", "content,task_assignees"],
  "format": "table"
}
```

| 参数 | 用途 |
| --- | --- |
| `command`（必填） | CLI 命令，如 `entities`、`explain`、`get`、`find`、`summarize`、`create`、`update`、`delete`、`revive`、`commands`、`inspect`、`auth status` |
| `target` | 可选目标，如 `Task`、`Task/123`、`Task.sg_status_list` |
| `args` | 可选 CLI 旗标数组 |
| `input` | 结构化 JSON 对象，通过临时 UTF-8 文件（`-f`）传入，避免 PowerShell/Bash 引号问题 |
| `dryRun` / `diff` | 自动追加 `-n` / `--diff`，用于安全预演 |
| `format` | `auto` / `table`（默认 Markdown 表格）、`graph`（追加 Mermaid `flowchart LR` 实体关系图）或 `json`（原始 JSON） |

无论展示格式如何，解析后的 JSON 始终保留在 `details.data` 中。

## 斜杠命令

### 内置上下文命令（3 个）

| 命令 | 用途 |
| --- | --- |
| `/sg-ro [on\|off\|status]` | 在 `SG:RO`（默认只读）与 `SG:RW`（写入审批）之间切换 |
| `/sg-project <id\|clear>` | 设置或清除默认项目 ID（自动注入到作用域命令） |
| `/sg-status` | 查看当前 CLI 路径、模式与默认项目 ID |

### 声明式 CLI 命令（13 个，可在 `extensions/config.ts` 定制）

| 分组 | 命令 | 行为 |
| --- | --- | --- |
| 自省与认证 | `/sg-auth`、`/sg-commands`、`/sg-inspect <command>` | 检查认证状态并查看离线命令契约 |
| Schema 与读取 | `/sg-entities`、`/sg-explain <Entity>[.<field>]`、`/sg-get <Entity/ID>`、`/sg-graph <Entity/ID>`、`/sg-find <Entity>`、`/sg-summarize <Entity>` | 自动为作用域命令注入 `-p <projectId>`、为 `/sg-find` 注入 `--limit 10`；`/sg-graph` 强制输出 Mermaid 关系图 |
| 安全写入 | `/sg-create`、`/sg-update`、`/sg-delete`、`/sg-revive` | `SG:RO` 下直接拦截；`SG:RW` 下先在线预演/Diff，经 `ctx.ui.confirm(...)` 确认后才追加 `-y` 执行 |

## 安全策略与边界

```mermaid
flowchart TD
  Call["tool / slash / bash 调用"]
  Opaque{"不透明包装命令<br/>（eval / iex / node -e 等）？"}
  Read{"只读命令或预演旗标？"}
  RO{"处于 SG:RO 模式？"}
  UI{"有可用交互 UI？"}
  Preview["执行 dry-run / diff 预演"]
  Confirm{"用户确认？"}
  Block["拦截（fail-closed）"]
  Allow["允许执行"]

  Call --> Opaque
  Opaque -->|是| Block
  Opaque -->|否| Read
  Read -->|是| Allow
  Read -->|否| RO
  RO -->|是| Block
  RO -->|否| UI
  UI -->|否| Block
  UI -->|是| Preview --> Confirm
  Confirm -->|是| Allow
  Confirm -->|否| Block
```

- **默认 fail-closed**：启动时默认处于 `SG:RO`。任何非法的 `defaultReadOnly` 或 `SHOTGRID_GUARD_READ_ONLY` 值都会回退为 `true`。
- **`bash` 拦截**：模型直接通过 `bash` 调用 `shotgrid` 也会经过同一套策略内核，并拦截不透明包装（`eval`、`iex`、`xargs`、`powershell -c`、`node -e` 等）。
- **非交互安全**：写入必须具备 `ctx.hasUI`，无界面会话不会自动放行写操作。
- **禁止越权覆写**：处于 `SG:RO` 时，无法通过命令旗标关闭只读保护。

## 配置

优先级（从低到高）：内置默认值 → 工作区 `.pi-shotgrid.json` → `shotgridExtension(pi, overrides)` → 环境变量。

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `SHOTGRID_CLI_BIN` | 覆盖 CLI 可执行文件路径（默认 `shotgrid`） |
| `SHOTGRID_GUARD_READ_ONLY` | `1`/`true` 启用 `SG:RO`；`0`/`false` 启动为 `SG:RW`；非法值 fail-closed 回退为 `true` |
| `SHOTGRID_DEFAULT_PROJECT` | 默认项目 ID（正整数） |

### `.pi-shotgrid.json` 示例

```json
{
  "cli": {
    "executable": "shotgrid",
    "defaultFindLimit": 10,
    "defaultFormat": "auto",
    "autoApplyProject": true
  },
  "policy": {
    "defaultReadOnly": true,
    "defaultProjectId": 91
  }
}
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `cli.executable` | `"shotgrid"` | 可执行文件名或路径 |
| `cli.prefixArgs` | `[]` | 子命令前的前置参数（例如用 `"node"` 运行源码时传 `["packages/cli/dist/main.js"]`） |
| `cli.discoveryTimeoutMs` | `5000` | 离线 `commands` / `inspect` 超时毫秒数 |
| `cli.commandTimeoutMs` | `30000` | 读取/预演命令超时毫秒数 |
| `cli.inspectConcurrency` | `4` | `inspect <cmd> --json` 最大并发数 |
| `cli.defaultFindLimit` | `10` | `find` 省略 `--limit` 时自动注入的上限（比 CLI 默认 `25` 更收紧） |
| `cli.maxOutputChars` | `1200` | 纯文本兜底截断长度（tool 返回至少允许 `4000`） |
| `cli.defaultFormat` | `"auto"` | `"auto"`、`"table"`、`"graph"` 或 `"json"` |
| `cli.autoApplyProject` | `true` | 在作用域命令上自动追加 `-p <projectId>` |
| `policy.defaultReadOnly` | `true` | 仅显式布尔值 `false` 才关闭只读模式 |
| `policy.defaultProjectId` | 未设置 | 会话初始默认项目 ID |
| `policy.extraProtectedVerbs` | `[]` | 额外视为写操作的命令动词 |

## 内置 Skill 与 Prompt 模板

- `skills/shotgrid-cli/SKILL.md` —— 与仓库根 `skills/shotgrid-cli/SKILL.md` 完全一致（由 `pnpm docs:check` 校验防漂移）
- `prompts/sg-triage.md`（`/sg-triage`）—— 汇总并排查项目待办与阻塞任务
- `prompts/sg-review-change.md`（`/sg-review-change`）—— 先查字段 Schema 并预演安全 Diff，再请用户确认

## 开发与验证

在仓库根目录执行：

```sh
pnpm --filter pi-shotgrid build
pnpm --filter pi-shotgrid typecheck
pnpm --filter pi-shotgrid test      # 会自动先构建 shotgrid-cli
pnpm formal:pi                      # 运行 TLA+ 与 Lean 4 策略内核检查
```

[仓库总览](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.zh-CN.md) · [CLI README](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/packages/cli/README.zh-CN.md) · [验证与形式化模型](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/verification/README.zh-CN.md)
