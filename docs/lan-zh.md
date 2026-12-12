# 感知已对局域网开放的世界

`lan_scan` 读取 Minecraft Java 1.21.1 **局域网房主**的内置服务端。工具不会自动开放世界、扫描网络、加入其他人的服务器或更改地图。其他玩家无需把账号交给 Agent。只有房主能从自己的游戏实例提供这项能力。

## 房主设置

1. 在房主的游戏实例安装增强版模组，启动一次后正常退出。按[安装指南](guide-zh.md)设置 MCP Server。
2. 在原有 `config/mcpfabric.config.json` 中合并下方字段。保留自动生成的认证信息。示例限制为主世界的一个区域，根据实际建筑位置调整。空的 `editRegions` 代表没有额外区域限制。
3. 启动游戏，进入单人世界，在暂停菜单中自行选择“对局域网开放”。只在可信网络使用此功能。游戏开放的端口和 MCP 管理接口相互独立，桥接地址保持为 `127.0.0.1`，不要向局域网开放桥接端口。
4. 在房主机器上使用完整令牌或本地实例自动发现。设置 `MCPFABRIC_TOOLSETS=vision`，也可以用 `edit,vision`。多实例环境使用 `MCPFABRIC_INSTANCE` 指向房主实例。只读令牌及 `readonly` 工具集无法调用此方法。无需开启原生编辑、命令或角色控制。

```json
{
  "host": "127.0.0.1",
  "requireAuth": true,
  "enableLanPerception": true,
  "enableVision": true,
  "editRegions": [
    {
      "dimension":"minecraft:overworld",
      "minX":0,"minY":64,"minZ":0,
      "maxX":31,"maxY":95,"maxZ":31
    }
  ]
}
```

完整令牌本身权限较高。若只希望授权观察，应同时在游戏配置中关闭不需要的写入、命令和控制权限。工具集只控制展示范围。请先获得其他参与者的同意，观察结果可能反映玩家活动。

## 调用与解读

先调用 `list_capabilities` 检查能力，再向 `lan_scan` 传入以下参数。对应桥接方法为 `lan.scan`。

```json
{
  "center":{"x":12,"y":72,"z":12},
  "dimension":"minecraft:overworld",
  "surfaceOnly":true,
  "radius":4,
  "height":2
}
```

- `center` 必填，三个坐标均为整数。`dimension` 可省略。
- `radius` 为水平方向每侧格数，范围 1 至 8，默认 4。`height` 为上下每侧格数，范围 1 至 4，默认 2。示例覆盖 9 × 5 × 9 格，单次最多 17 × 9 × 17 格。
- MCP 将数据放在 `structuredContent.data`。返回的 `center`、`dimension`、`radius` 和 `height` 标识本次扫描范围。`loaded`、`unloaded` 分别统计已加载和未加载的格数。结果缺少某格时须先检查是否有未加载位置。
- `surfaceOnly` 默认关闭。设为 true 时，每列只返回本次扫描范围内最高的非空气格，按 Z 再按 X 递增排列。该位置可能在屋内，也可能是树冠或流体。扫描范围之外仍可能有遮挡。
- `gameTick` 为服务端世界时间。`nonAir` 和按注册名汇总的 `materials` 始终统计范围内全部已加载的非空气格。无论是否只返回顶层，都可以核对材料占比。
- `blocks` 仅包含非空气方块。每项含绝对坐标、完整方块状态 `state`、亮度 `light` 和是否可见天空 `skyVisible`。不返回方块实体 NBT。
- `players` 为范围内玩家数量，`entities` 最多列出 64 个实体的类型和位置，`truncated` 表示列表是否截断。结果中不提供玩家姓名或实体 UUID。

可对同一位置间隔若干刻重新扫描，比较门的开合、楼梯朝向、连接状态或亮度。需要观察真实画面时，可在获得相应权限后使用[独立客户端观察](observation-zh.md)。扫描成功不能证明建筑状态在重载后保持不变。

若提示不可用，确认调用目标为房主的内置服务端，世界已对局域网开放，整个扫描范围均在允许区域内。独立服务端和加入他人世界的客户端不提供此接口。
