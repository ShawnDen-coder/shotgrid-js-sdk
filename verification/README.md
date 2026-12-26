# SDK 与 CLI 验证

在仓库根目录安装工作区依赖后执行。验证不读取 ShotGrid 凭证，不需要远端站点。SDK 超时测试需要允许监听本机回环地址的临时端口。

| 范围 | TypeScript / Node | TLA+、Lean 和反例检查 |
| --- | --- | --- |
| SDK | `pnpm test:sdk` | `pnpm formal:sdk` |
| CLI | `pnpm --dir packages/cli test` | `pnpm formal:cli` |
| 两者 | `pnpm test`、`pnpm typecheck` | `pnpm formal` |

## 目录归属

- `packages/sdk/` 和 `packages/cli/` 各自包含源码和测试。CLI 设计稿在 `docs/cli/`，SDK 指南和示例在 `packages/sdk/docs/`、`packages/sdk/examples/`。
- 本目录只存放跨包验证资料，不随 npm 包发布。下表中的模型路径相对于本目录。`fixtures/shotgrid/` 是两套测试共用的脱敏样本，不能放入原始导出或凭证。
- `check.mjs` 运行两套模型和反例检查。每个模型的变异用例紧邻模型文件；`lean/` 共用一个 Lake 项目，`tla/` 按模型分别配置 TLC。

## 工具准备

普通测试不依赖形式化工具。`pnpm formal` 使用以下本机工具，不自动下载：

1. 安装 Java（已验证 Java 21）和 `lean/lean-toolchain` 指定的 Lean 4。将 `java`、`lean` 放到 PATH，或设置 `JAVA_BIN`、`LEAN_BIN` 为可执行文件的绝对路径。Windows 也能识别用户目录下 `.cache/shotgrid-verify/{jre,lean-4.37.1-windows}/bin` 中的对应工具。
2. 从 [TLA+ v1.7.4](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4) 获取 `tla2tools.jar`。设置 `TLC_JAR` 为文件路径，默认使用用户目录下的 `.cache/shotgrid-verify/tla2tools.jar`。脚本核验固定版本的 SHA-256。
3. 运行上表的形式化命令。若已配置 Lake，可在 `lean/` 运行 `lake build` 单独构建全部证明。无需 Python 或 Agent 技能。

## 保证范围

| 模型 | 断言与代码对照 | 未覆盖范围 |
| --- | --- | --- |
| `tla/Sdk.tla` | 同一客户端两个调用方、三种重放策略、四种读写搭配。检查认证获取互斥、等待者有对应工作、旧 401 不使新令牌失效、重放次数和终态稳定。对照 [SDK 回归测试](../packages/sdk/tests/verification.test.ts) 的受控并发、失败、取消与超时测试。 | 假定每代令牌不同、获取后原子交接、适配器每次只结算一次。不证明完成时限、服务端是否提交、主动过期或多个进程间的行为。 |
| `lean/Model/Sdk.lean` | 证明页大小边界、物理页和页内偏移能还原逻辑偏移、二叉过滤组编解码保留结构、显式更新模式保留数组。TypeScript 用数组切片、嵌套过滤组和更新参数检查实际转换。 | 自然数不是 JavaScript 浮点数；过滤叶子与字段值抽象化，不证明远端查询语义。 |
| `tla/Cli.tla` | 从 3 种副作用 × 4 种模式 × 只读、已确认、可交互、已取消四个布尔量（192 个初态）出发，检查提示、授权、离线模式、写入 `outcome` 合理性（`OutcomeSound`）、终态、单次输出和取消后不再派发。对照 `packages/cli/src/policy.ts`、`client.ts` 与 `main.ts`。 | 单次命令。将超时和取消合并为停止事件，停止不能撤回已发出的请求。不证明结果一定到达。 |
| `lean/Model/Cli.lean` | 校验正整数页码、1–500 页大小和安全偏移；证明写入与提示的充要条件、预览策略、每字段只能有一个操作（`single_op`），以及写入回执分类不误报确认（`confirmed_requires_receipt`）与未确认派发标记为 `unknown`（`unconfirmed_dispatch_is_unknown`）。 | 假设字段值已完成 Schema 类型转换，diff 只用于可读的更新/恢复目标；交互资格不等于授权。 |

[CLI 测试](../packages/cli/tests/) 使用 TypeScript 验证实际进程的流路由、退出码、恢复路径、192 组合策略对拍、本地 HTTPS 读写闭环、单次写入防重放和[脱敏输入](fixtures/shotgrid/README.md)。模型是手工抽象，未证明 TypeScript 与模型等价。

## 修改与排错

模型头部记录对应源文件与假设。修改实现或设计契约时，同时检查模型、断言和实现测试。`*.mutations.json` 每项为 `[性质名, 原文, 错误替换]`。脚本在临时目录运行未改模型，再逐个替换。TLC 必须报告指定性质被违反并给出状态轨迹；Lean 必须在对应定理的证明处失败。`DETECTED` 表示刻意引入的错误被发现，不是生产代码缺陷。

若原模型失败，先在对应目录复现：`java -cp <jar绝对路径> tlc2.TLC Sdk`（在 `tla/`）或 `lean Model/Sdk.lean`（在 `lean/`）；CLI 将 `Sdk` 换为 `Cli`。沿反例事件顺序检查实际源码，能触发时先增加回归用例，不要为通过检查而放宽断言。
