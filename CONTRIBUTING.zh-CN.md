[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

# 贡献指南

项目将 TypeScript 构建为 ESM、CommonJS 和合并后的类型声明。使用 Node.js 22 与 CI 保持一致。`packageManager` 固定 pnpm 版本；`pnpm-workspace.yaml` 明确允许构建工具所需的 esbuild 安装脚本。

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
- `typecheck` 检查源码、示例、运行时测试类型，以及 `packages/sdk/tests/types.test-d.ts` 中预期失败的类型断言。
- `test` 使用 Axios adapter 协议范本，不需要真实站点或凭据。
- `test:package` 执行 ESM/CommonJS 冒烟测试，并编译依赖构建后声明文件的消费端。先执行 build。
- `fmt` 用 Biome 格式化支持的文件。`lint` 检查格式、导入顺序和推荐规则，`lint:fix` 应用安全修复。

修改兼容行为时，更新 [Python 行为约定](packages/sdk/docs/python-compatibility.zh-CN.md)，并为可观察差异补充协议范本。协议测试不代表真实服务器上的一致性验证。请勿在测试中放入私有站点地址、凭据或生产数据。

新增代码前请阅读[模块架构](packages/sdk/docs/architecture.zh-CN.md)。环境示例使用服务端 `SHOTGRID_*` 变量，不要把脚本密钥写入浏览器打包示例。

## 提交前检查

`pnpm install` 的 prepare 脚本会在仓库检出目录安装 Lefthook，CI 和仅生产依赖安装会跳过。依赖自身的 postinstall 被禁用，由本项目脚本明确控制安装。可运行 `pnpm hooks:install` 手动重装。

pre-commit 用 Biome 检查暂存文件，并检查全部源码、示例和测试的类型。它只检查，不改写、重新暂存或 stash 部分暂存文件。CI 也检查整个目录，避免未暂存文件掩盖问题。此处 Biome 不格式化 Markdown/YAML，这些文件需要直接维护。VS Code 配置使用 Biome 与 tsx。

## 集成与发布包检查

oRPC、Zod、React/Vue 和 TanStack Query 是验证示例所用的可选开发依赖，精确固定版本，不应进入核心运行时导入或 peer dependencies。浏览器集成测试构建核心库和前端范本，拒绝 Node 内置模块垫片及含服务端凭据的模块。RPC 测试使用内存中的真实 Fetch 请求和直接 SSR 调用，不监听端口，也不需要真实凭据。Hooks/composables 进行类型检查，未进行挂载界面的测试。

`packages/sdk/tests/package/tsconfig.json` 故意不配置源码别名，用于检查实际发布的声明文件及仅类型子路径。源码和示例使用自引用别名，使示例始终使用公共包导入，而无需先构建。

## 独立发布

使用 Cocogitto 7.0.0（`cog`）。PR 检查 Conventional Commits。按改动路径分别计算 SDK 与 CLI 的版本，`fix` 升补丁，`feat` 升次版本。每次只选一个包，禁止用裸 `cog bump --auto` 联动升版。配置见根目录 `cog.toml`。

在干净的 master 副本中运行 `git fetch origin --tags`，确保已有完整历史。首次迁移时，如果没有 `sdk-*` 标签，先在本地执行 `git tag sdk-1.2.0 v1.2.0`，为旧标签建立版本基线。此别名不推送，不删除或移动旧标签。CLI 从占位版本 `0.0.0` 开始。

```sh
cog bump --package cli --auto --dry-run
cog bump --package sdk --auto --dry-run
pnpm test:release
pnpm build
pnpm test:package
```

确认发布权限后，对目标包去掉 `--dry-run`。Cocogitto 更新该包的 package.json、CHANGELOG，并在本地创建提交和标签。检查 `git show --stat HEAD` 和 `git tag --points-at HEAD`。只有确认目标版本正确且提交已获准进入 master 时才推送，例如 `git push --atomic origin HEAD:master refs/tags/cli-0.1.0`。若 master 受保护，先走 PR，在合入的升版提交上核对版本和变更日志再推标签。不要推送全部标签。

推送 `sdk-1.2.1` 或 `cli-0.1.0` 这类稳定标签才触发 Publish。需要 npm 包名权限、仓库的 `NPM_TOKEN` 和 GitHub Packages 写权限。两个 registry 都成功后，工作流用该包的变更日志创建 GitHub Release。部分失败时先核对已发布的版本，再用原标签手动选择缺失的 `npm` 或 `github`，最后单独选择 `release` 补建 Release。不要重打标签。
