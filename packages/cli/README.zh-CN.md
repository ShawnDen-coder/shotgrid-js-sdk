[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

阶段 A 只支持离线发现和输入校验，不读取凭证，也不请求站点。

## 安装与使用

需要 Node.js 22+。在本机使用 GitHub 用户名和具备 `read:packages` 权限的个人访问令牌（classic）登录 GitHub Packages。仅将 `@shawnden-coder` 作用域指向该服务，令牌在密码提示处输入，不要提交到仓库。

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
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

如果使用编程 Agent，可以[从 GitHub 安装 `shotgrid-cli` skill](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.zh-CN.md)。Skill 和 CLI 需要分别安装。

[完整示例](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.zh-CN.md) · [设计与实施阶段](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.zh-CN.md)
