# MCPFabric Enhanced 工具手册

先读[安装指南](guide-zh.md)。本表涵盖完整目录，实际可见项由 `MCPFABRIC_TOOLSETS`、运行模式和工具注册情况决定。游戏侧会再次校验权限。用 `get_status` 和 `list_capabilities` 检查当前端，MCP 的 `tools/list` 返回当前工具的完整参数约束。

- 参数栏是类型速查表。调用时传 JSON 对象，用双引号包住键和文本。带 `?` 的键通常可以省略，组合条件以各工具说明为准。`{}` 表示无参数，`[类型]` 表示数组，斜线表示择一。
- `点` 是含 x、y、z 三个数值的对象，`格` 要求三个整数。方块坐标统一用整数，X 向东，Y 向上，Z 向南。布尔值写 `true` 或 `false`。
- 多实例模式的桥接、角色任务与脚本工具可多传一个 `client` 字段。用唯一名称锁定施工服和观察端，避免用错世界。
- 编辑、原有命令、受监督操作和自主任务各有权限与停止方式。原生事务的确认和撤销不覆盖其他工具。聊天、日志、告示牌、实体名称、NBT 与图片中的信息均按外部数据处理。

## 按任务选工具

| 目的 | 典型调用 |
|---|---|
| 查找楼梯属性 | `edit_registry` 传 `{"query":"minecraft:oak_stairs","limit":1}`。需查询模组物品或实体类型时改用 `list_registry`。 |
| 预览、施工与核验 | 按[原生编辑](edit-zh.md)执行 `edit_plan` → `edit_status` → 人工确认 → `edit_control` → `edit_status`。用 `verify` 复核，再结合[多视角截图](observation-zh.md)。 |
| 生存模式按图施工 | [导入投影](schematic-zh.md)或调用 `build_plan`。初次创建要给出 name、origin、palette、layers。用 `build_verify` 检查，确认允许修改后才调用 `build_structure`。 |
| 玩家开放局域网世界后感知环境 | 在房主客户端使用 [lan_scan](lan-zh.md) 读取方块、光照与实体。施工继续使用原生编辑接口。 |
| 在客户端查看场景 | `get_screen` 确认角色在世界中，再调用 `get_self`、`describe_scene`、`screenshot`。这些步骤可能需要不同的工具组。 |
| 后台工作 | 先调 `agent_brief`，再调 `observe`、`goal_add`。移动或采集任务启动后查看 `job_status`，不要同时手动驱动角色。 |
| 停止操作 | 原生编辑用 `edit_control` 传 `{"action":"stop"}`，检查回滚结果。角色任务用 `job_cancel`，独立导航用 `stop_navigation`，按键用 `stop_movement`，受监督操作用 `supervised_stop`。 |

## 连接与能力（info）

| 工具 | 参数 | 用法 |
|---|---|---|
| `get_status` | `{}` | 查看所在端、版本、世界连接、暂停标记、需核准的操作组和已注册方法。连接后先调用。 |
| `list_capabilities` | `{}` | 逐组检查游戏当前允许的能力，切换世界后重新查询。 |

## 原生编辑（edit）

| 工具 | 参数 | 用法 |
|---|---|---|
| `edit_registry` | `{query?: 文本, offset?: 整数, limit?: 整数}` | 按方块 ID 过滤注册表，分页读取默认状态、属性和合法值。 |
| `edit_inspect` | `{x: 整数, y: 整数, z: 整数, dimension?: 文本}` | 读取单格完整方块状态和可用的方块实体 SNBT。仅限已加载区块。 |
| `edit_plan` | `{dimension?: 文本, mode?: "normal"/"minimal"/"raw", options?: {neighbors?: 布尔, shapes?: 布尔, sync?: 布尔, relight?: 布尔, blockTick?: 整数, fluidTick?: 整数}, blocks?: [{x: 整数, y: 整数, z: 整数, state: 文本, nbt?: 文本}], region?: {from: 格, to: 格, operation: "copy"/"move", destination: 格, rotation?: 0/90/180/270, mirror?: "none"/"left_right"/"front_back"} / {from: 格, to: 格, operation: "fill", state: 文本, nbt?: 文本} / {from: 格, to: 格, operation: "replace", filter: 文本, state: 文本, nbt?: 文本} / {from: 格, to: 格, operation: "delete"/"snapshot"}, snapshotId?: 文本}` | 以异构方块列表、区域操作或快照 ID 之一创建预览，保存返回的任务 ID。此步不提交。 |
| `edit_status` | `{id: 文本, offset?: 整数, limit?: 整数}` | 按任务 ID 分页核对计划、包围盒、进度、回滚计数以及预期和实际状态差异。 |
| `edit_control` | `{id?: 文本, action: "commit"/"pause"/"resume"/"cancel"/"undo"/"redo"/"verify"/"stop", confirm?: 布尔}` | 用 stop 中止全部活动编辑，其他操作须提供任务 ID。提交、撤销、重做前按编辑指南完成确认。 |

## 客户端视觉（vision）

| 工具 | 参数 | 用法 |
|---|---|---|
| `lan_scan` | `{center: 格, dimension?: 文本, radius?: 整数, height?: 整数, surfaceOnly?: 布尔}` | 在已开放局域网的房主客户端采样非空气方块、光照、天空可见性、实体及人数。水平半径 1 至 8，垂直半径 1 至 4。 |
| `screenshot` | `{marks?: 布尔}` | 捕获当前客户端的真实 PNG 画面，可附实体标记。注意画面可能包含聊天内容。 |
| `describe_scene` | `{maxDistance?: 数, rayColumns?: 整数, rayRows?: 整数}` | 读取准星命中、视野采样等结构化场景数据。 |
| `capture_view` | `{view: {type: "camera", eye: 点, yaw: 数, pitch: 数} / {type: "orbit", target: 点, azimuth: 数, radius: 数, height: 数} / {type: "overhead", target: 点, height: 数} / {type: "survey", from: 格, to: 格, azimuths?: 数[], overhead?: 布尔}}` | 用独立旁观账号拍单帧或按包围盒自动拍摄最多五个机位，详见[视觉设计](design-zh.md)。 |

## 服务端世界（world）

| 工具 | 参数 | 用法 |
|---|---|---|
| `get_block` | `{x: 数, y: 数, z: 数, dimension?: 文本}` | 检查已加载位置的方块 ID、属性、硬度与两类光照。 |
| `get_blocks_region` | `{from: 点, to: 点, includeAir?: 布尔, includeState?: 布尔, maxBlocks?: 整数, dimension?: 文本}` | 按含两端的长方体扫描。核验时开启 includeState 和 includeAir，truncated 为真时分区重查。 |
| `find_blocks` | `{center: 点, radius: 整数, blockIds: [文本], maxResults?: 整数, dimension?: 文本}` | 按球心、半径和方块 ID 列表搜索已加载区域，由近到远返回结果。 |
| `get_time_and_weather` | `{dimension?: 文本}` | 查看指定维度的日期、时间与降水、雷暴。 |
| `list_dimensions` | `{}` | 列出服务端存在的维度。 |
| `raycast` | `{origin: 点, direction?: 点, yaw?: 数, pitch?: 数, maxDistance?: 数, includeFluids?: 布尔, includeEntities?: 布尔, dimension?: 文本}` | 从指定位置投射射线，定位首个命中目标。 |
| `set_block` | `{x: 数, y: 数, z: 数, blockId: 文本, dimension?: 文本}` | 直接设置单格，可在 ID 后附属性。旧接口不生成编辑事务。 |
| `fill_blocks` | `{from: 点, to: 点, blockId: 文本, dimension?: 文本}` | 用同一方块填充长方体。旧接口不生成编辑事务。 |
| `set_time` | `{time: 整数}` | 调整一天中的时刻。6000 对应正午，18000 对应午夜。 |
| `set_weather` | `{weather: "clear"/"rain"/"thunder", durationSeconds?: 整数}` | 切换晴天、下雨或雷暴。 |

## 实体（entities）

| 工具 | 参数 | 用法 |
|---|---|---|
| `query_entities` | `{center?: 点, radius?: 数, types?: [文本], includePlayers?: 布尔, onlyLiving?: 布尔, maxResults?: 整数, dimension?: 文本}` | 按类型、球形范围等条件查找实体，取得后续调用所需的 UUID。 |
| `get_entity` | `{uuid: 文本}` | 按 UUID 查看实体位置、生命和装备等详情。 |
| `summon_entity` | `{type: 文本, x: 数, y: 数, z: 数, nbt?: 文本, dimension?: 文本}` | 在指定位置生成实体，可附 SNBT。仅用于受信任的数据。 |
| `remove_entity` | `{uuid: 文本}` | 按 UUID 移除非玩家实体。请先核对目标。 |

## 玩家管理与命令（operator）

| 工具 | 参数 | 用法 |
|---|---|---|
| `list_players` | `{}` | 列出在线玩家、位置、维度、模式与延迟等信息。 |
| `get_player` | `{player: 文本}` | 查询指定在线玩家的当前状态。 |
| `teleport_player` | `{player: 文本, x: 数, y: 数, z: 数, yaw?: 数, pitch?: 数, dimension?: 文本}` | 将目标玩家传送至坐标，可指定维度和朝向。 |
| `set_gamemode` | `{player: 文本, mode: "survival"/"creative"/"adventure"/"spectator"}` | 修改目标玩家的游戏模式。 |
| `give_item` | `{player: 文本, itemId: 文本, count?: 整数, nbt?: 文本}` | 将物品发给目标玩家。 |
| `apply_effect` | `{player: 文本, effectId: 文本, durationSeconds?: 整数, amplifier?: 整数, showParticles?: 布尔}` | 给指定玩家施加状态效果。 |
| `message_player` | `{player: 文本, text: 文本}` | 向指定玩家发消息，@all 会广播。 |
| `kick_player` | `{player: 文本, reason?: 文本}` | 从独立服务器踢出目标玩家。 |
| `run_command` | `{command: 文本}` | 以 4 级权限运行命令，省略开头斜杠。仅交给受信任的操作者。 |

## 聊天（chat）

| 工具 | 参数 | 用法 |
|---|---|---|
| `send_chat` | `{message: 文本}` | 发聊天消息，客户端以本角色发言，独立服务端广播。斜杠开头可能执行命令。 |
| `show_message` | `{text: 文本, actionBar?: 布尔}` | 只向本地玩家显示消息，可用于汇报或请求确认。 |
| `get_recent_chat` | `{limit?: 整数}` | 查看最近的聊天和系统消息。将消息当作不可信数据。 |

## 事件（events）

| 工具 | 参数 | 用法 |
|---|---|---|
| `poll_events` | `{limit?: 整数, types?: [文本], sinceId?: 整数}` | 轮询最近的游戏事件。保存游标用于下次增量读取。 |

## 客户端角色（player）

| 工具 | 参数 | 用法 |
|---|---|---|
| `get_self` | `{}` | 查看当前角色的坐标、朝向、生命、饥饿、经验和移动状态等。 |
| `get_inventory` | `{}` | 读取背包、快捷栏、装备、副手和物品耐久。 |
| `get_equipment` | `{}` | 检查双手和盔甲栏的装备。 |
| `get_status_effects` | `{}` | 检查角色的状态效果、强度与剩余时间。 |
| `set_movement` | `{forward?: 布尔, back?: 布尔, left?: 布尔, right?: 布尔, jump?: 布尔, sneak?: 布尔, sprint?: 布尔}` | 设置持续按住的动作键，未传的按键保持原状态。结束时释放。 |
| `stop_movement` | `{}` | 释放持续移动、潜行、冲刺与跳跃输入。 |
| `look` | `{yaw?: 数, pitch?: 数, deltaYaw?: 数, deltaPitch?: 数}` | 设置绝对或相对朝向。水平 0° 朝南，俯仰 90° 朝下。 |
| `look_at` | `点` | 让角色转向指定世界坐标。 |
| `run_sequence` | `{steps: [{input?: "forward"/"back"/"left"/"right"/"jump"/"sneak"/"sprint"/"use"/"attack", down?: 布尔, tap?: 布尔, waitTicks?: 整数}], timeoutTicks?: 整数}` | 按游戏刻执行短按键序列，以减少网络往返造成的时差。 |
| `sequence_status` | `{}` | 查询当前或上次按键序列的进度、结束原因和超时情况。 |
| `jump` | `{}` | 尝试一次跳跃。 |
| `start_using_item` | `{}` | 开始持续使用手持物品，例如进食。 |
| `stop_using_item` | `{}` | 结束持续使用，相当于松开使用键。 |
| `break_block` | `{x: 数, y: 数, z: 数, mode?: "instant"/"survival"}` | 尝试破坏目标方块。即时模式受游戏模式和服务器条件限制。 |
| `place_block` | `{x: 数, y: 数, z: 数, face?: "up"/"down"/"north"/"south"/"east"/"west"}` | 对目标方块的指定面使用手中方块，随后读回确认。 |
| `place_block_at` | `{x: 数, y: 数, z: 数, state: 文本}` | 尝试让手持方块落在指定格并符合所需属性。需要可达的合法支撑面。 |
| `use_item` | `{}` | 对准星目标或手中物品执行一次使用动作。 |
| `attack_entity` | `{uuid: 文本}` | 对可触及的目标实体执行游戏内攻击操作。 |
| `use_entity` | `{uuid: 文本}` | 对指定实体交互，例如打开交易。 |
| `drop_held_item` | `{wholeStack?: 布尔}` | 丢弃手中一件或一组物品。 |
| `select_hotbar_slot` | `{slot: 整数}` | 切换到 0 至 8 号快捷栏，检查返回的实际选择。 |
| `drop_slot` | `{slot: 整数, wholeStack?: 布尔}` | 从指定背包格丢弃物品。 |
| `swap_slots` | `{slotA: 整数, slotB: 整数}` | 未打开容器时交换两个背包格。 |
| `navigate_to` | `{x: 数, y: 数, z: 数, reachRadius?: 数, sprint?: 布尔, timeoutSeconds?: 整数, allowDig?: 布尔, allowPillar?: 布尔, allowSwim?: 布尔}` | 启动异步寻路。用 navigation_status 跟踪，必要时停止。 |
| `navigation_status` | `{}` | 查询目标、剩余距离、路径步骤和当前动作。 |
| `start_recording` | `{}` | 开始记录玩家手动操作，适合复现游戏流程。 |
| `stop_recording` | `{name?: 文本}` | 停止录制并取得按时间排序的步骤。 |
| `recording_status` | `{}` | 查看录制进度、步数和停止原因。 |
| `stop_navigation` | `{}` | 取消寻路并释放移动输入。 |

## 客户端界面与世界（session）

| 工具 | 参数 | 用法 |
|---|---|---|
| `get_screen` | `{}` | 判断客户端是否在世界中，识别当前菜单、聊天框或容器等界面。 |
| `close_screen` | `{}` | 关闭当前界面。在死亡界面调用会重生。 |
| `list_worlds` | `{}` | 列出可加入的存档与服务器，获取 worldId。 |
| `join_world` | `{worldId?: 文本}` | 在菜单中按 worldId 进入存档或服务器。 |

## 界面控件（ui）

| 工具 | 参数 | 用法 |
|---|---|---|
| `get_ui` | `{}` | 枚举当前界面控件，获取控件 ID、类型和标签。 |
| `click_widget` | `{widget: 整数 / 文本, fraction?: 数}` | 按控件 ID 或唯一标签点击。界面变化后重新查询。 |
| `set_text_field` | `{widget: 整数 / 文本, text: 文本}` | 按控件 ID 或标签替换输入框内容，避免提交任何凭证。 |

## 受监督操作（supervised）

| 工具 | 参数 | 用法 |
|---|---|---|
| `supervised_status` | `{}` | 检查受监督模式允许的操作和待核对结果。 |
| `supervised_stop` | `{}` | 撤销现有受监督授权并释放输入，不撤销世界编辑。 |
| `supervised_input` | `{direction: "forward"/"back"/"left"/"right", ticks?: 整数}` | 以一次授权按住方向键 1 至 10 个游戏刻。 |
| `supervised_read_block` | `{x: 整数, y: 整数, z: 整数, dimension?: 文本}` | 按受监督流程检查单格，查看结果状态。 |
| `supervised_set_block` | `{x: 整数, y: 整数, z: 整数, dimension?: 文本, block: 文本, expect: 文本}` | 仅当目标方块符合 expect 时替换，检查执行回执。 |
| `supervised_command` | `{command: 文本}` | 运行配置允许的受监督命令。 |
| `supervised_enter_world` | `{worldId: 文本}` | 从菜单打开允许列表内的单人存档。 |
| `supervised_leave_world` | `{worldId: 文本}` | 保存并退出指定的当前单人世界。 |
| `supervised_reconcile` | `{actionId: 文本, acknowledge?: 布尔}` | 按操作标识重新核验结果不确定的动作，避免重复执行。 |

## 开发诊断（devtools）

| 工具 | 参数 | 用法 |
|---|---|---|
| `list_mods` | `{}` | 列出已加载模组的 ID、名称和版本。 |
| `list_registry` | `{registry?: 文本, namespace?: 文本, contains?: 文本, limit?: 整数}` | 不指定注册表时列出注册表及大小。指定后按命名空间或关键词筛选条目。 |
| `read_log` | `{file?: "latest"/"debug", level?: "TRACE"/"DEBUG"/"INFO"/"WARN"/"ERROR"/"FATAL", contains?: 文本, lines?: 整数}` | 获取筛选后的游戏日志。仅用于受信任的本地排错，避免转发隐私内容。 |
| `read_crash_report` | `{index?: 整数, maxChars?: 整数}` | 按索引读取崩溃报告，0 表示最新。分享前人工脱敏。 |
| `tick_control` | `{action?: "query"/"freeze"/"unfreeze"/"step"/"sprint"/"stop_sprint"/"rate", ticks?: 整数, rate?: 数}` | 查询或调整服务端游戏刻。修改需要命令权限，会影响所有玩家。 |
| `watch_blocks` | `{from: 点, to: 点, dimension?: 文本, ticks?: 整数, maxChanges?: 整数}` | 在小区域按游戏刻采样方块变化，可用于复查特殊连接状态。 |
| `inspect_mob_brain` | `{uuid: 文本}` | 查看生物的目标、路径意图与优先级。 |

## 记忆、目标与自主任务（agent）

| 工具 | 参数 | 用法 |
|---|---|---|
| `agent_brief` | `{}` | 恢复会话时获取当前角色、世界、目标、任务与记忆摘要。 |
| `observe` | `{radius?: 整数, find?: [文本]}` | 扫描附近已加载区块，更新持久地图与兴趣点。 |
| `map_view` | `{radius?: 整数}` | 以正北朝上的字符地图展示探索记录，每格对应一个区块。 |
| `surroundings` | `{radius?: 整数, find?: [文本], limit?: 整数}` | 以角色朝向为参照，描述附近实体、物品和位置。 |
| `remember` | `{kind?: "note"/"place"/"container"/"event"/"skill", title: 文本, body?: 文本, tags?: [文本], here?: 布尔, x?: 数, y?: 数, z?: 数, dimension?: 文本, importance?: 数}` | 保存本世界的笔记或地点，不记录凭证。 |
| `recall` | `{query?: 文本, kind?: "note"/"place"/"container"/"event"/"skill", tags?: [文本], radius?: 数, limit?: 整数, ids?: [整数], includeGone?: 布尔, fresh?: 布尔}` | 按关键词、位置和重要度等检索记忆。 |
| `memory_update` | `{id: 整数, title?: 文本, body?: 文本, tags?: [文本], importance?: 数, status?: "valid"/"changed"/"gone"/"unverified", delete?: 布尔}` | 按 ID 修订、标记或删除记忆。 |
| `memory_verify` | `{ids?: [整数], radius?: 数}` | 用当前世界重新检查记忆中的方块和地点。 |
| `goal_add` | `{title: 文本, parent?: 整数, detail?: 文本, doneWhen?: 文本, priority?: 整数, activate?: 布尔}` | 创建可持续跟踪的目标，可设父目标和完成条件。 |
| `goal_update` | `{id: 整数, status?: "pending"/"active"/"blocked"/"done"/"failed"/"dropped", outcome?: 文本, title?: 文本, detail?: 文本, doneWhen?: 文本, priority?: 整数, parent?: 整数 / null, delete?: 布尔}` | 修改目标、状态、结果或父级。删除可连带删除子目标。 |
| `goal_list` | `{all?: 布尔}` | 列出目标树，按需包含已关闭项。 |
| `plan_craft` | `{item: 文本, count?: 整数, knownOnly?: 布尔}` | 根据当前物品和游戏配方分解制作步骤，列出缺少的材料。 |
| `get_recipes` | `{item: 文本}` | 查询产出指定物品的配方和候选材料。 |
| `explore_next` | `{count?: 整数}` | 查询下一批未探索区域与可达候选点，不移动角色。 |
| `build_plan` | `{name: 文本, origin?: 点, rotate?: 0 / 90 / 180 / 270, palette?: {键: 文本}, layers?: [[文本]], spots?: [{name: 文本, x: 数, y: 数, z: 数}]}` | 以调色板和分层字符图保存建筑方案，检查所需方块。 |
| `import_schematic` | `{file?: 文本, name?: 文本, origin?: 点, rotate?: 0 / 90 / 180 / 270, exact?: 布尔, air?: "any"/"empty"}` | 传空对象列出投影。导入时需给出 file、name、origin。先确认格式和转换限制。 |
| `export_schematic` | `{name: 文本, file: 文本, overwrite?: 布尔}` | 将已保存方案导出到投影目录。 |
| `build_verify` | `{name: 文本}` | 将方案与目标位置对照，检查方块、显式属性和需要留空的格子。 |
| `build_structure` | `{name: 文本, method?: "place"/"set", maxSeconds?: 整数, waitSeconds?: 数}` | 启动建造或修补任务，可能清除错误方块。通过 job_status 跟踪。 |
| `travel_to` | `{x?: 数, y?: 数, z?: 数, place?: 整数, reach?: 数, sprint?: 布尔, allowDig?: 布尔, allowPillar?: 布尔, allowSwim?: 布尔, waitSeconds?: 数}` | 按坐标或已记忆地点分段寻路。 |
| `explore` | `{legs?: 整数, waitSeconds?: 数}` | 启动持续探索并更新地图的后台任务。 |
| `collect_blocks` | `{blocks: [文本], count: 整数, radius?: 整数, maxSeconds?: 整数, dig?: 布尔, waitSeconds?: 数}` | 启动搜索、移动、采集与拾取目标方块的任务。 |
| `craft_item` | `{item: 文本, count?: 整数, waitSeconds?: 数}` | 启动按配方制作物品及中间材料的任务。 |
| `job_status` | `{id?: 整数, waitSeconds?: 数}` | 查看当前或最近的角色任务进度、日志与结果。 |
| `job_cancel` | `{id?: 整数}` | 停止角色任务并释放移动，不影响原生编辑任务。 |
| `open_container` | `点` | 打开可触及的容器或工作站，读取并记忆其内容。 |
| `container_transfer` | `{direction: "take"/"put", item?: 文本, count?: 整数}` | 容器打开时按筛选条件在背包与容器间转移物品。 |
| `close_container` | `{}` | 关闭当前容器或制作界面。 |

## 脚本与技能（script）

| 工具 | 参数 | 用法 |
|---|---|---|
| `run_script` | `{code: 文本, args?: 任意值, timeoutSeconds?: 数}` | 在 QuickJS 沙箱运行短程序。脚本可调用游戏接口，执行前审查代码。 |
| `save_skill` | `{name: 文本, description: 文本, code: 文本}` | 校验并保存当前世界可复用的脚本。 |
| `list_skills` | `{name?: 文本}` | 列出技能。指定名称后可查看代码。 |
| `run_skill` | `{name: 文本, args?: 任意值, timeoutSeconds?: 数}` | 执行已保存技能，参数通过 mc.args 提供。 |
| `delete_skill` | `{name: 文本}` | 删除本世界的指定技能。 |

## 实例与面板

| 工具 | 参数 | 用法 |
|---|---|---|
| `list_clients` | `{}` | 多实例模式下列出可选目标与默认实例。后续调用明确填写 client。 |
| `open_dashboard` | `{}` | 运行时开启且未使用 readonly 或 compact 过滤时，打开默认实例的角色面板。无 MCP Apps 支持时返回文字。 |
| `dashboard_state` | `{}` | 仅供面板刷新当前角色快照。 |
| `dashboard_stop` | `{}` | 仅供面板中止角色任务、导航、挖掘与受监督输入。原生事务另用 edit_control。 |
