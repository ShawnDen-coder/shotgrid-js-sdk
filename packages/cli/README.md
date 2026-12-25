[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

This private workspace member supports offline discovery and validation only. It does not read credentials or contact a site. From the repository root:

```sh
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli describe entity find --json
pnpm --silent cli entity find Task --validate --json
pnpm test:cli
```

[Examples](../../README.md) · [Design and phases](../../docs/cli/brief.md)
