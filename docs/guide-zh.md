# MCPFabric Enhanced 安装与联机指南

建议先在**备份世界的副本**中部署。服务端模组负责编辑，独立游戏客户端负责观察，Node.js 进程通过标准输入输出向 Codex 提供工具。只做服务端编辑时无需打开客户端画面。真实截图需要有图形环境、已登录并进入游戏的客户端。

- [全部工具与参数](tools-zh.md)
- [预览、审批、编辑和核验](edit-zh.md)
- [状态更新与方块实体限制](native-zh.md)
- [双实例视觉设计与实拍案例](design-zh.md)
- [Windows 启动验证](windows-zh.md)
- [独立观察角色](observation-zh.md)
- [玩家客户端开放局域网世界后的感知](lan-zh.md)
- [投影导入、导出和转换](schematic-zh.md)
- [Codex 配置示例](../examples/codex-mcp.toml)

## 1. 安装游戏模组

使用 Minecraft Java **1.21.1**、Java **21**、NeoForge **21.1.251** 和带 SQLite 的 Node.js **24 LTS**。MCP Server 要求 Node.js 至少为 22.16。先用 `java -version` 和 `node --version` 检查实际运行版本。本文针对该版本组合，其他版本与加载器的实测范围见测试报告。

**从源码编译模组**还需安装 JDK 25。将运行 Gradle 的终端的 `JAVA_HOME` 指向 JDK 25，另保留 JDK 21 供 1.21.1 工具链使用。若 Gradle 找不到它，可将两个 JDK 目录分别设为 `JAVA_HOME_21_X64` 和 `JAVA_HOME_25_X64`，并在构建时添加 `-Dorg.gradle.java.installations.fromEnv=JAVA_HOME_21_X64,JAVA_HOME_25_X64`。游戏自身继续使用 Java 21。

1. 关闭游戏或服务端，备份世界、模组和配置。将增强版 NeoForge JAR 放入目标实例的 `mods/`，同一实例只保留一份 `mcpfabric`。不要安装源码 JAR，也不要混用 Fabric 制品。
2. 启动一次，等配置生成后正常退出。确认游戏目录存在 `config/mcpfabric.config.json`。多实例启动器的游戏目录通常在该实例名下。
3. **合并**下列字段到原 JSON，保留程序生成的秘密字段，不要直接覆盖整个文件。例子只允许编辑主世界原点附近的小块区域。将范围改到实际施工区，并确保区块已加载。空的 `editRegions` 表示不限制区域。

```json
{
  "host": "127.0.0.1",
  "port": 25599,
  "requireAuth": true,
  "writeDiscoveryFile": true,
  "instanceName": "builder",
  "auditLog": true,
  "enableNativeEdit": true,
  "editorOnly": true,
  "enableWorldWrite": true,
  "enableVision": true,
  "enablePlayerControl": false,
  "enableCommands": false,
  "enableDevTools": false,
  "enableUiControl": false,
  "enableSupervisedControl": false,
  "requireLocalEditApproval": true,
  "maxEditBlocks": 4096,
  "editBatchSize": 128,
  "editBudgetMicros": 1500,
  "editMaxMspt": 45,
  "editRegions": [
    {
      "dimension": "minecraft:overworld",
      "minX": -16, "minY": 64, "minZ": -16,
      "maxX": 15, "maxY": 95, "maxZ": 15
    }
  ]
}
```

重新启动实例。原生编辑默认关闭，读取也需要完整认证和 `enableVision`。示例关闭了命令权限，所以修改前或修改后包含方块实体 NBT 的编辑也会被拒绝。只有在可信、隔离的环境内评估完命令权限后，再按需启用。启用原生编辑时，旧的 `set_block`、`fill_blocks` 会被拒绝，依赖它们的施工方式也会受影响。

施工服示例开启 `editorOnly`，HTTP 桥只接受 `info.*`、五项 `edit.*` 和 `lan.scan`，关闭事件流和其他 RPC。该选项默认为关闭。观察客户端请保持关闭。即使只允许编辑，方块实体数据仍可能包含命令或触发 MOD 逻辑，管理员必须审阅 SNBT。

区域和规模限制只保护原生编辑路径。其他接口的命令、实体操作、玩家行为、邻居更新、模组回调和流体传播仍可能影响区域外。工具组用于减少模型能看见的工具。管理员仍需通过游戏配置和操作系统权限限制实际访问。

## 2. 准备 MCP Server

### Windows 一键启动

1. 完整解压增强版包，在文件夹中运行 `scripts\start-mcp.cmd`。保留它与 `mcp-server` 的相对位置。脚本检查 Node.js 和 SQLite，源码目录缺依赖时执行 `npm ci`，缺编译产物时执行 `npm run build`。首次从源码运行需要 npm 和联网。脚本不会下载游戏或安装模组。
2. 出现 `stdio transport ready` 后，进程会等待 MCP 消息。这个窗口用于本地启动检查，可按 Ctrl+C 结束。实际使用时 Codex 会启动自己的子进程，无需保持此窗口打开。脚本默认选择 `builder` 实例与 `edit` 工具组。
3. 源码更新后，在 `mcp-server` 目录再执行 `npm ci` 和 `npm run build`，避免使用旧的 `dist`。从源码构建游戏模组时，在仓库根目录运行 `gradlew.bat :1.21.1-neoforge:build`，取 `versions\1.21.1-neoforge\build\libs` 下的正式 JAR。

### Linux 独立服务器

用非 root 专用账号运行服务器。下面假设已按 NeoForge 官方流程安装了 1.21.1 独立服务端，目录为 `$HOME/minecraft`，且管理员已自行阅读并接受适用的 Minecraft EULA。先停止服务器并备份。

从源码构建时，在仓库根目录执行以下命令。已取得完整运行包的用户可跳过构建。示例中的 JDK 25 目录替换为本机路径。

```sh
JAVA_HOME=/opt/jdk-25 ./gradlew :1.21.1-neoforge:build
(cd mcp-server && npm ci && npm run typecheck && npm test)
```

把对应正式 JAR 装入服务端。以下命令使用源码构建产物路径，运行包用户替换首行路径即可。

```sh
jar_path='versions/1.21.1-neoforge/build/libs/mcpfabric-neoforge-1.1.0+1.21.1.jar'
umask 077
mkdir -p "$HOME/minecraft/mods"
install -m 600 "$jar_path" "$HOME/minecraft/mods/" &&
  cd "$HOME/minecraft" &&
  sh ./run.sh nogui
```

首次启动后在服务端控制台执行 `stop`，按第 1 节配置。重启后在另一终端执行以下检查。若配置了其他端口，修改 URL。

```sh
chmod 600 "$HOME/minecraft/config/mcpfabric.config.json"
curl --fail --silent --show-error http://127.0.0.1:25599/health
```

`/health` 只说明进程存活，游戏世界是否就绪和身份验证是否通过还需在 Codex 中确认。推荐将 Node.js、Codex 和游戏装在同一台受信任的机器上，使用同一系统用户以便自动发现。多人公用主机应将游戏目录和 `~/.mcpfabric` 设为该账号私有。不要向公网或局域网开放桥接端口。若 Codex 在其他机器上，可用受限 SSH 账号通过标准输入输出在游戏主机运行 MCP Server，保留桥接端口仅本机可用。

## 3. 配置 Codex

将 [examples/codex-mcp.toml](../examples/codex-mcp.toml) 中需要的段落加入 `~/.codex/config.toml`，Windows 用户目录通常是 `%USERPROFILE%\.codex`。改成实际绝对路径，避免覆盖已有配置。Windows 示例可直接使用下列片段。

```toml
[mcp_servers.mcpfabric]
command = "node"
args = ["C:/Games/MCPFabric Enhanced/mcp-server/dist/index.js"]
startup_timeout_sec = 30
tool_timeout_sec = 90

[mcp_servers.mcpfabric.env]
MCPFABRIC_TRANSPORT = "stdio"
MCPFABRIC_INSTANCE = "builder"
MCPFABRIC_TOOLSETS = "edit"
MCPFABRIC_TIMEOUT_MS = "75000"
```

安装后可以先在包根目录执行 `node scripts/check-mcp.mjs`，通过 MCP 客户端连接实际的 stdio 子进程并核对编辑工具目录，无需启动游戏。启动配置好的施工服后执行 `node scripts/check-mcp.mjs --game`，会额外读取服务端状态、能力和楼梯的合法朝向。脚本默认通过自动发现连接 `builder`，可用 `MCPFABRIC_INSTANCE` 指定其他实例。两种检查都不提交编辑，失败时进程退出码非零。

重新启动 Codex，执行 `codex mcp list` 检查服务器注册。然后让 Codex 在 `mcpfabric` 上依次执行下列只读检查。

1. `get_status` 传 `{}`，确认 `minecraftVersion`、`loader`、`side` 和 `serverPresent` 与预期一致。
2. `list_capabilities` 传 `{}`，确认 `native_edit_read`、`native_edit` 为真。仅加载客户端并连到其他服务器时，本地一般没有服务端世界可编辑。
3. `edit_registry` 传 `{"query":"minecraft:oak_stairs","limit":1}`，检查是否返回楼梯的合法属性和默认状态。再用 `edit_inspect` 检查区域内一个已加载的位置。

默认 `edit` 工具组附带 `info`。在单独的非 editorOnly 实例上，若需要原有建筑方案与自主任务，在相应实例的 MCP 配置中设置 `MCPFABRIC_TOOLSETS = "edit,world,vision,agent"`，检查任务实际需要的游戏权限。角色施工需要能进入游戏并有交互权限的客户端。脚本组、命令和管理工具不建议默认开启。

### 服务端与独立观察端分开授权

给观察端新建游戏目录，安装同版模组，使用另一个已认证且获得服务器许可的游戏账号。将该实例的 `instanceName` 设为 `architect-camera`，端口设为 `25601`，在 `agentPlayerUuid` 填该账号的 UUID。保留认证和视觉，关闭世界写入、原生编辑、命令和玩家控制。让该角色以旁观模式进入目标世界，再启用 Codex 示例中的 `mc_camera` 段。使用 `mc_camera` 的 `capture_view` 观察，使用 `mcpfabric` 的 `edit_*` 施工。普通玩家的实例无需安装桥接模组。

自动发现需要两个目标与 MCP 进程分别共享对应的用户目录。若同时运行多个实例，确保实例名唯一，避免遗留的 `MCPFABRIC_TOKEN` 或 `MCPFABRIC_URL` 环境变量覆盖自动发现。显式设置令牌时，实例名不再选择连接。也可以用多实例模式 `MCPFABRIC_MULTI_CLIENT=1` 并通过 `list_clients` 明确选择目标。若不同实例需要不同工具组，优先使用独立配置。

## 4. 确认、停止与恢复

- 先让 Codex 展示预览中的维度、范围、方块差异、更新方式和受影响的方块实体。确认后由管理员亲自写入一次性审批文件，详见[编辑指南](edit-zh.md)。不要授权模型自行创建审批文件。若模型有游戏目录写权限，文件审批无法构成独立的安全边界。需要强隔离时，限制模型的文件系统与命令权限。
- `requireApproval` 中的 `world_write` 是另外一层游戏内审批，独立服务端无法回应。保留现有组织的审批策略。原生编辑默认要求本地文件审批。
- 紧急时调用 `edit_control` 并传 `{"action":"stop"}`。观察事务状态和冲突，核对 `logs/mcpfabric-audit.jsonl` 及游戏日志。切勿把强行结束进程当作回滚。发生崩溃或外部副作用时从备份恢复。
- 在测试区先做小规模试写，用 `verify` 和截图复核。服务器持续卡顿时暂停任务并减小批次和时间预算。单次模组回调可能超过预算。

## 5. 排错与保密

| 现象 | 检查 |
|---|---|
| 找不到实例或桥接拒绝连接 | 核对游戏与 MCP 的系统用户、实例名、配置目录、端口和自动发现开关。检查是否误装旧版模组。 |
| 找到 MCP 工具但调用失败 | 检查能力、认证、维度、区块加载、区域限制和暂停状态。只读令牌不能使用原生编辑组。 |
| 收到超时提示 | 查询任务或现场状态再决定下一步，避免同一操作重复提交。 |
| 请求过大 | 桥接的请求体上限为 1 MiB。优先使用区域操作，异构数据分成独立计划，分别确认与核验。 |
| 截图失败 | 检查独立观察账号、旁观模式、目标区块、距离和游戏窗口是否在渲染。 |

不要把配置原文、发现文件、认证字段或含凭证的终端输出粘贴给模型、提交到仓库或写入共享日志。只读展示时同时使用游戏发放的只读令牌和 `readonly` 工具过滤，令牌由受信任的启动器注入。自动发现默认使用完整权限，单独设置 `readonly` 只影响 MCP 工具列表。
