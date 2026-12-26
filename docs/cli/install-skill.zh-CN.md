[English](install-skill.md) · [简体中文](install-skill.zh-CN.md)

# 安装 ShotGrid CLI skill

[`shotgrid-cli` skill](../../skills/shotgrid-cli/SKILL.md) 指导 Agent 发现命令、探查站点 Schema、执行有界查询、预演字段级 Diff 并安全执行已授权变更。请分别安装 skill 和 `shotgrid` 可执行程序：前者装到 Agent，后者装到 Agent 执行命令的环境。不需要克隆本仓库。

## 1. 从 GitHub 安装 skill

使用 Node.js 22.20 或更高版本，在**要使用这个 skill 的项目目录**中执行：

```sh
npx skills add ShawnDen-coder/shotgrid-js-sdk --skill shotgrid-cli
```

安装器可能会自动识别 Agent。要明确指定，用 `--agent` 加上 Agent ID，例如 `--agent codex`。默认只安装到当前项目；若要安装到当前用户的全局目录，加上 `--global`。Agent ID 和安装路径见[支持列表](https://github.com/vercel-labs/skills/blob/main/docs/agents.md)。

也可以手动安装：在 GitHub 上审阅 [SKILL.md](../../skills/shotgrid-cli/SKILL.md)，通过 **Raw** 视图将它保存为 `shotgrid-cli/SKILL.md`，再把这个目录放入 Agent 支持的 skills 目录。这个 skill 不需要其他文件。

## 2. 安装 CLI

如果在 Agent 的命令行环境中已能运行 `shotgrid --help`，可以跳过安装。否则，用 GitHub 用户名和具备 `read:packages` 权限的个人访问令牌（classic）登录 GitHub Packages。请在密码提示处输入令牌，不要放进命令参数或聊天消息。

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
```

如果没有可访问的已发布版本，参见[从源码运行](../../packages/cli/README.zh-CN.md#从源码运行)。GitHub Packages 凭证只用于安装 CLI；执行离线命令不需要 ShotGrid 凭证。

## 3. 验证安装

按需重启或重新加载 Agent，然后在同一环境中检查 skill 和 CLI：

```sh
npx skills list
shotgrid entity find Task --validate --json
```

列表应包含 `shotgrid-cli`（全局安装用 `npx skills list --global`）。如果是手动安装，请查看 Agent 自己的 skill 列表。在目标项目中开启会话，请 Agent 使用 `shotgrid-cli` 校验一个 `Task` 请求。CLI 应返回 `ok: true` 和 `data.valid: true`，不会访问 ShotGrid，也不会返回记录。
