# pi-shotgrid

[中文](README.zh-CN.md) | [English](README.md)

面向 **`shotgrid-cli`** 的完整 [Pi coding agent](https://github.com/badlogic/pi-mono) 插件包——提供一等结构化 `shotgrid` 工具、完整读写斜杠命令、可配置策略与基于 Diff 预演的写操作审批。

## 安装

```sh
pi install ./packages/pi-shotgrid
```

或者仅在当前会话临时加载：

```sh
pi -e ./packages/pi-shotgrid/extensions/index.ts
```

## 一等 `shotgrid` 工具（面向模型）

通过 `pi.registerTool(...)` 注册结构化 `shotgrid` 工具，避免模型在终端里拼接易出错的转义字符串：

- 接受 `{ command, target?, args?, input?, dryRun?, diff?, format? }`
- 默认渲染 **Markdown 表格**（`format: "auto"` / `"table"`），按需生成 **Mermaid 实体关系流程图**（`format: "graph"`），或返回原始 JSON（`format: "json"`），同时在 `details.data` 保留结构化数据
- 结构化 `input` JSON 通过临时 UTF-8 文件（`-f`）传入，彻底避开 PowerShell/Bash 引号问题
- 自动注入默认 `-p <projectId>` 与有界 `--limit`
- 默认 `SG:RO` 只读保护，切到 `SG:RW` 后写入前自动执行 Diff 预演并请求 `ctx.ui.confirm(...)` 审批
- 同时保留 `bash` `tool_call` 拦截，确保直接走 shell 调用也遵守同一套策略

## 斜杠命令（直连 CLI 执行）

全部命令在 `extensions/config.ts` 中声明式配置：

- **自省与认证**：`/sg-auth`、`/sg-commands`、`/sg-inspect <command>`
- **Schema 与读取**：`/sg-entities [--search <text>]`、`/sg-explain <Entity>[.<field>]`、`/sg-get <Entity/ID>`、`/sg-graph <Entity/ID>`、`/sg-find <Entity> [-w ...]`、`/sg-summarize <Entity> --agg <field:type>`
- **安全写入（`SG:RW` + 预演审批）**：`/sg-create`、`/sg-update`、`/sg-delete`、`/sg-revive`
- **上下文与模式**：`/sg-ro [on|off|status]`、`/sg-project <id|clear>`、`/sg-status`

## 内置 Skill 与 Prompt 模板

- `skills/shotgrid-cli/SKILL.md` — 与仓库根 Skill 保持一致的工作流说明
- `prompts/sg-triage.md`（`/sg-triage`）— 汇总并排查项目待办与阻塞任务
- `prompts/sg-review-change.md`（`/sg-review-change`）— 查字段 Schema 并预演安全 Diff

## 配置化

支持通过环境变量（`SHOTGRID_CLI_BIN`、`SHOTGRID_GUARD_READ_ONLY`、`SHOTGRID_DEFAULT_PROJECT`）、工作区根目录可选的 `.pi-shotgrid.json`，或向 `shotgridExtension(pi, overrides)` 传参覆盖默认配置与命令列表。

非法的 `defaultReadOnly` / `SHOTGRID_GUARD_READ_ONLY` 值一律 fail-closed 回退为 `true`。

## 测试

```sh
pnpm --filter pi-shotgrid test
pnpm --filter pi-shotgrid typecheck
```
