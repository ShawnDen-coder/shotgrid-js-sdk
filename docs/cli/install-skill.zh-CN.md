[English](install-skill.md) · [简体中文](install-skill.zh-CN.md)

# 安装 ShotGrid CLI skill

[`shotgrid-cli` skill](../../skills/shotgrid-cli/SKILL.md) 指导编程 Agent 如何发现 CLI 命令契约、探查站点 Schema、执行有界查询、预演字段级 Diff 并安全完成已授权变更。

请分别安装两部分（无需克隆本仓库）：

1. 将 **skill** 安装到你的编程 Agent。
2. 将 **`shotgrid` 可执行程序**安装到 Agent 执行命令的环境中。

## 1. 从 GitHub 安装 skill

使用 Node.js 22.20 或更高版本，在需要使用该 skill 的项目目录运行：

```sh
npx skills add ShawnDen-coder/shotgrid-js-sdk --skill shotgrid-cli
```

- 如需显式指定 Agent，可加 `--agent <id>`（例如 `--agent codex`），ID 列表见[支持列表](https://github.com/vercel-labs/skills/blob/main/docs/agents.md)。
- 加 `--global` 可安装到当前用户的全局目录。
- **手动安装**：在 GitHub 通过 **Raw** 视图下载 [SKILL.md](../../skills/shotgrid-cli/SKILL.md)，保存为 `shotgrid-cli/SKILL.md` 并放入 Agent 支持的 skills 目录即可，无需复制其他文件。

## 2. 安装 CLI

如果 Agent 所在终端已能运行 `shotgrid --help`，可以跳过此步。否则直接从 **npmjs.org** 全局安装（无需登录或令牌）：

```sh
npm install -g shotgrid-cli
```

> **GitHub Packages 镜像：** 也可安装 `@shawnden-coder/shotgrid-cli`（GitHub Packages 的 npm 源即便对公开包也要求带 `read:packages` 权限的 Token）。

如果没有可访问的已发布版本，请参见[从源码运行](../../packages/cli/README.zh-CN.md#从源码运行)。离线命令无需 ShotGrid 凭据。

## 3. 验证安装

按需重启或重新加载 Agent，然后在同一环境中运行以下两条检查：

```sh
npx skills list
shotgrid find Task --validate --json
```

确认列表包含 `shotgrid-cli`（全局安装请用 `npx skills list --global`）。第二条命令应在不连接 ShotGrid 的情况下返回退出码 `0`、`ok: true` 和 `data.valid: true`。
