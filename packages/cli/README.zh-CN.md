[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

面向 **Autodesk Flow Production Tracking（ShotGrid）** 的 `kubectl` 风格命令行工具，同时服务人类终端操作与 AI Agent 调用。支持离线发现命令契约、探查站点 Schema、有界查询与服务端聚合、字段级 Diff 预演以及单次发送的安全变更。

- **全 CLI 统一 `Type/ID` 引用**（`Task/123`、`HumanUser/456`）
- **Schema 驱动类型转换**（`--set code=010` 在文本字段上保留 `"010"`，`--set sg_cut_in=1001` 转为整数）
- **严格人机分流**：默认输出对齐表格/卡片；传 `--json` 后输出单份 UTF-8 JSON 信封
- **写入绝不静默重放**：连接中断导致结果未知时退出码为 `7`，并返回只读核验命令

## 安装

需要 **Node.js 22+**。直接从 **npmjs.org** 全局安装，无需登录或令牌：

```sh
npm install -g shotgrid-cli
shotgrid --version
shotgrid --help
```

> **GitHub Packages 镜像：** 本包同时发布为 `@shawnden-coder/shotgrid-cli`。注意 GitHub Packages 的 npm 源即便对公开包也强制要求带 `read:packages` 权限的 Token 鉴权：
>
> ```sh
> npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
> npm install -g @shawnden-coder/shotgrid-cli
> ```

## 五条规则一分钟上手

| 规则 | 语法形式 | 示例 |
| --- | --- | --- |
| 动词优先 | `shotgrid <动词> <目标> [旗标]` | `shotgrid get Task/123` |
| 统一引用 | 目标、关联和 `-o name` 统一用 `Type/ID` | `Task/123`、`HumanUser/456` |
| Schema 驱动 `=` | 普通 `=` 自动按站点字段类型转换 | `--set code=010 --set sg_cut_in=1001` |
| 四个修改旗标 | `--set`、`--add`、`--remove`、`--clear` | `--add task_assignees=HumanUser/456` |
| 人机双模视图 | 默认文本表格/卡片；Agent 用 `-f` 与 `--json` | `shotgrid inspect update --json` |

## 常用工作流

```sh
# 1. 离线发现命令契约（无需 ShotGrid 凭据）
shotgrid commands --json
shotgrid inspect update --json

# 2. 探查站点实体类型与字段约束
shotgrid entities -p 91 --custom
shotgrid explain Task -p 91
shotgrid explain Task.task_assignees -p 91

# 3. 单条读取、条件筛选与服务端分组统计
shotgrid get Task/123
shotgrid find Task -p 91 -w step=Step/12 -w "sg_status_list in rdy,ip" --fields content,due_date
shotgrid summarize Task -p 91 --by sg_status_list --agg id:count --agg duration:sum

# 4. 写入前先预演在线字段级 Diff，确认后再执行
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y

# 5. 创建、退休（软删除）与恢复记录
shotgrid create Shot --set project=Project/91 --set code=010 --set sg_cut_in=1001 -q -y
shotgrid delete Task/199 -y
shotgrid revive Task/199 -y
```

## 命令速查表

| 分组 | 命令 | 副作用 | 常用选项 |
| --- | --- | --- | --- |
| 离线发现 | `commands [resource]` | read | `--search`、`--effect`、`--limit`（1–100）、`--offset` |
| 离线发现 | `inspect <path...>` | read | 导出 JSON Schema、能力声明、错误码与示例 |
| 认证 | `auth login` | 本地写入 | Windows 交互式登录（DPAPI 保护存储） |
| 认证 | `auth list` / `auth use <name>` | read / 本地写入 | 离线列出或切换本地 profile |
| 认证 | `auth status` | read（续期时本地写入） | 需要时续期令牌；有效本地缓存返回 `verified: false` |
| 认证 | `auth logout` | 本地写入 | 删除当前本地 profile，不撤销服务端令牌 |
| Schema | `entities` | read | `-p`、`--search`、`--custom`、`--limit`（1–200，默认 50）、`--offset` |
| Schema | `explain <Entity>[.<field>]` | read | `-p`、`--search`、`--type`、`--editable`、`--required`、`--limit`、`--offset` |
| 读取与聚合 | `get <Entity/ID>` | read | `--fields`、`--retired`、`-f/--input`、`--validate` |
| 读取与聚合 | `find <Entity>` | read | `-p`、`-w/--where`、`--fields`、`--sort`、`--retired`、`--limit`（1–500，默认 25）、`--page`、`-f/--input`、`--validate` |
| 读取与聚合 | `summarize <Entity>` | read | `-p`、`-w/--where`、`--agg <field:type>`、`--by <field[:type[:asc\|desc]]>`、`-f/--input`、`--validate` |
| 写入 | `create <Entity>` | write | `--set`、`--clear`、`--return-fields`、`-f/--input`、`--validate`、`-n/--dry-run`、`-y/--yes` |
| 写入 | `update <Entity/ID>` | write | `--set`、`--add`、`--remove`、`--clear`、`-f/--input`、`--validate`、`-n/--dry-run`、`--diff`、`-y/--yes` |
| 写入 | `delete <Entity/ID>` | destructive | 退休记录（已退休时幂等）；`-f/--input`、`--validate`、`-n`、`-y` |
| 写入 | `revive <Entity/ID>` | write | 恢复已退休记录；`-f/--input`、`--validate`、`-n`、`--diff`、`-y` |

**兼容别名**（仍可使用，但新脚本请优先使用上方规范动词）：

- `shotgrid entity <verb> ...` → `shotgrid <verb> ...`
- `shotgrid describe ...` → `shotgrid inspect ...`
- `shotgrid help [subcommand...]` → `shotgrid [subcommand...] --help`

**行内过滤语法（`-w / --where`）**：重复传入多个 `-w` 默认按 `AND` 组合。支持符号操作符 `=`、`!=`、`~`、`!~`、`^=`、`$=`、`>`、`<`，以及关键词操作符 `is`、`is_not`、`in`、`not_in`、`between`、`not_between`、`in_last`、`not_in_last`、`in_next`、`not_in_next`、`in_calendar_day/week/month/year`、`type_is/type_is_not`、`name_*`。

## 结构化 JSON 输入（`-f / --input`）

复杂嵌套 `all`/`any` 过滤条件或 Agent 请求，可将 UTF-8 JSON 保存为 `query.json` 后通过 `-f query.json` 或管道 `-f -` 传入：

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
shotgrid find -f query.json --validate --json
```

**输入规则与限制：**

- 不要把 `-f / --input` 与行内业务位置参数或旗标（如 `--fields`、`--limit`、`--set`）混用；全局控制旗标（`--json`、`--read-only`、`--timeout-ms`、`-n`、`--diff`、`-y`）可正常叠加。
- 仅接受严格 UTF-8 JSON：上限 **1 MiB**、最大嵌套 **32 层**、最多 **10,000 个值**（含容器）。
- 重复键（含 Unicode 转义等效键）、注释、未知属性与同字段冲突操作会在联网前直接拦截。
- 在 `update` 的 JSON 载荷中，多实体字段必须显式提供 `multiEntityUpdateModes`（`"set"`、`"add"` 或 `"remove"`）。

## 安全模式与写入保障

| 旗标组合 | 网络访问 | 允许的副作用 | 行为 |
| --- | --- | --- | --- |
| `--validate` | 无 | 全部 | 仅离线校验请求结构，并列出未校验的站点约束 |
| `-n / --dry-run` | 无 | 写入 / 破坏性 | 预览拟修改字段，不联系 ShotGrid |
| `-n --diff` | 仅读取 | `update` / `revive` | 读取当前可见值并展示变更前后对比 |
| 执行（不带 `-y`） | 认证 + 目标 | 读取；写入仅在交互 TTY 提示确认 | 非交互模式下写入直接退出 `4`（`CONFIRMATION_REQUIRED`） |
| 执行（带 `-y`） | 认证 + 目标 | 全部（未开启只读时） | 单次执行；开启 `--read-only` 或 `SHOTGRID_READ_ONLY` 时会被拦截 |

- `--validate` 与 `--dry-run` 互斥。
- `--diff` 必须与 `--dry-run` 搭配，且仅支持 `update` 与 `revive`。
- 写入请求**绝不**自动重放。如果发出后连接中断，CLI 将以退出码 `7`（`WRITE_OUTCOME_UNKNOWN`）结束，并在 `error.recovery.command` 中提供只读核验命令。

## 输出格式与退出码

全局旗标：`-o / --output <table|card|tsv|name|json>`、`--json`、`--no-headers`、`-q / --quiet`、`--verbose`、`--color <auto|always|never>`（遵循 `NO_COLOR` 与 `TERM=dumb`）、`--no-input`、`--read-only`、`--timeout-ms <ms>`。

启用 `--json`（或 `-o json`）时：
- 成功仅向 **stdout** 输出单份 `{ ok: true, data, meta }`，退出码为 `0`。
- 失败时 stdout 留空，仅向 **stderr** 输出单份 `{ ok: false, error, meta }`，返回非零退出码。

| 退出码 | 代表错误码 | 含义 / 下一步 |
| --- | --- | --- |
| `0` | — | 成功（含空查询结果）；声称总数前请先检查 `meta.hasMore` |
| `1` | `INTERNAL_ERROR` | 未预期内部错误；停止并汇报脱敏诊断信息 |
| `2` | `INVALID_INPUT`、`UNKNOWN_COMMAND`、`INVALID_FIELD_VALUE`、`INTERACTION_REQUIRED` | 修正参数、运行 `inspect <cmd> --json` 查契约，或在交互终端执行 |
| `3` | `AUTH_REQUIRED`、`CONFIG_INVALID`、`AUTH_STORAGE_UNAVAILABLE` | 检查 `auth status --json`、环境变量，或重新运行 `auth login` |
| `4` | `READ_ONLY`、`CONFIRMATION_REQUIRED`、`FORBIDDEN` | 策略或权限拦截；停止并向用户确认，切勿自动补 `-y` |
| `5` | `NOT_FOUND` | 记录不存在、已退休（可尝试 `--retired`）或当前账号不可见 |
| `6` | `REQUEST_FAILED`、`DEADLINE_EXCEEDED` | 读取失败/超时，或已确认 `not_attempted` 的写入超时 |
| `7` | `WRITE_OUTCOME_UNKNOWN` | **禁止自动重放写入。** 执行 `error.recovery.command` 中的只读命令核验服务端状态 |
| `130` | `OPERATION_CANCELLED` | 收到 `SIGINT` 中断；若 `meta.outcome === "unknown"` 仍须核验服务端状态 |

## 认证与环境变量

### 本地 Profile（Windows）

```sh
shotgrid auth login
shotgrid auth list
shotgrid auth use studio
shotgrid auth status
shotgrid auth logout
```

`auth login` 会交互式询问 profile 名称、HTTPS 站点根地址以及认证方式（用户名/密码与可选 2FA、脚本名/密钥，或会话令牌），秘密输入不回显。令牌通过 Windows 当前用户的 DPAPI 加密保护，不保存密码、2FA 验证码或原始脚本密钥。本地会话自登录起固定有效**七天**，续期不会延长这一期限。macOS 和 Linux 请使用环境变量。

`auth status` 会在需要时自动续期，但不会对仍有效的本地缓存令牌另发远程校验（JSON 中 `verified: false`）。

### 环境变量（CI / macOS / Linux）

设置 `SHOTGRID_BASE_URL` 并提供以下**恰好一组**凭据：

- `SHOTGRID_SCRIPT_NAME` + `SHOTGRID_SCRIPT_KEY`
- `SHOTGRID_USERNAME` + `SHOTGRID_PASSWORD`（可选 `SHOTGRID_AUTH_TOKEN`）
- `SHOTGRID_SESSION_TOKEN`

其他运行控制变量：

| 变量 | 用途 |
| --- | --- |
| `SHOTGRID_READ_ONLY` | 设为真值（`1`、`true`、`yes`、`on`）时禁止一切远程写入 |
| `SHOTGRID_TIMEOUT_MS` | 默认输入与操作超时毫秒数（默认 `30000`） |

环境变量优先于本地 profile，两者不会混用。CLI 不会自动加载 `.env` 文件。

## 从源码运行

在仓库根目录执行（需 Node.js 22+ 和根项目指定的 pnpm）：

```sh
pnpm install --frozen-lockfile
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli find Task --validate --json
pnpm test:cli
```

如果使用编程 Agent，请另行[安装 `shotgrid-cli` skill](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.zh-CN.md)。

[仓库总览](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.zh-CN.md) · [CLI 设计说明](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.zh-CN.md)
