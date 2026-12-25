[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

Phase A supports offline discovery and validation only. It does not read credentials or contact a site.

## Install and run

Requires Node.js 22+. Sign in to GitHub Packages with your GitHub username and a personal access token (classic) with `read:packages`. Enter the token at the password prompt. Scope the registry to `@shawnden-coder` and keep credentials out of Git.

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
shotgrid --help
shotgrid commands --json
shotgrid entity find Task --validate --json
```

## Run from source

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli describe entity find --json
pnpm --silent cli entity find Task --validate --json
pnpm test:cli
```

Using a coding agent? [Install the `shotgrid-cli` skill from GitHub](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.md). The skill and the CLI are installed separately.

[Examples](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.md) · [Design and phases](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.md)
