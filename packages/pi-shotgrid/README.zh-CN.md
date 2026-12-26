# pi-shotgrid-guard

[中文](README.zh-CN.md) | [English](README.md)

独立的 [Pi coding agent](https://github.com/badlogic/pi-mono) 扩展包：用于在 Pi 中**高效使用并安全保护 `shotgrid-cli`**，同时提供可配置的命令策略、直连 CLI 快捷命令和基于 Diff 预演的写操作审批。

## 安装

```sh
pi install ./packages/pi-shotgrid
```

或者仅在当前会话临时加载：

```sh
pi -e ./packages/pi-shotgrid/src/index.ts
```

## 快捷 CLI 命令（直连执行，不消耗 LLM Token）

所有只读快捷命令均在 `src/config.ts` 中声明式配置，并自动带上 `/sg-project` 默认项目上下文：

- `/sg-auth` — 查看当前认证 profile 与令牌有效期
- `/sg-entities [--search <text>]` — 列出站点实体 API 名
- `/sg-explain <Entity>[.<field>]` — 查看实体字段、类型与允许操作
- `/sg-get <Entity/ID> [--fields ...]` — 读取单条记录
- `/sg-find <Entity> [-w <expr>...] [--limit <n>]` — 条件查询（默认有界条数）
- `/sg-summarize <Entity> --agg <field:type> [--by <field>]` — 服务端聚合统计

## 保护与上下文命令

- `/sg-ro [on|off|status]` — 切换只读（`SG:RO`）/ 写入审批（`SG:RW`）模式
- `/sg-project <id|clear>` — 设置或清除注入到系统提示词和快捷命令的默认项目 ID
- `/sg-status` — 查看当前 CLI 可执行文件、保护模式和项目上下文

## 配置化

支持通过环境变量（`SHOTGRID_CLI_BIN`、`SHOTGRID_GUARD_READ_ONLY`、`SHOTGRID_DEFAULT_PROJECT`）、工作区根目录可选的 `.pi-shotgrid.json`，或直接向 `shotgridGuardExtension(pi, overrides)` 传参覆盖默认策略和快捷命令。

非法的 `defaultReadOnly` / `SHOTGRID_GUARD_READ_ONLY` 值一律 fail-closed 回退为 `true`。

## 安全特性

- **默认只读（`SG:RO`）**：拦截远端写入（`create`、`update`、`delete`、`revive`）、`unknown` 未知命令（fail-closed）、`SHOTGRID_READ_ONLY=0` 覆盖以及嵌套 shell 包装器（`eval`、`iex`、`bash -c`、`pwsh -Command`、`cmd /c`、`node -e`、`python -c`、`xargs`、`Start-Process`），同时放行预演（`--validate` 或不带 `-y` 的 `-n`/`--dry-run`）。
- **动态 CLI 契约**：从 `shotgrid commands --json` 与 `inspect <cmd> --json` 动态发现 `effect`、`dryRun`、`diff` 和带值选项。
- **Diff 预演审批（`SG:RW`）**：执行 `/sg-ro off` 后，拦截写入型调用（含链式命令与 `$(...)` / 反引号命令替换），自动执行只读预演（`-n --diff --json` 或 `-n --json`）并通过 `ctx.ui.confirm(...)` 审批。

## 测试

```sh
pnpm --filter pi-shotgrid-guard test
pnpm --filter pi-shotgrid-guard typecheck
```
