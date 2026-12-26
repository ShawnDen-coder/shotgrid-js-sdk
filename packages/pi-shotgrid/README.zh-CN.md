# pi-shotgrid-guard

[中文](README.zh-CN.md) | [English](README.md)

独立的 [Pi coding agent](https://github.com/badlogic/pi-mono) 扩展包：为 `shotgrid-cli` 提供**默认只读保护**和**基于 Diff 预演的写操作审批拦截**。

## 安装

```sh
pi install ./packages/pi-shotgrid
```

或者仅在当前会话临时加载：

```sh
pi -e ./packages/pi-shotgrid/src/index.ts
```

## 特性

- **默认只读（`SG:RO`）**：拦截远端写入（`create`、`update`、`delete`、`revive`）、`SHOTGRID_READ_ONLY=0` 覆盖以及 PowerShell/嵌套 shell 包装器（`eval`、`iex`、`bash -c`、`pwsh -Command`、`cmd /c`），同时放行预演（`--validate` 或不带 `-y` 的 `-n`/`--dry-run`）。
- **Diff 预演审批（`SG:RW`）**：执行 `/sg-ro off` 后，拦截写入型调用（含链式命令与 `$(...)` / 反引号命令替换），自动执行只读预演（`-n --diff --json` 或 `-n --json`）并通过 `ctx.ui.confirm(...)` 审批。
- **快捷斜杠命令**：`/sg-ro [on|off|status]`、`/sg-project <id|clear>`、`/sg-status`。

## 测试

```sh
pnpm --filter pi-shotgrid-guard test
pnpm --filter pi-shotgrid-guard typecheck
```
