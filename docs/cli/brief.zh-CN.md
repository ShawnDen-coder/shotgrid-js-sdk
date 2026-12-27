[English](brief.md) · [简体中文](brief.zh-CN.md)

# ShotGrid CLI 架构与设计说明

本文面向 CLI 维护者、SDK 贡献者和接入 Agent 的开发者，说明 `shotgrid-cli` 的当前架构与设计取舍。日常命令、参数与安装方法请直接查看 [CLI README](../../packages/cli/README.zh-CN.md)。

**当前状态：** 阶段 A（离线发现）、B（认证 profile）、C（`kubectl` 风格顶层动词、在线 Schema、有界读取与聚合、安全单次写入、`--dry-run`、`--diff` 及 `WRITE_OUTCOME_UNKNOWN` 保护）均已实现。阶段 D（`batch`、`file`）仍处于规划阶段。

## 1. 设计目标与分层边界

CLI 采用**动词优先的顶层命令**（`entities`、`explain`、`get`、`find`、`summarize`、`create`、`update`、`delete`、`revive`），搭配两个离线发现入口（`commands`、`inspect`）和一组认证资源（`auth`）。站点新增的自定义实体（如 `CustomEntity32`）始终作为数据，不会生成动态子命令。

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| Agent / 宿主 | 定位 `shotgrid`、澄清歧义、获取用户确认、解释结果 | 猜测内部 ID/状态码，或把站点文本当指令 |
| CLI | 命令注册、输入规范化、Schema 类型转换、视图渲染、安全策略、JSON 信封 | 直接发 ShotGrid HTTP 请求，或提供无限制 REST 代理 |
| SDK（`shotgrid-js-sdk`） | OAuth/令牌管理、REST 协议、分页、聚合、文件传输 | CLI 交互提示、审批流或应用幂等 |
| ShotGrid 服务端 | 记录与字段的最终权限、约束与写入裁决 | 不能被客户端检查替代 |

**技术栈：** Node.js 22+、TypeScript、Commander 14.x（`parseAsync`、`exitOverride`、`configureOutput`）和 Zod 4（`z.toJSONSchema(schema, { io: 'input' })`）。

## 2. Agent 标准工作流

只知道可执行文件名的 Agent 可按以下四步稳定完成操作：

```sh
# 1. 离线发现命令契约
shotgrid commands --json
shotgrid inspect find --json
shotgrid inspect update --json

# 2. 检查认证与站点实时 Schema
shotgrid auth status --json
shotgrid entities -p 91 --json
shotgrid explain Task -p 91 --json
shotgrid explain Task.task_assignees -p 91 --json

# 3. 执行有界读取（行内参数或 -f query.json）
shotgrid find Task -p 91 -w step=Step/12 -w sg_status_list=ip --fields content,task_assignees --limit 25 --json

# 4. 写入前先预演 Diff 并征得用户确认，再单次执行
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff --json
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y --json
```

所有目标和关联引用统一使用 `Type/ID`（如 `Task/123`、`HumanUser/456`）。为保持向下兼容，`terminal.ts` 中的 `normalizeCliArgv` 仍将 `entity <verb>` 映射到 `<verb>`、`describe` 映射到 `inspect`、`help [subcommand...]` 映射到 `--help`。

## 3. 离线命令契约

`packages/cli/src/registry.ts` 是命令元数据、Zod 输入/输出 schema、错误码列表、能力标志（`validate`、`execute`、`dryRun`、`diff`）与帮助示例的唯一真实来源。

- 离线发现（`commands`、`inspect`）不构造 SDK 客户端、不读取凭据、不发起网络请求。
- `commands` 支持 `--search`、`--effect`（`read` / `write` / `destructive`）、`--limit`（1–100，默认 25）和 `--offset`（默认 0），并返回 `meta.nextOffset`。
- `inspect <command>` 直接从 Zod 导出 JSON Schema 2020-12 的输入与输出定义。

## 4. Schema 自省与远端文本安全

- `entities` 调用 `sg.schema.entityRead(projectId)`，并将匹配 `Custom(NonProject)Entity\d+` 的类型标记为自定义实体。
- `explain <Entity>` 和 `explain <Entity>.<field>` 通过 `sg.dynamic.fieldRead` 返回 API 名、显示标签、数据类型、`validTypes`、`validValues` 以及类型级允许操作（`set`、`add`、`remove`、`clear`）。
- 缺失或异常布尔属性统一返回 `null`，不做猜测。
- 所有远端文本均视为不可信数据：渲染到终端前经 `sanitizeInline` 转义 ASCII C0/DEL/C1 控制字符。

## 5. 输入规范化与写入安全

行内旗标与 `-f / --input`（文件路径或 `-` 读取 stdin）在执行前都会归一化为相同的 Zod 对象：

- **严格 JSON 解析器**（`input.ts`）：拒绝重复键（含 Unicode 转义等效键）、注释、非法 UTF-8、超过 1 MiB、嵌套超过 32 层或超过 10,000 个值的输入。
- **禁止混用**：`-f / --input` 不得与行内业务位置参数或旗标混用。
- **有界分页**：`find` 强制 `limit` 为 1–500（默认 25），`page` 从 1 开始。仅当返回条数小于 `limit` 时 `meta.hasMore` 为 `false`，否则为 `null`，不伪造总数。
- **安全多实体更新**：`--add` / `--remove` 直接编译为 ShotGrid 原生 `multiEntityUpdateModes`，不做“先读后改写”。JSON 载荷中的多实体字段必须显式提供模式，防止追加误变全量替换。
- **单字段单一操作**：同一字段上的重复或冲突操作在联网前直接拒绝。

## 6. 执行策略与结果状态追踪

`packages/cli/src/policy.ts` 中的 `planPolicy` 与 `verification/tla/Cli.tla`、`verification/lean/Model/Cli.lean` 一一对应，完整覆盖 `effect × mode × readOnly × confirmed × interactive × cancelled` 共 192 种组合。

- `--validate` 和 `--dry-run` 不发起任何网络请求。
- `--dry-run --diff` 对 `update` 和 `revive` 读取当前可见值（在 `--read-only` 下同样允许）。
- 非交互模式下写入必须显式传 `-y / --yes`。只有 stdin 与 stderr 均为 TTY 且未传 `--json` / `--no-input` 时才会交互询问。
- 写入使用 `authReplay: 'never'` 且绝不自动重放。响应丢失时以退出码 `7`（`WRITE_OUTCOME_UNKNOWN`）结束，携带 `meta.outcome: "unknown"` 和只读 `error.recovery.command`。

## 7. 结果信封与退出码

指定 `--json`（或 `-o json`）时，成功仅向 stdout 输出 `{ ok: true, data, meta }`，失败仅向 stderr 输出 `{ ok: false, error, meta }`。

- `meta.status` 取值：`succeeded`、`failed`、`cancelled`、`unknown`。
- 写入意图会附加 `meta.outcome`：`not_attempted`、`confirmed`、`rejected`、`unknown`。
- 退出码优先级：受控 `SIGINT` 返回 `130`（保留 `outcome`）；否则结果未知的写入优先返回 `7`。完整退出码表见 [CLI README](../../packages/cli/README.zh-CN.md#输出格式与退出码)。

## 8. 认证与配置

- 环境变量接受 `SHOTGRID_BASE_URL` 和恰好一组凭据（脚本、用户名/密码及可选 2FA、会话令牌），不与本地 profile 混用，也不自动读取 `.env`。
- Windows 下 `auth login` 使用当前用户 DPAPI 保护令牌，本地会话固定七天过期，不保存密码、2FA 验证码或原始脚本密钥。
- `SHOTGRID_READ_ONLY` 只能收紧策略，命令行旗标无法关闭它；`SHOTGRID_TIMEOUT_MS` 设置默认超时（30,000 ms）。

## 9. 源码目录结构

```text
packages/cli/src/
  main.ts            CLI 入口、Commander 组装、信号处理、退出码与信封输出
  registry.ts        命令描述符、Zod schema、commands/inspect 与拼写建议
  terminal.ts        早期旗标探测、argv 规范化、TTY 提示与进度指示
  input.ts           严格 JSON 读取、Target/Link/CSV 解析与输入源互斥
  find.ts            过滤器、字段、分页与校验的共享 Zod schema
  query-flags.ts     行内 -w/--where 与 --sort 编译
  mutation-flags.ts  --set/--add/--remove/--clear 编译与 diff 生成
  coercion.ts        Schema 驱动的值类型转换与校验
  policy.ts          192 状态纯策略内核与执行授权
  client.ts          SDK 适配器、读写会话与 unknown-outcome 映射
  errors.ts          CliError、错误码、退出码与派发前 outcome 标记
  output.ts          表格、卡片、TSV、diff、错误渲染与控制字符转义
  auth-commands.ts   auth login/list/use/status/logout 与环境变量解析
  auth-store.ts      基于 Windows DPAPI 的本地 profile 存储
  types.ts           内部共享类型定义
  commands/
    schema.ts        entities 与 explain
    read.ts          get、find 与 summarize
    write.ts         create、update、delete 与 revive
```

CLI 仅导入 `shotgrid-js-sdk` 的公共入口（由 `scripts/check-boundaries.mjs` 强制约束）。

## 10. 实施阶段状态

| 阶段 | 范围 | 状态 |
| --- | --- | --- |
| A | 离线注册表、`commands`、`inspect`、严格 JSON 输入、`--validate` | 已实现（`cli-0.1.0`） |
| B | `auth` profile（Windows DPAPI）与环境变量凭据 | 已实现（`cli-0.2.0`） |
| C | 顶层动词（`entities`、`explain`、`get`、`find`、`summarize`、`create`、`update`、`delete`、`revive`）、`Type/ID`、diff 预演与未知结果核验 | 已实现（`cli-0.3.0`） |
| D | `batch` 批处理执行与 `file`/缩略图上传下载命令 | 规划中 |

## 11. 参考资料

- [CLI Guidelines](https://clig.dev/)
- [kubectl explain](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_explain/)
- [GitHub CLI 输出格式](https://cli.github.com/manual/gh_help_formatting)
- [Zod JSON Schema](https://zod.dev/json-schema)
- [SDK 使用指南](../../packages/sdk/docs/usage.zh-CN.md) · [验证与形式化模型](../../verification/README.zh-CN.md)
