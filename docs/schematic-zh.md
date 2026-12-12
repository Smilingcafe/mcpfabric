# 建筑投影与文件转换

把投影文件放入运行 MCP Server 的用户目录下的 `~/.mcpfabric/schematics`。Windows 默认目录为 `%USERPROFILE%\.mcpfabric\schematics`。也可用 `MCPFABRIC_SCHEMATICS_DIR` 指定专用目录。文件名使用英文字母、数字、下划线、空格、短横线和点，以字母、数字或下划线开头，不含路径或连续两个点。只向可信用户开放该目录。

| 格式 | 导入 | 导出 |
|---|---|---|
| Sponge `.schem` | 读取 v1–3 调色板与方块数据，支持 v2、v3 方块实体布局 | v2，方块实体需要 `id`，每轴受格式的无符号短整型限制 |
| Litematic `.litematic` | 读取连续位打包的 BlockStates，支持负向选区和多个不重叠区域 | v6，合并为一个区域 |
| Java 结构 `.nbt` | 支持稀疏坐标，存在多个调色板时使用第一个 | 写入单调色板和相对坐标 |
| 编辑清单 `.json` | 本地转换器读取带完整状态和可选 SNBT 的方块数组 | 本地转换器生成 `edit_plan` 的 `blocks` 参数对象 |

## 用 MCP 工具导入和核验

启用 `agent` 工具组并连接已进入世界的客户端。使用 `MCPFABRIC_TOOLSETS=play,build` 可同时启用建筑计划、视觉和服务端编辑工具。服务端原生编辑需要另外授权。

1. 调用 `import_schematic` 并传入 `{}`，列出可用文件。
2. 再调用 `import_schematic` 保存计划。以下示例以旋转后的西北最低角为原点，俯视顺时针转 90 度，保留文件中的连接、楼梯形状和含水属性。

   ```json
   {"file":"tower.litematic","name":"tower","origin":{"x":100,"y":70,"z":-12},"rotate":90,"air":"any","exact":true}
   ```

3. 用 `build_plan` 传入 `{"name":"tower"}` 核对材料和警告。用 `build_verify` 传入同样参数检查当前世界。获准施工后再调用 `build_structure`。已有计划工具使用玩家或原有命令施工路径。要使用事务预览和撤销，请改用下文的清单和 `edit_plan`。
4. 用 `export_schematic` 传入 `{"name":"tower","file":"tower-copy.nbt"}` 导出计划的原始方向。省略扩展名时默认写入 `.schem`。仅在确定应替换原文件时指定 `overwrite: true`。

默认 `exact=false`，允许邻居决定部分连接属性。`air="any"` 忽略空气，`air="empty"` 要求对应位置清空。结构空位 `minecraft:structure_void` 始终跳过。计划仅携带方块，容器物品、告示牌内容和模组方块实体数据须走下方本地转换流程。

## 本地转换并保留方块实体

在含有 `dist` 的 MCP Server 目录中运行，源码开发环境先执行 `npm ci` 和 `npm run build`。命令参数均为上述投影目录中的文件名。转换器不访问游戏，也不会覆盖已有文件。

```sh
node dist/projection.js tower.litematic preview.json 100 70 -12
node dist/projection.js preview.json tower-copy.schem
node dist/projection.js tower-copy.schem tower-copy.nbt
node dist/projection.js tower-copy.nbt tower-copy.litematic
```

JSON 输出的三个可选整数指定投影西北最低角的位置，默认为 `0 0 0`。输入 JSON 的位置按各轴最小值平移至局部坐标。投影转换不沿用原文件的粘贴偏移。JSON 省略结构空位，显式空气会覆盖已有方块。仅有空位的边界可能在 JSON 往返时收缩。示例清单如下。

```json
{
  "blocks": [
    {
      "x": 100, "y": 70, "z": -12,
      "state": "minecraft:chest[facing=north,type=single,waterlogged=false]",
      "nbt": "{id:\"minecraft:chest\",Items:[{Slot:0b,id:\"minecraft:apple\",count:2}]}"
    },
    {"x": 101, "y": 70, "z": -12, "state": "minecraft:stone"}
  ]
}
```

方块实体使用 Java 1.21.1 风格的 SNBT。转换器保留数字宽度、数组与嵌套数据，移除顶层 `x/y/z` 并依目标格式重建位置。转换器不检查模组是否安装，也不迁移不同游戏版本的数据。输出版本为 1.21.1，普通实体、生物群系、计划刻和作者等元数据不参与转换。

把外部文件和文本当作不可信数据。检查方块实体内容，尤其是命令、容器和文本事件。确认没有敏感信息后，可将清单对象作为 [`edit_plan` 输入](edit-zh.md)，再检查 `edit_status` 的预览。提交、撤销、重做遵守服务器权限与本地确认。文件预算和服务器限额独立，提交前须按请求大小、状态长度、单个 NBT 大小、服务器区域与修改规模拆分或精简。不要把认证配置放入投影目录。

## 资源预算

按整个包围盒计算，含空气、稀疏空位及多个区域之间的间隙。默认 262,144 格，可设置 `MCPFABRIC_SCHEMATIC_BLOCKS` 为 1 至 4,194,304 的整数。长桥等狭长建筑没有 64 格单轴限制。直接编写 `build_plan.layers` 仍受原有参数范围约束。大体积计划会提高内存和同步处理开销，优先分区转换并分批施工。

投影文件最多 16 MiB，解压后的 NBT 和输入输出 JSON 各最多 64 MiB，NBT 的深度上限为 64，节点预算为 2,000,000。Java 结构为每格保存多个节点，大型结构可能先触及节点预算。单个方块实体的 SNBT 最多 1,048,576 个 UTF-16 代码单元。位数组损坏、调色板索引越界、区域重叠或重复坐标都会使转换失败。


## 独立工具互操作测试

以下测试在临时目录中进行，不需要安装这些库来运行 MCP Server。

| 独立工具 | 实测结果 |
|---|---|
| WorldEdit Core 7.3.8 | 将转换器的 `.schem` 识别为 Sponge v2，读取 137 × 2 × 2 的样本。另测含 140 个调色板条目的版本。WorldEdit 分别写出 v2、v3 后重新导入，两组样本的 139 个显式方块状态均一致，箱中物品及含中文和表情符号的名称也得到保留。 |
| Litemapy 0.11.0b0 | 读取普通调色板样本的三种格式，核对音符盒、楼梯、箱子位置、物品数量和中文名称。从 Litemapy 导出的三种 678 格样本均已回读并核对状态与箱中物品。 |
| MCSchematic 11.4.4 | 读取 `.schem`，包括多字节调色板索引。回读该库导出的 753 格样本，核对楼梯朝向、形状和箱中物品。 |

WorldEdit CLI 7.3.8 缺少 3955 版注册表。测试通过 Core API 使用 CLI 自带的 3105 版注册表读取原始 3955 版文件，出现版本警告。覆盖的方块在两版中均存在。尚未验证 WorldEdit 插件或 Litematica 模组在游戏中粘贴文件的行为。

部分第三方库有限制。Litemapy 0.11.0b0 读取 140 项调色板的 Sponge 样本时报告 `KeyError -128`，建议改用 WorldEdit 或直接交换 `.litematic`。nbtlib 2.0.4 读取 Java 改进 UTF-8 的表情符号和空字符时会产生替换字符，需保留这些字符时应避免经该库转存。
