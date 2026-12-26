[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

借鉴 `kubectl` 语义设计的 Autodesk Flow Production Tracking（ShotGrid）命令行工具，兼顾人类终端交互体验与 AI Agent 确定性契约。支持在线探查站点 Schema、条件查询与聚合统计、字段级 Diff 预演以及单次发送的安全变更。

## 安装与使用

需要 Node.js 22+。在本机使用 GitHub 用户名和具备 `read:packages` 权限的个人访问令牌（classic）登录 GitHub Packages。仅将 `@shawnden-coder` 作用域指向该服务，令牌在密码提示处输入，不要提交到仓库。

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
shotgrid --version
shotgrid --help
shotgrid commands --json
```

## 五条语法快速上手

| 规则 | 语法形式 | 示例 |
| --- | --- | --- |
| 动词优先句式 | `shotgrid <动词> <目标> [旗标]` | `shotgrid get Task/123` |
| 统一资源引用 | 全 CLI 统一使用 `Type/ID`（目标、关联、`-o name`） | `Task/123`、`HumanUser/456` |
| Schema 驱动 `=` | 普通 `=` 按站点字段类型精准转换（`code=010` 保持文本） | `--set code=010 --set sg_cut_in=1001` |
| 四个修改旗标 | `--set`、`--add`、`--remove`、`--clear` | `--add task_assignees=HumanUser/456` |
| 人机双模视图 | 终端默认对齐表格与卡片；Agent 用 `-f` 与 `--json` | `shotgrid inspect update --json` |

## 常用工作流

```sh
# 1. 探查站点实体与字段约束（对标 kubectl api-resources / explain）
shotgrid entities -p 91 --custom
shotgrid explain Task -p 91
shotgrid explain Task.task_assignees -p 91

# 2. 单条读取、条件筛选与服务端分组统计
shotgrid get Task/123
shotgrid find Task -p 91 -w step=Step/12 -w "sg_status_list in rdy,ip" --fields content,due_date
shotgrid summarize Task -p 91 --by sg_status_list --agg id:count --agg duration:sum

# 3. 写入前先看在线字段级 Diff，确认后再执行
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y

# 4. 创建、退休（软删除）与恢复记录
shotgrid create Shot --set project=Project/91 --set code=010 --set sg_cut_in=1001 -q -y
shotgrid delete Task/199 -y
shotgrid revive Task/199 -y
```

支持 `-o table | card | tsv | name | json`、`--no-headers`、`-q / --quiet`、`--color auto|always|never`（自动遵循 `NO_COLOR` 与 `TERM=dumb`）以及 `--read-only`（或 `SHOTGRID_READ_ONLY=1`）。复杂 `any/all` 嵌套过滤或 Agent 请求可通过 `-f query.json` 或 `-f -` 传入 UTF-8 JSON。

写入请求绝不自动重放。若请求发出后连接中断，CLI 将以退出码 `7`（`WRITE_OUTCOME_UNKNOWN`）返回，并在 `error.recovery` 中提供只读 `get` 或 `find` 核验命令。

## 登录和切换身份

在 Windows 的交互式终端运行：

```sh
shotgrid auth login
shotgrid auth list
shotgrid auth use studio
shotgrid auth status
shotgrid auth logout
```

`auth login` 提示输入 profile 名、HTTPS 站点和认证方式。可用用户名和密码（及可选的双因素验证码）、脚本名和密钥，或已有会话令牌。秘密输入不回显。登录成功后，CLI 通过 Windows 当前用户的 DPAPI 保护令牌，不保存密码、验证码或原始脚本密钥。本地会话自登录起固定有效七天；续期不会延长这一期限。其他平台暂不支持本地登录存储，可使用环境变量。

`auth list` 和 `auth use` 不联网；`auth use` 的名称应与登录时设置的 profile 名一致。`auth status` 在需要时续期，有效的本地访问令牌不另做远程验证（JSON 中 `verified` 为 `false`）。如果本地会话过期、续期被拒绝或续期结果无法确认，请重新运行 `auth login`。`auth logout` 删除当前本地 profile 和凭据，不撤销服务端令牌，也不清除环境变量。

CI 可以注入 `SHOTGRID_BASE_URL` 并提供以下**一组**凭据，然后运行 `shotgrid auth status --json`:

- `SHOTGRID_SCRIPT_NAME` 和 `SHOTGRID_SCRIPT_KEY`
- `SHOTGRID_USERNAME` 和 `SHOTGRID_PASSWORD`，可选 `SHOTGRID_AUTH_TOKEN`
- `SHOTGRID_SESSION_TOKEN`

环境变量优先，不与本地 profile 混用。CLI 不自动加载 `.env`，未提供完整配置时不会回退到个人账号。

## 从源码运行

在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli inspect find --json
pnpm --silent cli find Task --validate --json
pnpm test:cli
```

如果使用编程 Agent，可以[从 GitHub 安装 `shotgrid-cli` skill](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.zh-CN.md)。Skill 和 CLI 需要分别安装。

[完整示例](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.zh-CN.md) · [设计与实施阶段](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.zh-CN.md)
