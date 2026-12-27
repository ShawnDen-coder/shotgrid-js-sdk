[English](install-skill.md) · [简体中文](install-skill.zh-CN.md)

# Install the ShotGrid CLI skill

The [`shotgrid-cli` skill](../../skills/shotgrid-cli/SKILL.md) teaches coding agents how to discover ShotGrid CLI contracts, inspect live schemas, run bounded queries, preview field diffs, and execute authorized writes safely.

Install two pieces separately (no repository clone required):

1. The **skill** inside your coding agent.
2. The **`shotgrid` binary** inside the shell environment where the agent runs commands.

## 1. Install the skill from GitHub

With Node.js 22.20 or newer, run this command in the project where you want the skill available:

```sh
npx skills add ShawnDen-coder/shotgrid-js-sdk --skill shotgrid-cli
```

- Pass `--agent <id>` (for example `--agent codex`) to pick an agent explicitly. See the [supported agents list](https://github.com/vercel-labs/skills/blob/main/docs/agents.md).
- Pass `--global` to install for your user account instead of the current project.
- **Manual install**: download [SKILL.md](../../skills/shotgrid-cli/SKILL.md) via GitHub's **Raw** view and save it as `shotgrid-cli/SKILL.md` inside your agent's skills directory. No extra files are needed.

## 2. Install the CLI

Skip this step if `shotgrid --help` already works in the agent's shell. Otherwise, install directly from **npmjs.org** (no login required):

```sh
npm install -g shotgrid-cli
```

> **GitHub Packages mirror:** Also available as `@shawnden-coder/shotgrid-cli` (requires a classic PAT with `read:packages` even for public packages).

If you do not have access to a published version, see [Run from source](../../packages/cli/README.md#run-from-source). Offline CLI commands do not require ShotGrid credentials.

## 3. Verify both installations

Reload your agent if needed, then run both checks in the same environment:

```sh
npx skills list
shotgrid find Task --validate --json
```

Confirm that `shotgrid-cli` appears in the skill list (use `npx skills list --global` for global installs). The CLI check should exit `0` with `ok: true` and `data.valid: true` without contacting ShotGrid.
