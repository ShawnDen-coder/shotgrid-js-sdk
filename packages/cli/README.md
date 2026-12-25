[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

Phase A supports offline discovery and validation only. It does not read credentials or contact a site.

## Install and run

Requires Node.js 22+. After the first npm release:

```sh
npm install -g shotgrid-cli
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

[Examples](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.md) · [Design and phases](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.md)
