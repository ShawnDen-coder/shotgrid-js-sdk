[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

CLI 支持认证 profile、离线发现和输入校验。实体查询仍只能离线校验，不会查询站点记录。

## 安装与使用

需要 Node.js 22+。在本机使用 GitHub 用户名和具备 `read:packages` 权限的个人访问令牌（classic）登录 GitHub Packages。仅将 `@shawnden-coder` 作用域指向该服务，令牌在密码提示处输入，不要提交到仓库。

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
shotgrid --help
shotgrid commands --json
shotgrid entity find Task --validate --json
```

## 登录和切换身份

在 Windows 的交互式终端运行：

```sh
shotgrid auth login
shotgrid auth list
shotgrid auth use studio
shotgrid auth status
shotgrid auth logout
```

`auth login` 提示输入 profile 名、HTTPS 站点和认证方式。可用用户名和密码（及可选的双因素验证码）、脚本名和密钥，或已有会话令牌。秘密输入不回显。登录成功后，CLI 通过 Windows 当前用户的 DPAPI 保护令牌，不保存密码、验证码或原始脚本密钥。本地会话自登录起固定有效七天；续期不会延长这一期限。其他平台暂不支持本地登录存储，可使用环境变量。

`auth list` 和 `auth use` 不联网；`auth use` 的名称应与登录时设置的 profile 名一致。`auth status` 在需要时续期，有效的本地访问令牌不另做远程验证（JSON 中 `verified` 为 `false`）。如果本地会话过期、续期被拒绝或续期结果无法确认，请重新运行 `auth login`。`auth logout` 删除当前本地 profile 和凭据，不撤销服务端令牌，也不清除环境变量。

CI 可以注入 `SHOTGRID_BASE_URL` 并提供以下**一组**凭据，然后运行 `shotgrid auth status --json`：

- `SHOTGRID_SCRIPT_NAME` 和 `SHOTGRID_SCRIPT_KEY`
- `SHOTGRID_USERNAME` 和 `SHOTGRID_PASSWORD`，可选 `SHOTGRID_AUTH_TOKEN`
- `SHOTGRID_SESSION_TOKEN`

环境变量优先，不与本地 profile 混用。CLI 不自动加载 `.env`，未提供完整配置时不会回退到个人账号。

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
