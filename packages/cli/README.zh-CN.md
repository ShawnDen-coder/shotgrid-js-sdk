[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

这是私有工作区成员。阶段 A 只支持离线发现和输入校验，不读取凭证，也不请求站点。在仓库根目录执行：

```sh
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli describe entity find --json
pnpm --silent cli entity find Task --validate --json
pnpm test:cli
```

[完整示例](../../README.zh-CN.md) · [设计与实施阶段](../../docs/cli/brief.zh-CN.md)
