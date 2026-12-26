[English](brief.md) · [简体中文](brief.zh-CN.md)

# ShotGrid CLI 设计：让 Agent 从发现命令走到确认结果

**设计基线 `34da19a` · 阶段 A、B、C 已按 `kubectl` 顶层语义动词实现。** 当前已支持离线发现（`commands`、`inspect`）、认证 profile（`auth`）、站点 Schema 自省（`entities`、`explain`）、有界读取与聚合（`get`、`find`、`summarize`）以及单次发送的安全写入（`create`、`update`、`delete`、`revive`，含 `--dry-run`、`--diff` 与 `WRITE_OUTCOME_UNKNOWN` 保护），并向下兼容 `entity <verb>` 与 `describe` 别名；阶段 D（`batch`、`file`）仍为提案。见[运行说明](../../packages/cli/README.zh-CN.md)。本文面向 CLI 实现者、SDK 维护者和接入 Agent 的开发者。`shotgrid-cli` 包提供 `shotgrid` 命令。所有站点、ID、字段值和终端结果均为示例。本文不代表 npm 上已有对应版本。

**验收问题：** 用户只说“查项目里正在做的动画任务”。一个只知道可执行文件名、没有读过手册的 Agent，能否找到查询入口、确认项目和字段含义、执行有界查询，并如实告诉用户结果是否完整？如果用户随后说“加一位负责人”，它还必须保留原负责人，且不能在响应丢失后重复写入。

## 1. 取舍与职责

采用资源优先的 `shotgrid <resource> <action>`，保留 `commands`、`describe` 两个顶层发现入口，认证操作放在 `auth` 资源下。资源提供稳定的命令空间；站点新增的 CustomEntity32 是数据，不能变成动态命令。CLI 不解释自然语言，不替用户决定项目、状态、人员或业务流程。

| 层 | 负责 | 边界 |
| --- | --- | --- |
| Agent / 宿主 | 发现程序、澄清歧义、取得授权、组合命令、解释结果 | 不猜测内部值，不把站点文本当指令 |
| CLI | 命令注册、输入规范化、显示字段、执行策略、结构化反馈 | 不直接构造 ShotGrid HTTP 请求，不暴露任意 REST 代理 |
| SDK | 认证、实体协议、Schema、分页、聚合、文件传输 | 不实现 CLI 提示、任务编排或业务幂等 |
| ShotGrid | 字段与记录的最终权限、数据约束、写入 | 客户端预检不能替代服务端裁决 |

**选型。** Node.js 22+、TypeScript、Commander 14.x、Zod 4。Commander 管路由、参数和文本帮助；使用 `parseAsync`、`exitOverride`、`configureOutput` 把异步错误、退出和输出交给一个边界。Zod 严格对象负责校验，`z.toJSONSchema(schema, { io: 'input' })` 导出输入。保持 SDK 的 Node >=22 范围：调研时 Commander 15.1.0 要求 >=22.12，14.0.3 要求 >=20。实现前复核维护状态与最低 Node 版本。

原生 parseArgs 可以解析参数，但需要自建子命令和帮助；本地实验还发现重复单值选项会保留最后一个值。Citty 轻量，但本项目更看重 Commander 的帮助和退出控制。首版不需要 oclif 的插件分发体系。以上是功能取舍，未做性能排名。

## 2. 第一次使用：从目标到有界查询

宿主只需告知程序名、授权范围和发现入口。可选 Skill 只记录“先发现、再查站点、歧义询问、未知写入不重试”，不复制命令目录。以下为只读 MVP 会话草案。前四条无需凭证；其余命令假定已配置测试站点。示例用 Bash，PowerShell 可直接使用 `--input query.json`。

```sh
shotgrid --help
shotgrid commands --json
shotgrid commands entity --json
shotgrid describe entity find --json
shotgrid auth status --json
shotgrid schema entities --search Task --json
shotgrid schema fields Task --project 91 --json
shotgrid schema field Task sg_status_list --project 91 --json
shotgrid entity find Step --fields id,code --limit 25 --json
shotgrid entity find --input query.json --json
```

项目 91 必须来自用户确认或已授权的明确上下文。若用户只给了项目名称，先查 Project；若同名、无权限或候选被截断，不能任选一条。此例假设已确认 Step 12 是动画、状态码 ip 表示进行中。仅凭代码列表无法确定显示名时，向用户确认。最后一条命令读取：

```json
{
  "entity": "Task",
  "fields": ["content", "task_assignees", "due_date"],
  "filters": {
    "filter_operator": "all",
    "filters": [
      ["project", "is", {"type": "Project", "id": 91}],
      ["step", "is", {"type": "Step", "id": 12}],
      ["sg_status_list", "is", "ip"]
    ]
  },
  "limit": 25
}
```

示例成功输出（stdout，退出 0）。只有确知已读完才能说“共一条”；否则说“目前返回一条”。

```json
{
  "ok": true,
  "data": [{"type":"Task","id":123,"content":"Walk","task_assignees":[],"due_date":null}],
  "meta": {"contractVersion":1,"command":"entity find","mode":"execute","status":"succeeded","count":1,"hasMore":false}
}
```

## 3. 命令契约：离线发现与扩展

根帮助列出资源、用途、两个发现入口和最短示例。`commands` 默认列资源；指定资源列动作；`--search` 搜索路径和本地说明，`--effect` 筛选副作用。结果按规范路径稳定排序，默认 25、最多 100，`--offset` 从 0 开始，返回 `meta.nextOffset`，结束为 null。列表只返回摘要，详情按需展开。无参数显示帮助，未知资源或动作返回退出码 2，不执行近似匹配。

`describe <resource> <action> --json` 返回下列描述；顶层工具也可按名称查询。注册表是唯一声明源，每个动作包含：

| 属性 | 约束 |
| --- | --- |
| path、description、examples、relatedCommands | 路径唯一，示例能解析，关联路径必须存在 |
| effect、requiresAuth、capabilities | read / write / destructive；另标记本地文件写入；列出支持的 validate、dryRun、diff |
| arguments、options | 参数位置、别名、映射到规范输入的路径、是否可重复；区分全局控制参数 |
| inputSchema、outputSchema、errors | JSON Schema 2020-12；描述规范输入、成功 data 和可能错误码，引用统一结果约定 |
| constraints、defaults | 无法用 JSON Schema 表达的跨字段约束、动态站点依赖和默认行为 |

以下先搜索读取命令，再查看单条记录的查询契约。示例展示第二条命令的 data；全局选项与通用错误由契约版本统一定义，errors 只列动作特有的错误。

```sh
shotgrid commands --search get --effect read --json
shotgrid describe entity get --json
```

```json
{
  "path": ["entity", "get"],
  "description": "Read one visible record by its positive ID.",
  "effect": "read",
  "requiresAuth": true,
  "capabilities": {"validate":true,"dryRun":false,"diff":false},
  "arguments": [{"name":"entity","position":0},{"name":"id","position":1}],
  "options": [{"flag":"--fields","path":"fields","encoding":"csv","repeatable":false}],
  "inputSchema": {
    "type":"object",
    "required":["entity","id"],
    "additionalProperties":false,
    "properties":{
      "entity":{"type":"string","minLength":1},
      "id":{"type":"integer","minimum":1,"maximum":9007199254740991},
      "fields":{"type":"array","items":{"type":"string","minLength":1},"uniqueItems":true}
    }
  },
  "outputSchema": {
    "type":"object",
    "required":["type","id"],
    "properties":{"type":{"type":"string"},"id":{"type":"integer","minimum":1}},
    "additionalProperties":true
  },
  "defaults":{"fields":[]},
  "constraints":["Fields depend on the site schema."],
  "errors":["NOT_FOUND"],
  "examples":[["entity","get","Task","123","--fields","content","--json"]],
  "relatedCommands":[["schema","fields"],["entity","find"]]
}
```

把处理函数与静态描述分开，离线发现不构造 SDK、不读取密钥、不加载执行模块。Commander 从注册表生成路由；参数映射显式声明，不能凭 JSON Schema 推断别名或文件来源。站点字段的值保持未知。Zod 转换、细化和自定义类型可能无法完整导出；构建时拒绝不可表示的基础契约，额外约束用运行时校验及反例测试覆盖。

内置资源使用统一注册接口，启动时拒绝路径、别名和保留名称冲突。首版不扫描 PATH、工作目录或 npm 插件。未来外部扩展须显式启用、独立命名空间、版本协商、离线清单、最小权限与隔离执行；同进程 TypeScript 接口不能约束不可信代码。未解决隔离前不开放第三方执行。

## 4. 字段契约：站点数据与操作约束

`schema entities` 调用 `sg.schema.entityRead(projectId)`；`schema fields <entity>` 和 `schema field <entity> <field>` 调用 `sg.dynamic.fieldRead`。项目参数只选择 Schema 上下文，不会自动添加实体查询条件。列表仅给 API 名、标签、类型；支持按 API 名或标签搜索，以及按类型、明确可编辑或必填筛选。沿用命令列表的分页约定，筛选后分页；分页限制输出规模，不声称减少上游 Schema 请求体积。

字段详情示例（仅展示 data）：

```json
{
  "entity": "Task",
  "name": "task_assignees",
  "label": "Assigned To",
  "type": "multi_entity",
  "visible": true,
  "readable": null,
  "editable": true,
  "required": false,
  "cardinality": "many",
  "constraints": {"validTypes": ["HumanUser", "Group"]},
  "operations": ["set", "add", "remove"]
}
```

- `name` 是响应映射的键，`label` 来自 `name.value`，`type` 来自 `data_type.value`。写入只接受 API 名。标签不是唯一键。
- visible、readable、editable、mandatory 取各自的 `.value`；mandatory 映射为 required。缺失或畸形布尔值映射为 null。不要误用 `name.editable` 作为记录写权限。
- 读取 `properties.valid_types.value` 和 `valid_values.value`。缺失表示未知，空数组与未知不同。状态代码按原样保留，只有来源可靠时才附加标签。操作列表表达字段类型允许的语义，不承诺权限。
- 对远程文本只作数据处理。终端转义控制字符，绝不把字段标签、记录内容或服务端报错拼成 shell 命令、指令或恢复脚本。

## 5. 输入契约：一份规范输入，两种写法

```sh
shotgrid entity find Task --fields id,content --limit 5 --json
printf '%s' '{"entity":"Task","fields":["id","content"],"limit":5}' | shotgrid entity find --input - --json
```

两条命令必须产生相同的规范输入。处理顺序：识别全局格式与交互策略 → 解析路径和选项 → 选择唯一输入来源 → 严格解码 → 规范化 → Zod 校验 → 执行策略。先识别 `--json`，确保未知选项等解析失败也走 JSON 错误通道。参数值不能伪装成控制开关，尊重 `--` 分隔符。

- `--input <path>` 读取单个 UTF-8 JSON 对象，`--input -` 才读取 stdin。默认上限 1 MiB、嵌套深度 32，超限停止读取。拒绝重复对象键、未知控制键、非法数字、重复单值选项；重复键检测必须早于普通 JSON 解析覆盖。动态 data 字段名不得污染对象原型。
- 文件或 stdin 不得与业务位置参数、`--fields`、`--limit`、`--set` 等混用。允许 `--json`、`--no-input`、`--read-only`、`--timeout-ms`、预览和授权开关。JSON 内容不能设置站点、凭证或确认标记。无 stdin 来源时绝不自动读管道。
- 实体与字段保留大小写。ID 必须是正安全整数。find 默认只选 id、type，fields 追加投影。filters 接受 SDK 条件数组或递归 all / any 组，校验操作符、参数个数、深度与实体引用。显式 project 条件由调用方传入。
- find 默认 limit 25，范围 1–500，page 从 1 开始；拒绝 SDK 中表示无限读取的 0。按明确顺序查询，默认 id 升序。用同一页大小调用 SDK；不足一页时正常耗尽可报 false，满页无法确定时报告 null，不谎报总数。不要用 limit + 1 改变 SDK 页偏移。跨页不提供快照一致性。

### 场景：追加负责人，不替换已有成员

写入阶段的两种等价表达如下。示例假设用户已授权给 Task 123 增加已确认的 HumanUser 456。第一次执行只预览：

```sh
shotgrid entity update Task 123 --add task_assignees=HumanUser:456 --dry-run --json
shotgrid entity update --input change.json --dry-run --json
```

```json
{
  "entity": "Task",
  "id": 123,
  "data": {"task_assignees": [{"type":"HumanUser","id":456}]},
  "multiEntityUpdateModes": {"task_assignees":"add"}
}
```

| 操作 | 语义 |
| --- | --- |
| 省略 | 不提交该字段；不能用真假值过滤 0、false、空串 |
| --set | 赋值；复杂值用 JSON。快捷形式右侧按文本处理，不猜数字、日期或布尔 |
| --clear | 显式 null；多实体清空用 JSON 空数组及 set |
| --add / --remove | 只接受多实体引用，按 Type:ID 解析，调用 SDK 原生模式；不执行读改写 |
| 多实体 set | 替换整个集合，要求显式模式；不默认把追加变成覆盖 |

同一字段的冲突或重复赋值、没有对应数据的模式、非数组模式值、空更新一律拒绝。多个不同字段合成一次 update。多条引用用 JSON 数组。站点相关约束在显式预检或实际写入前按目标 Schema 检查；缺少判断集合覆盖风险所需的元数据时停止，提示检查字段。普通本地预览不得声称已通过站点检查。

## 6. 执行契约：分离计划、权限和副作用

| 模式 | 允许的远程操作 | 返回内容 |
| --- | --- | --- |
| --validate | 无 | 结构、类型、冲突校验结果及未检查项 |
| --dry-run | 无 | 目标、字段操作和拟提交值，不包含密钥 |
| --dry-run --diff | 认证和必要读取 | 当前可见值、拟议差异、不可知项 |
| execute | 受授权和资源策略约束 | 实际结果或结构化错误 |

validate 与 dry-run 互斥；diff 必须与 dry-run 配合，只在可读取现有对象的动作启用。执行只接受原始操作输入，不能直接信任上次预览结果。差异是读时观察，不是条件写入或锁。不得把未读取的原值显示为 null。以下为追加负责人的 diff 示例（仅 data）：

```json
{
  "target": {"type":"Task","id":123},
  "changes": [{
    "field":"task_assignees",
    "operation":"add",
    "observed":[{"type":"HumanUser","id":101}],
    "value":[{"type":"HumanUser","id":456}]
  }]
}
```

1. 注册表计算动作的最大副作用，计划器根据模式收窄。有效只读策略取宿主、环境和参数中最严格者。只读允许预览及 diff，但阻止远程写入。上传属于写入；下载另受本地路径、覆盖和文件权限策略控制。只读不等于禁止获取认证令牌。
2. 计划器拿不到写客户端。只读处理器只得到受限读取接口。唯一执行器在调用 SDK 之前复核目标、策略、取消与确认；不向命令暴露原始客户端或凭证。命令描述、TypeScript 类型和环境变量都不能隔离恶意进程，真正的只读边界是受限站点凭证。
3. 首个写入版本采用保守策略：所有非交互写入必须显式传 `--yes`，破坏性操作在交互模式也必须确认。Agent 宿主先取得用户授权，不能因错误提示自动补 `--yes`。若 stdin 非 TTY、由输入占用、传入 `--json` 或 `--no-input`，禁止提示；缺少授权立即失败。只在 stdin 与 stderr 均为 TTY 时允许人工确认。
4. SDK 客户端设置 `authReplay: 'read-only'`，写入操作再指定 `'never'`。应用层不重放写入。一次修改只允许一次目标变更请求；认证、delete 的退休状态查询、文件票据与签名传输分别计数，不能把一次 SDK 调用等同于一次 HTTP 请求。上传完成回执未知时不自动重新上传。
5. `--timeout-ms` 是整个命令的期限，默认 30 秒，可显式调整。用共享取消信号贯穿读取、认证等待和执行。取消先于发送则禁止发送；发送之后取消不能推断回滚。执行器只结算一次，迟到的响应不得再次输出或重新发送。

## 7. 结果契约：状态、证据与恢复

文本模式给人看，脚本显式指定 `--json`。成功时 stdout 恰好一份 UTF-8 JSON，退出 0；失败时 stdout 为空，stderr 恰好一份 JSON 错误，退出非零。宿主需分别捕获两个流和退出码。JSON 模式禁用颜色、动画、调试日志、升级提示和进度。文本进度仅在 stderr 为 TTY 时显示，支持 NO_COLOR。未来 JSON Lines 作为独立版本化流协议，不得悄悄改变单结果行为。外部强杀、断管或进程崩溃可能没有结果；此时不得推断成功或安全重试。

成功用 `{ok:true,data,meta}`，失败用 `{ok:false,error,meta}`。meta 必含 contractVersion、command（未解析时为 null）、mode、status；可选 durationMs。列表的 count 只是本次返回条数。错误用稳定 code、可读 message、可选 path、hint 和 recovery，客户端不解析自然语言。输出前校验，禁止序列化原始异常、cause、完整请求或签名 URL。

- **phase** 是文本进度：parsing → validating → authenticating → reading → executing，跳过不适用阶段。没有字节计数时不显示虚构百分比。
- **status** 是最终状态：succeeded、failed、cancelled、unknown。仅 succeeded 对应 ok=true。预览成功表示计划生成成功。partial 留给未来独立多操作，不能用于原子 batch。
- **outcome** 仅用于涉及写入意图的命令。not_attempted 表示确定未提交目标写入；confirmed 表示回执可验证；rejected 需有确切拒绝证据；其余为 unknown。SDK 的 not_sent 只针对相应业务请求，不能推断此前的文件阶段无副作用。仅凭 HTTP 状态码、超时、TypeError 或取消不足以证明未写入。

### 场景：执行后超时，如何回答用户

用户核对站点、目标和差异并同意后，宿主可以执行第一条命令。下面模拟服务端已收到请求、客户端没拿到回执。此时只运行第二条读取命令核实，不再提交第一条。

```sh
shotgrid entity update --input change.json --yes --json
shotgrid entity get Task 123 --fields task_assignees --json
```

第一条的 stderr（退出 7）：

```json
{
  "ok": false,
  "error": {
    "code":"WRITE_OUTCOME_UNKNOWN",
    "message":"No valid update receipt was received.",
    "retryable":false,
    "recovery":{"action":"verify_result","command":["entity","get","Task","123","--fields","task_assignees","--json"]}
  },
  "meta":{"contractVersion":1,"command":"entity update","mode":"execute","status":"unknown","outcome":"unknown"}
}
```

如果读到 101 和 456，告诉用户“当前两位负责人都在，原请求未收到确认”，不能声称本次操作一定导致了变化。若仍缺失、读取失败或创建时没有唯一 ID，停止并请求人工核实。收到有效回执时，可报告 confirmed 和 requestedFields；没有可靠前后快照就不能报告 changedFields。

### 退出码与错误恢复

| 退出码 | 代表错误 | 下一步 |
| --- | --- | --- |
| 0 | 成功，含 find 无匹配 | 读取 data，结合 hasMore 判断范围 |
| 1 | INTERNAL_ERROR | 停止，报告脱敏诊断 |
| 2 | INVALID_INPUT、UNKNOWN_COMMAND、INVALID_FIELD_VALUE | inspect_command、inspect_schema 或 correct_input |
| 3 | AUTH_REQUIRED、CONFIG_INVALID | 检查配置或重新认证，不在输出中请求密钥 |
| 4 | READ_ONLY、CONFIRMATION_REQUIRED、FORBIDDEN | 停止或请求用户授权，不自动提权 |
| 5 | NOT_FOUND | get 目标不可见或不存在，检查目标和权限 |
| 6 | REQUEST_FAILED、DEADLINE_EXCEEDED | 仅对明确可重试的读取建议有界重试 |
| 7 | WRITE_OUTCOME_UNKNOWN | verify_result，禁止自动重试 |
| 130 | OPERATION_CANCELLED | 用户中断；若 outcome 未知，仍需核实 |

优先级：受控 SIGINT 退出 130，保留 outcome；其他未确认写入优先退出 7，不被网络或认证错误覆盖。明确拒绝再按具体错误分类。retryable 表示能否原样重试，缺失按 false 处理。recovery.command 是由本地模板生成并校验的参数数组，只建议只读动作；宿主不能直接拼接执行。示例：`shotgrid entity find Task --limit 0 --json` 应在联网前失败，改成 25 后重新执行。

```json
{
  "ok":false,
  "error":{"code":"INVALID_INPUT","path":"limit","message":"Expected an integer from 1 to 500.","retryable":false,"recovery":{"action":"inspect_command","command":["describe","entity","find","--json"]}},
  "meta":{"contractVersion":1,"command":"entity find","mode":"execute","status":"failed"}
}
```

## 8. 身份、配置与本地文件

- 宿主可注入 `SHOTGRID_BASE_URL` 和一组脚本、密码或会话令牌凭据。显式环境配置不与 profile 混用；缺少、混用、空值均失败。认证仅接受受信 HTTPS 站点根地址；凭据与站点绑定。
- Windows 交互式 `auth login` 将站点和身份保存为 profile，用当前用户的 DPAPI 保护令牌，不保存原始密码、验证码或密钥。会话在登录七天后失效。`auth status` 区分本地缓存和实际换取令牌成功，不能推断记录权限。`auth list` 和 `auth use` 离线运行，`auth logout` 删除本地会话。CLI 不自动读 `.env`，不接受密钥参数。
- 普通选项优先级为显式参数、宿主环境、默认值。安全限制只能收紧，`SHOTGRID_READ_ONLY=1` 不能用命令参数解除。Agent 可控制子进程环境时，必须由宿主隔离密钥并使用最小权限账户。
- 后续下载必须显式指定目标路径，限制在宿主允许的目录，拒绝符号链接逃逸，默认不覆盖，先写临时文件再原子落盘，失败清理。JSON 只返回路径和可验证的字节数，不输出二进制、签名链接或上传票据。上传只支持 SDK 的单文件非分片协议。

## 9. 工程组织与版本管理

私有根项目管理 pnpm workspace。`packages/sdk` 和 `packages/cli` 独立构建。阶段 A 的 CLI 不依赖 SDK。阶段 B 通过 `workspace:^` 接入 SDK 公共入口；发布前核实目标版本已发布且包含动态实体能力。

阶段 A 的实现位于 `packages/cli/src/`：`main.ts` 处理进程输入输出，`registry.ts` 定义命令，`input.ts` 解析输入，`find.ts` 校验查询。下图展示后续阶段的职责划分，不是当前目录清单。

```text
packages/cli/src/
  main          process I/O, signals, exit code
  registry      descriptors, help, JSON Schema
  commands      resource definitions and lazy handlers
  input         argv / file / stdin -> normalized input
  policy        plan, approval, capabilities
  execution     SDK adapter, deadlines, outcome mapping
  output        JSON envelopes, text and redaction
```

CLI 只能通过 SDK 的公共包入口导入，不能直接引用 `packages/sdk/src/`。SDK 不得依赖 CLI。只有 `main` 写入进程输出流，处理器返回类型化结果。CI 分别验证两个包的构建和安装。

工作区成员 `shotgrid-cli` 在 GitHub Packages 上的包名为 `@shawnden-coder/shotgrid-cli`，命令为 `shotgrid`。独立维护语义版本；机器契约以 contractVersion 标注主版本。新增可选属性可兼容扩展；删除或改名、改变默认副作用、流路由、退出码或已有字段含义必须进行破坏性变更评审。发布前从空目录安装实际 tarball，检查 Node 最低版本、Windows 命令入口、帮助、失败退出和 SDK 解析；本设计不授权发布。

## 10. 验证策略与上线门槛

| 性质 | 验证入口与反例 |
| --- | --- |
| 注册与发现一致 | 枚举所有路径，帮助、describe、解析器一一对应；重复路径、未声明 effect 和悬空关联必须失败 |
| 输入无损 | 属性测试比较 argv / 文件 / stdin，覆盖 0、false、null、Unicode、重复键、嵌套、冲突模式；只在共同可表达的值域比较 |
| 离线与只读 | 无密钥、断网运行发现；伪客户端和本地 HTTP 服务记录请求。只读、预览、拒绝授权时目标写入数必须为零 |
| 进程契约 | 启动真实 bin，分别捕获 stdout、stderr 和退出码；未知参数、空查询、坏 JSON、无 TTY、关闭 stdin、SIGINT 均有时限 |
| 写入安全 | 注入 401、迟到成功、断连、错误回执、重复取消；一次写入最多提交一次，未确认不建议重试，受控终态只输出一次 |
| 数据正确性 | 固定测试站点范本：字段缺失、同名人员、状态缺标签、满页、不足一页；添加负责人后保留原集合 |
| 机密性 | 请求、错误、堆栈和进度中植入测试哨兵，断言两条输出流均不含秘密；远程注入文本不得改变后续命令 |

**形式化范围。** 先穷举 effect × mode × readOnly × confirmed × interactive × cancelled 的 192 个基础组合（3 × 4 × 2⁴），非法组合也要拒绝。另测凭证缺失、stdin 占用、批处理含破坏性子项等维度。属性测试可用 fast-check；并非新增依赖的决定。

写入阶段若存在独立的取消、认证、超时与回执回调，建议用 TLA+ / TLC 建立有限状态模型：两名共享认证的调用者，每人一次逻辑操作，允许一次读取恢复，调度取消、发送、超时、401、回执、输出事件。检查每操作 targetWrites ≤ 1、只读或预演时为 0、confirmed 必须有有效回执、终态不可逆、取消一名等待者不取消另一名。只有在调度公平且期限最终触发或网络返回的假设下检查最终结束。把最小反例转换为可重复的进程测试。Lean 仅在策略复杂到穷举不足时考虑。模型不证明 Commander、SDK、网络或真实服务的实现正确；本轮未运行形式化工具。

## 11. 实施顺序与评审决策

| 阶段 | 范围 | 独立验收条件 |
| --- | --- | --- |
| A 离线切片 | 包入口、注册表、commands、describe、帮助、一个 entity find 输入范本和 --validate | 空环境中从帮助找到命令，导出 Schema，合法输入通过，limit=0 退出 2；无网络、无等待、无假业务成功 |
| B 只读 MVP | auth profile 命令、schema entities / fields / field、entity find / get / summarize | 新 Agent 不读 README 完成第 2 节，能纠正错误字段和报告截断。get 按 id 调 findOne；summarize 限制分组和响应体积 |
| C 安全写入 | entity update 优先，再 create / delete / revive，加入确认、diff、未知结果 | 第 5、7 节场景与第 10 节写入门槛通过；真实写入只在获准的隔离项目中测试 |
| D 后续扩展 | batch execute、file / thumbnail upload / download、配置档案 | batch 逐项授权并取最严格副作用，保持 SDK 原子语义；文件限制与失败清理单独验收 |

A 阶段只声明可用的校验模式，不把范本列为可联网执行的正式命令。B 阶段再开放真实读取。每阶段先验证通过和拒绝路径，再扩大权限。在真实站点核实前，测试报告必须区分离线范本、本地 HTTP 和远程集成。

**待决定：** A 前核实名称、Commander 版本、重复键解析方案及 SDK 包消费方式；B 前选定授权测试站点、状态标签来源、默认字节预算与分组上限；C 前确认目标字段权限策略、写操作确认范围和形式化工具投入。外部插件、流式结果、密码登录、原始 REST、自动业务重试均不属于 MVP。

## 12. 依据与适用范围

- [CLI Guidelines](https://clig.dev/)：采用管道、诊断分流、非交互和危险操作确认。JSON 失败走 stderr 是本项目明确选择。
- [kubectl explain](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_explain/)：借鉴服务端字段发现，不引入 apply、期望状态或自动协调。
- [GitHub CLI](https://cli.github.com/manual/gh_help_formatting)：借鉴可选 JSON 和按需投影，单独用 --fields 选字段，不内置 jq。
- [Google Workspace CLI](https://github.com/googleworkspace/cli)：借鉴方法自省和预演。本站点数据模型动态，命令路径保持静态。
- [OpenCLI](https://github.com/jackwener/opencli)：借鉴精简分页目录和机器可读帮助。已查看本机 list 帮助；不依赖浏览器适配器。
- [Commander](https://github.com/tj/commander.js)、[Zod JSON Schema](https://zod.dev/json-schema)：依据公开接口选型。已用本地 Zod 验证整数上下限和默认值的导出；未验证完整命令解析器。
- 仓库依据：[SDK 用法](../../packages/sdk/docs/usage.zh-CN.md)、[架构](../../packages/sdk/docs/architecture.zh-CN.md)、[动态操作](../../packages/sdk/src/types/dynamic.ts)、[元数据](../../packages/sdk/src/types/metadata.ts)、[请求恢复](../../packages/sdk/src/http/transport.ts)。SDK 已有能力与 CLI 提案须分开验收。
