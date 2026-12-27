[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

# 参与贡献

本仓库采用 pnpm workspace，独立维护并发布三个包：`shotgrid-js-sdk`（`packages/sdk`）、`shotgrid-cli`（`packages/cli`）和 `pi-shotgrid`（`packages/pi-shotgrid`）。

## 环境与日常检查

请在仓库根目录使用 Node.js 22 和根 `package.json` 指定的 pnpm 版本执行：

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

开发单个包时可单独运行测试：

```sh
pnpm --filter shotgrid-js-sdk test
pnpm --filter shotgrid-cli test
pnpm --filter pi-shotgrid test
```

`pi-shotgrid` 的测试脚本会自动先构建 `shotgrid-cli`，用于执行真实 CLI 契约测试。

源码仓库中可单独运行形式化验证：`pnpm formal`（或 `pnpm formal:sdk`、`pnpm formal:cli`、`pnpm formal:pi`）。工具准备、保证范围与变异检查见 [verification/README.zh-CN.md](verification/README.zh-CN.md)。

## 各项检查的作用

- `docs:check`：校验根文档、三个包的 README、SDK 专题文档、CLI 文档与验证文档的中英标题/代码块/表格结构一致性；同时校验语言切换行格式、`skills/shotgrid-cli/SKILL.md` 与 `packages/pi-shotgrid/skills/shotgrid-cli/SKILL.md` 完全一致，以及用户指南中没有重新混入已废弃的旧命令示例。
- `lint:boundaries`：校验 `packages/sdk` 和 `packages/cli` 的生产导入与依赖清单，防止反向依赖或跨包引用私有源码。
- `typecheck`：检查全部包源码、SDK 示例、测试以及 `packages/sdk/tests/types.test-d.ts` 类型断言。
- `test`：在无需真实 ShotGrid 站点和凭证的前提下，运行 SDK 协议测试、离线 CLI 测试以及 Pi 插件策略/契约测试。
- `test:package`：需先运行 `pnpm build`。将三个包各自打包为 `.tgz` 并在隔离临时目录安装，验证模块导出、类型声明、CLI 可执行文件、清单字段和打包内容。
- `fmt` / `lint` / `lint:fix`：使用 Biome 执行格式化、导入排序与 lint 检查。

## 维护文档与文档站

三个包各自在仓库内维护独立的中英 README（`packages/sdk/README*.md`、`packages/cli/README*.md`、`packages/pi-shotgrid/README*.md`）；根 `README*.md` 只作为 Monorepo 门户。

- 请同步更新英文（`.md`）与中文（`.zh-CN.md`）版本。
- 只编辑原始 Markdown 文件，不要修改 `docs/site/.generated/` 或 `docs/site/dist/` 中的生成产物。
- 在可独立发布的包 README 中链接仓库内其他位置的文件时，请使用完整 GitHub URL（`https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/...`），文档站构建脚本会自动将其改写为站内路由。
- 新增需要发布的页面时，请将它加入 `docs/site/pages.mjs` 对应的语义化分组中。

本地预览与构建检查：

```sh
pnpm docs:dev      # 在 /shotgrid-js-sdk/ 下启动本地预览
pnpm docs:build    # 生成页面、构建站点并校验全部静态链接
pnpm docs:preview  # 本地预览 docs/site/dist
```

站点通过 GitHub Actions 部署（**Settings → Pages → Build and deployment → Source → GitHub Actions**）。PR 会执行构建与链接校验，推送到 `master` 后自动部署。

## 代码约定

- 变更 Python 兼容行为时，请同步更新 [packages/sdk/docs/python-compatibility.zh-CN.md](packages/sdk/docs/python-compatibility.zh-CN.md) 并补充协议测试样本。不要提交真实站点地址、凭证或生产数据。
- 新增 SDK 模块前请先阅读 [packages/sdk/docs/architecture.zh-CN.md](packages/sdk/docs/architecture.zh-CN.md)。
- 可选全栈集成依赖（`@orpc/*`、`zod`、`react`、`vue`、`@tanstack/*-query`）仅作为精确锁版本的 devDependencies 供示例验证使用，不得进入核心运行时导入或 peerDependencies。
- 浏览器构建测试会同时打包核心 SDK 和前端示例，并拒绝任何 Node 内建模块或含凭证的服务端模块泄漏。

## 提交前检查

`pnpm install` 会通过 prepare 脚本在源码仓库安装 Lefthook（CI 和生产安装会跳过）。如需手动重装，运行 `pnpm hooks:install`。

Pre-commit 仅对暂存文件运行 Biome 检查并执行完整 typecheck，不会自动改写或重新暂存文件；CI 会检查完整工作树。

## 独立发版

合并到 `master` 后，CI 会等待质量检查、三个包的打包检查以及形式化验证全部通过，再触发 Release 工作流。Cocogitto（`cog.toml`）根据改动路径与 Conventional Commits 只为受影响的包递增版本（tag 格式为 `sdk-*`、`cli-*`、`pi-shotgrid-*`）。

1. **预览**：在 `master` 上手动运行 **Actions → Release → Run workflow**。手动触发只在临时环境中预览版本号与 changelog，不会推送或发布。
2. **自动升版**：Release 仅更新受影响包的 `package.json` 和 `CHANGELOG.md`，使用内置 `GITHUB_TOKEN` 原子推送提交和 tag。
3. **自动双发**：Publish 并行执行两个仓库发布任务，全部成功后创建 GitHub Release：
   - **`publish-npm`**：通过 **OIDC Trusted Publishing**（`id-token: write`、Node 24 / npm 11.5.1+、`--provenance --access public`）将无作用域包名（`shotgrid-js-sdk`、`shotgrid-cli`、`pi-shotgrid`）发布到 **npmjs.org**，无需保存 `NPM_TOKEN`。由于 `pi-shotgrid` 已包含 `pi-package` 关键词与 `pi` 清单，发布到 npmjs.org 后会自动进入 [Pi 插件市场（pi.dev/packages）](https://pi.dev/packages)。
   - **`publish-gpr`**：添加 `@shawnden-coder/` 作用域，将 `shotgrid-cli` 的 `shotgrid-js-sdk` 依赖改写为 `npm:@shawnden-coder/shotgrid-js-sdk@<range>`，并使用 `GITHUB_TOKEN` 将镜像发布到 **GitHub Packages**。

**npmjs.org Trusted Publishing 一次性配置**：

1. 先手动发布一次各包（`npm publish --access public`），确保包已在 npmjs.org 创建。
2. 在 npmjs.com 打开 **Package → Settings → Trusted Publisher → GitHub Actions**，填入：
   - Owner：`ShawnDen-coder`
   - Repository：`shotgrid-js-sdk`
   - Workflow：`publish.yml`

本地无发布凭证也可验证发布逻辑：

```sh
pnpm test:release
pnpm build
pnpm test:package
```

如需单独补发某个目标或补建缺失的 GitHub Release，请在 `master` 上手动运行 **Actions → Publish → Run workflow**，填入原 tag（如 `sdk-1.2.1`、`cli-0.3.1` 或 `pi-shotgrid-0.1.1`），并选择 `target`：`all`、`npm`、`gpr` 或 `release`。不要重新打 tag。
