[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

# 贡献指南

请在源码仓库根目录执行以下命令。使用与 CI 一致的 Node.js 22 和根 `package.json` 中 `packageManager` 指定的 pnpm 版本。SDK 构建 ESM、CommonJS 和类型声明，CLI 构建 `shotgrid` 命令入口。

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

在源码仓库中，`pnpm formal` 单独运行 SDK 和 CLI 的形式化验证。工具准备及共享样本说明见 `verification/README.md`。

根项目只负责工程命令。`packages/sdk` 和 `packages/cli` 各自维护版本与依赖，使用 `pnpm --filter shotgrid-js-sdk test` 或 `pnpm --filter shotgrid-cli test` 分别测试。`pnpm lint:boundaries` 检查生产源码和包声明，禁止 SDK 依赖 CLI，也禁止跨包访问私有文件。SDK 指南直接维护在 `packages/sdk/docs/`。打包时只复制根目录 README、贡献指南和 CLI 设计稿。

- `docs:check` 检查中英文标题和代码块结构、表格行数、语言切换及本地链接。文档变更请同步维护两种语言。
- `typecheck` 检查两个包的源码，以及 SDK 示例、测试和 `packages/sdk/tests/types.test-d.ts` 中的类型断言。
- `test` 运行 SDK 协议测试和 CLI 离线测试，无需真实站点或凭据。SDK 的 HTTP 超时测试需要本机回环端口。
- 先执行 `pnpm build`，再执行 `pnpm test:package`。后者分别安装两个包的归档，验证 SDK 的 ESM、CommonJS 和类型声明，以及 CLI 的命令入口与退出码。
- `fmt` 用 Biome 格式化支持的文件。`lint` 检查格式、导入顺序和推荐规则，`lint:fix` 应用安全修复。

修改兼容行为时，更新 [Python 行为约定](packages/sdk/docs/python-compatibility.zh-CN.md)，并为可观察差异补充协议范本。协议测试不代表真实服务器上的一致性验证。请勿在测试中放入私有站点地址、凭据或生产数据。

新增代码前请阅读[模块架构](packages/sdk/docs/architecture.zh-CN.md)。环境示例使用服务端 `SHOTGRID_*` 变量，不要把脚本密钥写入浏览器打包示例。

## 文档站

在仓库根目录运行 `pnpm docs:dev`，按终端输出的本地地址访问 `/shotgrid-js-sdk/` 下的中英文文档。用 `pnpm docs:build` 构建并检查发布产物，用 `pnpm docs:preview` 预览产物。请编辑原有 Markdown，不要修改 `docs/site/.generated` 或 `docs/site/dist` 内的生成文件。要发布新页面，请在 `docs/site/pages.mjs` 中登记两个语言版本。

启用部署时，在仓库的 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。Documentation 工作流会在 PR 中构建，但只从 `master` 部署。手动重新部署时，在 **Actions → Documentation → Run workflow** 中选择 `master`。

## 提交前检查

`pnpm install` 的 prepare 脚本会在仓库检出目录安装 Lefthook，CI 和仅生产依赖安装会跳过。依赖自身的 postinstall 被禁用，由本项目脚本明确控制安装。可运行 `pnpm hooks:install` 手动重装。

pre-commit 用 Biome 检查暂存文件，并检查全部源码、示例和测试的类型。它只检查，不改写、重新暂存或 stash 部分暂存文件。CI 也检查整个目录，避免未暂存文件掩盖问题。此处 Biome 不格式化 Markdown/YAML，这些文件需要直接维护。VS Code 配置使用 Biome 与 tsx。

## 集成与发布包检查

oRPC、Zod、React/Vue 和 TanStack Query 是验证示例所用的可选开发依赖，精确固定版本，不应进入核心运行时导入或 peer dependencies。浏览器集成测试构建核心库和前端范本，拒绝 Node 内置模块垫片及含服务端凭据的模块。RPC 测试使用内存中的真实 Fetch 请求和直接 SSR 调用，不监听端口，也不需要真实凭据。Hooks/composables 进行类型检查，未进行挂载界面的测试。

`packages/sdk/tests/package/tsconfig.json` 故意不配置源码别名，用于检查实际发布的声明文件及仅类型子路径。源码和示例使用自引用别名，使示例始终使用公共包导入，而无需先构建。

## 独立发布

合并到 `master` 后，CI 等待质量检查、两个包的测试和形式化验证全部通过，再调用 Release。Cocogitto 7.0.0 按改动路径和 Conventional Commits 分别计算版本。例如，修改 SDK 源码的 `fix` 只升 SDK 补丁版本。没有符合条件的提交就跳过该包。

1. 预演：在 **Actions → Release → Run workflow** 选择 `master`，默认预览两个包的自动升版。也可指定单个包或试算 `patch`、`minor`、`major`。手动运行只在临时检出中生成版本与 CHANGELOG，结果见运行摘要，不推送或发布。
2. 自动升版：首次迁移时，runner 将历史 `v1.2.0` 映射为本地 `sdk-1.2.0`，不推送该别名。Release 只修改待升版包的 `package.json` 和 CHANGELOG。它使用内置的 `GITHUB_TOKEN` 一次性推送版本提交和新标签，不创建第二个 PR。若分支或标签规则拒绝写入，整个推送失败，不会发布。
3. 自动发布：Release 直接为每个新标签调用 Publish。合并前请确认仓库允许 Actions 更新 `master`、创建标签及 GitHub Release，并配置好下面的发布权限。

本地验证不需要发布凭证：

```sh
pnpm test:release
pnpm build
pnpm test:package
```

Publish 只使用仓库内置的 `GITHUB_TOKEN`，需要 `packages: write` 和 `contents: write`。工作流给包名添加 `@shawnden-coder/` 前缀，上传到 GitHub Packages，成功后创建 GitHub Release。维护者直接推送 `sdk-1.2.1` 或 `cli-0.1.0` 这类稳定标签也会触发 Publish。若包已上传但缺少 Release，在 **Actions → Publish → Run workflow** 选择 `master`，填写原标签，将 `target` 设为 `release`。仅在确认该版本未上传时使用 `both`，不要重打标签。
