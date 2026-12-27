[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-js-sdk

[Read online](https://shawnden-coder.github.io/shotgrid-js-sdk/en/)

A TypeScript toolkit for **Autodesk Flow Production Tracking (ShotGrid / Shotgun)**, organized as a three-package monorepo: a core SDK, a terminal and AI-agent CLI, and a Pi coding agent plugin.

```mermaid
flowchart LR
  SDK["shotgrid-js-sdk<br/>Core TypeScript SDK"]
  CLI["shotgrid-cli<br/>Terminal & Agent CLI"]
  PI["pi-shotgrid<br/>Pi Coding Agent Plugin"]
  SG["ShotGrid REST API v1.1"]

  SG <--> SDK
  SDK --> CLI
  CLI -.->|"invokes shotgrid binary"| PI
```

Each package versions and publishes independently to **npmjs.org** (unscoped, no login needed) and **GitHub Packages** (`@shawnden-coder/*`). The root `shotgrid-workspace` package is private and is never published.

## Choose the right package

| Need | Package | Guide |
| --- | --- | --- |
| Build server tools, pipelines, or full-stack TypeScript apps | [`shotgrid-js-sdk`](packages/sdk/README.md) (`1.2.0`) | [SDK docs](packages/sdk/docs/usage.md) |
| Query, inspect schemas, and make safe edits from a shell or any AI agent | [`shotgrid-cli`](packages/cli/README.md) (`0.3.0`) | [Install skill](docs/cli/install-skill.md) · [Design](docs/cli/brief.md) |
| Use ShotGrid directly inside the Pi coding agent with approvals, tables, and graphs | [`pi-shotgrid`](packages/pi-shotgrid/README.md) (`0.1.0`) | [Pi plugin guide](packages/pi-shotgrid/README.md) |

## Quick start by package

All three packages require **Node.js 22+** and install directly from **npmjs.org** with no authentication required.

### TypeScript SDK

```sh
npm install shotgrid-js-sdk
```

```ts
import { ShotGridClient, createClientProvider } from 'shotgrid-js-sdk'

export const getShotGrid = createClientProvider(() => new ShotGridClient({
  baseUrl: process.env.SHOTGRID_BASE_URL!,
  auth: {
    type: 'script',
    scriptName: process.env.SHOTGRID_SCRIPT_NAME!,
    scriptKey: process.env.SHOTGRID_SCRIPT_KEY!,
  },
}))

const assets = await getShotGrid()
  .query('Asset')
  .where('project', 'is', { type: 'Project', id: 123 })
  .select('code', 'sg_status_list')
  .limit(50)
  .all()
```

Read the full [SDK README](packages/sdk/README.md) for authentication modes, frontend DTO boundaries, CRUD, summaries, files, and dynamic entities.

### ShotGrid CLI

```sh
npm install -g shotgrid-cli
shotgrid entities -p 91
shotgrid find Task -p 91 -w sg_status_list=ip --fields content,due_date
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff
```

Read the full [CLI README](packages/cli/README.md) for all commands, `-f/--input` JSON limits, exit codes, authentication profiles, and safety rules. Using another coding agent? [Install the `shotgrid-cli` skill](docs/cli/install-skill.md).

### Pi coding agent plugin

```sh
# Install shotgrid-cli first, then add the plugin from npmjs.org / Pi package gallery:
pi install npm:pi-shotgrid
```

Inside Pi, use the structured `shotgrid` tool or slash commands such as `/sg-find`, `/sg-graph`, `/sg-update`, and `/sg-ro`. Read the [Pi plugin README](packages/pi-shotgrid/README.md) for local checkout installation, `.pi-shotgrid.json`, and approval policies.

> **Prefer GitHub Packages?** Mirrored `@shawnden-coder/*` packages are also published to `https://npm.pkg.github.com`. Note that GitHub Packages' npm registry requires authentication (a classic PAT with `read:packages`) even for public packages. See each package README for the mirror install command.

## Repository layout

```text
packages/
  sdk/            Core TypeScript SDK, docs, examples, and tests
  cli/            kubectl-style ShotGrid CLI and tests
  pi-shotgrid/    Pi plugin extension, bundled skill, prompts, and tests
docs/
  cli/            CLI skill installation guide and architecture brief
  site/           Bilingual Rspress documentation site
skills/
  shotgrid-cli/   Canonical agent skill (kept identical to pi-shotgrid's copy)
verification/     Shared fixtures, TLA+ models, and Lean 4 proofs for all 3 packages
scripts/          Boundary, docs, packaging, and release automation scripts
```

## Development

Use Node.js 22 and the pnpm version pinned in root `package.json`:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm docs:check
pnpm lint:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm test:package
```

Run `pnpm docs:dev` to preview the bilingual documentation site locally, and `pnpm formal` to check the TLA+ and Lean 4 models (see [verification/README.md](verification/README.md)). Full workflow and independent release rules live in [CONTRIBUTING.md](CONTRIBUTING.md).

References: [ShotGrid Python API](https://developers.shotgridsoftware.com/python-api/reference.html) · [ShotGrid REST API](https://developers.shotgridsoftware.com/rest-api/)
