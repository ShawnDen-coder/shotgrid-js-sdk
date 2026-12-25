[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

阶段 A 只支持离线发现和输入校验，不读取凭证，也不请求站点。

## 安装与使用

需要 Node.js 22+。首次发布到 npm 后：

```sh
npm install -g shotgrid-cli
shotgrid --help
shotgrid commands --json
shotgrid entity find Task --validate --json
```

## 从源码运行

在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli describe entity find --json
pnpm --silent cli entity find Task --validate --json
pnpm test:cli
```

[完整示例](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.zh-CN.md) · [设计与实施阶段](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.zh-CN.md)
