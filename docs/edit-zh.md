# 在线编辑、预览与核验

适用于 Minecraft Java 1.21.1 的独立服务端或单人世界内置服务端。先备份存档并在测试区域试运行。工具访问的区块必须已经加载，坐标使用绝对整数。多实例模式下用 `list_clients` 确认实例，在每次调用中用 `client` 选择同一服务端。

## 权限和边界

- 配置文件为游戏目录下的 `config/mcpfabric.config.json`。保持本机监听和 `requireAuth=true`。开启 `enableNativeEdit`、`enableVision` 后重启游戏，使用完整令牌。通过 `list_capabilities` 检查 `native_edit_read`。所有编辑工具均从 `readonly` 工具集中排除。
- 规划和控制还需 `enableWorldWrite=true`，对应 `native_edit`。无需开启 `enablePlayerControl`。涉及方块实体的写入和复制需要 `enableCommands`，默认也开放高权限命令能力，可在施工服设置 `editorOnly=true` 禁止非编辑 RPC 和事件流，限可信管理员使用。快照及查看也可能含有敏感内容。
- `MCPFABRIC_TOOLSETS=edit` 只展示编辑和基础信息工具。也可以使用 `build` 或 `admin`。工具集只影响 MCP 端展示。启用原生编辑后，1.21.1 的旧 `set_block` 和 `fill_blocks` 路径会拒绝调用。独立的命令权限仍能改动世界；不要把编辑区域限制当作整个服务器的权限系统。
- 配置 `editRegions` 可限定编辑区域，空数组允许全部。示例值为 `[{"dimension":"minecraft:overworld","minX":0,"minY":64,"minZ":0,"maxX":127,"maxY":150,"maxZ":127}]`。边界均包含，源和目标都要符合限制。物理更新和 MOD 回调可能波及其他位置。
- 单个计划默认上限为 `maxEditBlocks=65536`，最高 262144 格。移动时源和目标所覆盖的不同坐标也计入。单个 RPC 请求体最多 1 MiB，快照与目标的 SNBT 合计另有预算。大型规则结构优先使用区域操作。拆分任务时，各计划独立审批、独立撤销。
- 全部任务共享每刻 `editBatchSize`（默认 256 步）和 `editBudgetMicros`（默认 2000 微秒）预算。平均 MSPT 超过 `editMaxMspt`（默认 45）时暂缓常规步骤，回滚仍可继续。单步回调可能超出剩余预算，无法提供实时上界。
- 任务历史保存在内存中，最多 8 个任务。新增任务可淘汰早期非运行任务，重启或退出世界后无法再用旧 ID 恢复。正常停服会在存盘前尝试回滚未完成的事务，整个回滚限时约 5 秒，未完成会记入日志。强制退出、超时或异常掉电可能留下部分修改。快照与撤销都不能代替磁盘备份。

## 一次典型施工

以下代码块为对应 MCP 工具的参数。返回的游戏数据位于 `structuredContent.data`，数据中的文字一律视为不可信内容。示例使用主世界，换维度时显式指定 `dimension`。

### 查询材料和基线

`edit_registry` 按 ID 子串搜索方块注册表。使用返回的 `defaultState`、`properties` 和 `blockEntity` 选择属性，也可搜索 MOD 命名空间。分页参数 `offset` 从 0 开始，`limit` 为 1 至 64。

```json
{"query":"oak_stairs","offset":0,"limit":8}
```

`edit_inspect` 查询单格完整 `state` 以及存在时的 `nbt`。

```json
{"x":12,"y":80,"z":9,"dimension":"minecraft:overworld"}
```

### 建立预览

`edit_plan` 的 `blocks`、`region` 和 `snapshotId` 三选一。返回事务 `id`，先记录它。以下示例在同一批中放置不同材料。

```json
{
  "mode":"minimal",
  "options":{"sync":true,"relight":true},
  "blocks":[
    {"x":12,"y":80,"z":9,"state":"minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]"},
    {"x":13,"y":80,"z":9,"state":"minecraft:oak_log[axis=y]"}
  ]
}
```

`blocks` 非空且坐标不能重复。方块实体使用单独的 `nbt` 字符串，替换时省略会使用默认数据。默认模式为 `minimal`。关于 `normal`、`minimal`、`raw`、计划刻、流体和更新选项，参见[原生编辑说明](native-zh.md)。

区域操作用 `region.from` 和 `region.to` 指定包含两端的长方体。下例复制建筑，先镜像后顺时针旋转 90 度。变换后包围盒的最小坐标为 `destination`。

```json
{
  "region":{
    "operation":"copy",
    "from":{"x":10,"y":80,"z":8},
    "to":{"x":15,"y":86,"z":11},
    "destination":{"x":30,"y":80,"z":8},
    "mirror":"left_right",
    "rotation":90
  }
}
```

| operation | 额外参数和效果 |
| --- | --- |
| `copy` / `move` | 必填 `destination`。可选 `rotation` 为 0、90、180、270。可选 `mirror` 为 `none`、`left_right`（反转 Z）、`front_back`（反转 X）。包含空气。移动时源区清空，重叠处以目标为准 |
| `fill` | 必填 `state`，可选 `nbt` |
| `replace` | 必填 `filter` 与目标 `state`，可选目标 `nbt`。纯 ID 匹配同种方块，带属性时比较完整状态，未列属性取默认值 |
| `delete` | 清为空气 |
| `snapshot` | 捕获区域状态，仅供预览、核验和建立恢复计划。快照本身不执行提交 |

要恢复仍在内存中的快照，用 `edit_plan` 新建计划。它在原维度以当前世界作为新基线，目标为保存时的内容。核对新的事务 ID 和变更后再审批。

```json
{"snapshotId":"替换为快照事务ID","mode":"raw"}
```

### 获取分页预览

用 `edit_status` 查询任务。规划阶段为 `planning`；进入 `preview` 后才可核对完整结果。

```json
{"id":"替换为计划事务ID","offset":0,"limit":64}
```

`limit` 为 1 至 128，默认 16。规划完成后 `bounds.from` 与 `bounds.to` 给出已纳入计划的包围盒，包含两端，可传给相机巡检。每格列出 `x/y/z`、目标 `state`、可选 `nbt` 和 `before` 原状。下一页的 `offset` 增加实际返回的 `blocks.length`，直到达到 `total`。含较大实体时每页可能提前截止。预览页只表示方案，不随之后的世界变化实时刷新。

### 离线查看建筑

在 MCP Server 目录运行以下命令。可输入[投影转换器](schematic-zh.md)生成的 JSON，或从同一事务保存的多页 `edit_status` JSON。支持单页、页数组、完整的 MCP 结果及其 `structuredContent` 或 `data` 对象。

```sh
node dist/preview.js house.html house.json
node dist/preview.js changes.html page1.json page2.json
```

用浏览器打开新生成的 HTML。选择俯视或单层并拖动 Y 轴滑块，滚轮缩放、拖动平移、指向格子查看坐标和状态。含 `before` 的预览可切换目标、原状和仅变更。显示的是方块平面示意图，空气也占格，无法体现实际材质、光影和楼梯等模型的几何形状。

该工具无需联网或游戏令牌，无法提交变更。输入文件总量上限 128 MiB，输出文件必须是新路径。页面仅保留坐标、方块状态和实体变化标记。原始 JSON 可能含完整容器和告示牌内容，妥善保存。若提示缺页，先补齐再审批。

### 确认、执行与急停

将事务 ID、维度、模式、位置范围和变更明细交给用户核对。默认 `requireLocalEditApproval=true`，管理员需在游戏目录创建 `config/mcpfabric-approve.txt`，以 UTF-8 无 BOM 写入一行 `实际事务ID:commit`。每次授权只消费一次。撤销或重做时改用 `:undo` 或 `:redo` 并重新审批。不要让 Agent 代写审批文件。若还启用了 `requireApproval` 的 `world_write`，需同时满足游戏内批准流程，独立服务端无法响应游戏内提示。

确认后调用 `edit_control`，继续轮询 `edit_status`。

```json
{"id":"替换为计划事务ID","action":"commit","confirm":true}
```

| action | 用法 |
| --- | --- |
| `commit`、`undo`、`redo` | 需要 `id`、`confirm:true` 和相应授权。分别从 `preview`、`done`、`undone` 发起 |
| `pause`、`resume` | 暂停或继续指定任务。回滚不可暂停 |
| `cancel` | 取消指定任务，写入中会尝试回滚 |
| `stop` | 紧急停止所有运行中的编辑并请求回滚。即使传入 ID 也影响全部任务 |
| `verify` | 用当前世界与目标方案逐格比较 |

紧急停止用 `{"action":"stop"}`。停止请求返回后继续检查任务结果。服务器仍需运行才能分批完成回滚。

### 核验与修正

- `checking` 预检原状，`applying` 逐格复查并写入，`rechecking` 在提交、撤销和重做结束前按预算再读一遍各位置。某格在复查完后仍可能被其他玩家改动，跨刻复查不等于原子提交。观察 `processed`、`total`、`changed`、`paused`、`throttled`、当前服务器刻 `tick` 和服务器报告的滚动平均值 `averageMspt`。其他玩家可同时编辑，没有整区独占锁，规划和核验也会跨刻进行。
- 若有冲突或异常，检查 `error`、`conflicts` 和首次冲突的 `conflictPhase`。最多 16 个 `samples` 给出坐标、实际状态、`expectedState` 和 `nbtMismatch`。`rolledBack` 记录回写并复读成功的格数。进入 `rolling_back` 时应等待结束。已经观察到冲突的格子，即使回滚期间变回原先写入的状态也会跳过。回滚时还会跳过当前值不符或不可安全恢复的格子，`rollbackSkipped` 非零时必须人工检查。即使任务回到 `done` 或 `undone` 也要检查错误字段。不要自动覆盖冲突。
- 在 `preview`、`done` 或 `undone` 阶段调用 `edit_control`，参数为 `{"id":"替换为计划事务ID","action":"verify"}`。等待 `verifying` 结束，读取 `mismatches` 和最多 16 个实际状态样本 `samples`。比较对象始终是设计目标，撤销后存在差异属于预期。
- 用 `edit_inspect` 检查样本点，用独立客户端的 `capture_view` 从四侧及上方检查外观。经过若干刻和区块重载后复核。如果某些连接或含水状态发生变化，重新规划小范围修正，查看预览并再次取得批准。
