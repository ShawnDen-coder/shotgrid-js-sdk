[English](install-skill.md) · [简体中文](install-skill.zh-CN.md)

# Install the ShotGrid CLI skill

The [`shotgrid-cli` skill](../../skills/shotgrid-cli/SKILL.md) teaches an agent to discover commands, inspect live ShotGrid schemas, query records, preview field diffs, and safely execute authorized mutations. Install the skill in your agent and the `shotgrid` executable in the environment where the agent runs commands. You do not need a clone of this repository.

## 1. Install the skill from GitHub

With Node.js 22.20 or newer, run this command **in the project where you want to use the skill**:

```sh
npx skills add ShawnDen-coder/shotgrid-js-sdk --skill shotgrid-cli
```

The installer may detect your agent automatically. To select one explicitly, add `--agent` with its ID, for example `--agent codex`. The default scope is the current project; add `--global` to install for your user account. See the [supported agents](https://github.com/vercel-labs/skills/blob/main/docs/agents.md) for agent IDs and installation paths.

For manual installation, review [SKILL.md](../../skills/shotgrid-cli/SKILL.md), use GitHub's **Raw** view to save it as `shotgrid-cli/SKILL.md`, and put that folder in a skills directory supported by your agent. This skill has no other files to copy.

## 2. Install the CLI

If `shotgrid --help` already works in the agent's shell, skip the installation. Otherwise, use your GitHub username and a personal access token (classic) with `read:packages` to sign in to GitHub Packages. Enter the token in the password prompt, not on the command line or in chat.

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
```

If no published version is accessible to you, see [Run from source](../../packages/cli/README.md#run-from-source). GitHub Packages credentials are only for installing the executable; offline CLI commands do not need ShotGrid credentials.

## 3. Confirm both installations

Restart or reload your agent as needed. Check the installed skill and test the executable in the same environment:

```sh
npx skills list
shotgrid entity find Task --validate --json
```

The list should include `shotgrid-cli` (use `npx skills list --global` for a global install). For a manual install, use your agent's skill list instead. Open a session in the target project and ask the agent to use `shotgrid-cli` to validate a `Task` request. The CLI should return `ok: true` and `data.valid: true` without contacting ShotGrid or returning any records.
