[English](README.md) · [简体中文](README.zh-CN.md)

# 验证与形式化模型

本目录存放三个包（`shotgrid-js-sdk`、`shotgrid-cli`、`pi-shotgrid`）共用的跨包验证资料。验证过程不读取 ShotGrid 凭证，不需要远端站点，也不会随 npm 包发布。

| 范围 | TypeScript 测试 | TLA+ 与 Lean 4 检查 |
| --- | --- | --- |
| `shotgrid-js-sdk` | `pnpm test:sdk` | `pnpm formal:sdk` |
| `shotgrid-cli` | `pnpm test:cli` | `pnpm formal:cli` |
| `pi-shotgrid` | `pnpm --filter pi-shotgrid test` | `pnpm formal:pi` |
| 全部三个包 | `pnpm test` · `pnpm typecheck` | `pnpm formal` |

说明：SDK 超时测试需要允许监听本机回环地址的临时端口。

## 目录结构

```text
verification/
  check.mjs             按目标运行 TLA+、Lean 4 与反例变异检查
  fixtures/
    boundaries/         scripts/check-boundaries.mjs 的负向测试样本
    shotgrid/           多包测试共用的脱敏 ShotGrid 记录、字段与用例
  tla/
    Sdk.{tla,cfg,mutations.json}
    Cli.{tla,cfg,mutations.json}
    PiShotgrid.{tla,cfg,mutations.json}
  lean/
    Model/Sdk.lean（含 mutations）
    Model/Cli.lean（含 mutations）
    Model/PiShotgrid.lean（含 mutations）
```

请勿在 `fixtures/shotgrid/` 中放入真实生产导出、站点 URL 或凭证。

## 工具准备

日常 TypeScript 测试不依赖形式化工具。`pnpm formal` 只使用本机工具，不会自动下载：

1. 安装 **Java**（已验证 Java 21）和 `lean/lean-toolchain` 指定的 **Lean 4**。将 `java`、`lean` 加入 `PATH`，或设置环境变量 `JAVA_BIN`、`LEAN_BIN` 为绝对路径。Windows 上脚本也会识别用户目录下 `~/.cache/shotgrid-verify/{jre,lean-4.37.1-windows}/bin`。
2. 从 [TLA+ v1.7.4](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4) 获取 `tla2tools.jar`，设置 `TLC_JAR` 指向该文件，或放在 `~/.cache/shotgrid-verify/tla2tools.jar`。脚本会校验固定版本的 SHA-256。
3. 运行上表中的命令。如需单独编译全部 Lean 证明，可在 `lean/` 目录执行 `lake build`。

## 保证范围

| 模型 | 断言与代码对照 | 未覆盖范围 |
| --- | --- | --- |
| `tla/Sdk.tla` | 同一客户端两个调用方、三种重放策略、读写搭配。检查认证互斥、等待者对应工作、旧 401 不使新令牌失效、重放次数与终态稳定。对照 [SDK 回归测试](../packages/sdk/tests/verification.test.ts)。 | 假定每代令牌不同、原子交接、适配器只结算一次；不证明时限、服务端提交或跨进程行为。 |
| `lean/Model/Sdk.lean` | 证明页大小边界、物理页/偏移还原逻辑偏移、二叉过滤组编解码保留结构、显式更新模式保留数组。 | 自然数不是 JS 浮点数；过滤叶子抽象化。 |
| `tla/Cli.tla` | 枚举 192 个初态（3 副作用 × 4 模式 × 4 布尔量）。检查提示、授权、离线模式、`OutcomeSound`、终态稳定、单次输出和取消后不再派发。对照 `packages/cli/src/{policy,client,main}.ts`。 | 仅限单次命令；合并超时与取消为停止事件，不能撤回已发出请求。 |
| `lean/Model/Cli.lean` | 校验页码/页大小/安全偏移；证明写入与提示充要条件、预览规则、每字段单一操作（`single_op`）、`confirmed_requires_receipt` 与 `unconfirmed_dispatch_is_unknown`。 | 假设已完成 Schema 类型转换；`diff` 仅用于可读的更新/恢复目标。 |
| `tla/PiShotgrid.tla` | 覆盖 `bash`、`tool`、`slash` 三条入口的只读模式、UI 可用性、预演、不透明包装与 `envOverride`。验证拦截、先预演后审批及禁止未授权写入。对照 `packages/pi-shotgrid/extensions/{policy,tool,commands,preview}.ts`。 | 不建模外部 shell 解析细节、LLM 行为或 ShotGrid 服务端权限。 |
| `lean/Model/PiShotgrid.lean` | 证明 `decideCall` 策略内核的 `no_write_in_readonly`、`write_requires_ui_and_consent`、`opaque_and_override_blocked`。对照 `packages/pi-shotgrid/extensions/{policy,config,tool,commands}.ts`。 | 覆盖抽象后的决策表，不包含任意 shell 字符串分词。 |

以上模型为手工抽象；TypeScript 与模型之间通过契约与回归测试对拍，尚未做自动化代码等价提取。

## 修改与排错

每个模型头部均注明对应源文件与假设。修改实现或契约时，请同步更新模型、断言和 TypeScript 测试。

`*.mutations.json` 每项格式为 `[性质名, 原文, 错误替换]`。`check.mjs` 会先在临时目录运行未改模型，再逐项注入错误替换，要求 TLC/Lean 准确报出对应性质被破坏。输出 `DETECTED` 表示刻意引入的错误已被拦截，并非生产缺陷。

单独复现失败：

- **TLA+**：在 `verification/tla/` 运行 `java -cp <jar绝对路径> tlc2.TLC <Model>`（`<Model>` 为 `Sdk`、`Cli` 或 `PiShotgrid`）。
- **Lean 4**：在 `verification/lean/` 运行 `lean Model/<Model>.lean`。

请沿反例轨迹核查真实源码，确认可触发时先补充回归测试，不要为通过检查而放宽断言。
