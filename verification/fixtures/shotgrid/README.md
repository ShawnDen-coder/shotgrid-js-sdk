# 离线 ShotGrid 测试样本

这些数据来自一个获准只读采样的演示项目，供 SDK、CLI 和验证模型共用。无需站点凭证。样本刻意覆盖不同任务状态、单人和多人指派、空关联与自定义实体，不代表站点的分布或完整数据。

- `records.json`：162 条 SDK 扁平记录（1 个项目、100 个任务、30 个版本、31 个自定义实体记录）。ID 按实体类型重新编号；用 `(type, id)` 匹配关联，不要将这些 ID 传回真实站点。人员只保留引用。项目名和枚举值已替换，日期统一平移。任务的 `entity` 和版本的非空 `sg_task` 可在样本内解析；其他引用可能没有对应记录。空数组仅代表本次采样未返回记录。
- `fields.json`：按实体和字段 API 名索引的 Schema 子集。显示名替换为字段名；保留字段类型、候选值结构和关联目标。缺失的元数据不代表允许写入。
- `cases.json`：每条用例的 `input` 供 CLI 校验。`matches` 是针对样本的分页前匹配数，不是远端总数；`error` 是预期的输入错误码。阶段 A 不执行远程查询，也不计算 `matches`。
- `model.json`：从记录提取的关系边、状态集合和指派人数。`syntheticBoundaries` 是人工构造的边界条件，与观测值分开。样本可以提供模型实例，不能证明所有输入或事件顺序下的性质。

## 在仓库根目录校验首个用例

```sh
pnpm --dir packages/cli build
node -p "JSON.stringify(require('./verification/fixtures/shotgrid/cases.json')[0].input)" | node packages/cli/dist/main.js entity find --input - --validate --json
```

预期退出码为 0，`data.valid` 为 `true`。将索引改为 4 可验证非法 `limit`，预期退出码为 2，stderr 返回 `INVALID_INPUT`。

更新时只导入脱敏投影，重新核对关联、匹配数和模型边；不要复制原始导出、站点地址、凭证、人员资料或附件。
