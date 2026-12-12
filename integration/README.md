# NeoForge 1.21.1 原生编辑 GameTest

用 JDK 25 运行 Gradle，并提供 JDK 21 作为编译与游戏运行工具链。在仓库根目录执行：

```sh
./gradlew -PenhancedGameTests :1.21.1-neoforge:runGameTestServer
```

这条命令会启动 NeoForge 自带的 GameTest 专用进程。测试 MOD 在 `integration/` 中注册一个自定义方块和方块实体，使用 16 × 8 × 16 的空结构。生产 JAR 不包含这些类和资源。测试覆盖原生方块状态及 NBT、定时更新、区块重新加载与服务器生命周期。区块重新加载使用独立测试世界中远离出生点的位置。请勿在生产世界载入测试 MOD。

工作目录为 `versions/1.21.1-neoforge/build/gameTest/`。首次运行会在此创建桥接配置，默认使用回环端口 25619，启用身份验证、原生编辑及本机审批，关闭发现文件。不要提交或分享配置文件。

要在运行时额外测试 MCP 和 HTTP RPC，可添加 `-PenhancedRpc`。先确认工作目录下没有 `release-rpc` 文件，等到日志打印 `Enhanced RPC test area` 及坐标后，使用该进程的配置连接，并在这处已加载区域附近测试。最多等待 5 分钟，在工作目录创建 `release-rpc` 空文件会提前结束等待。GameTest 的时钟没有普通服务器的 20 TPS 限速，不适合作为线上性能或真人联机测试的替代。

## 临时空白独立服验收

`mcp-server/test/live-edit.mjs` **会写入世界并在测试目录模拟本地人工审批**，仅适用于专门创建的无玩家临时测试服。不要用于现有存档。安装正式 JAR 并配置 `server-ip=127.0.0.1`、`online-mode=true`、`level-type=minecraft:flat`。管理员自行处理适用的 Minecraft EULA。

在原配置中设置回环端口 25661、实例名 `enhanced-smoke`、`requireAuth=true`、`editorOnly=true`、`enableVision=true`、`enableNativeEdit=true`、`enableWorldWrite=true`、`enableCommands=true`、`requireLocalEditApproval=true`。仅授权主世界 (-64,0,-64) 到 (64,319,64) 区域，保留默认批次与规模限制。启动后在专用服控制台输入 `forceload add -16 -16 15 15`。该测试使用 Y=75 和 Y=120..151 的空白区域。在仓库根目录执行以下指令。

```sh
(cd mcp-server && npm ci && npm run build)
node mcp-server/test/live-edit.mjs /path/to/disposable-server --disposable-superflat
```

脚本运行两个独立 stdio MCP Server，核对认证、冲突、审批、快照、移动、撤销重做、暂停和停止回滚，记录批量写入总刻数及采样平均 MSPT。真实客户端测试见[观察指南](../docs/observation-zh.md)。

## 双客户端 LAN 冲突回归

`mcp-server/test/live-lan.mjs` 会写入方块并在临时实例中模拟一次性批准。禁止用于正式服或已有建筑所在位置。测试不会开启局域网，不能代替确认网络安全。请在受控网络、两个独立的游戏目录和一个可丢弃的主世界测试。不要修改认证设置。

1. 使用 Minecraft Java 1.21.1、NeoForge 21.1.251 和这两个客户端均已安装的增强模组。保留 `host=127.0.0.1`、认证、完整和只读凭据、`enableVision=true`。在房主端设置桥接端口 25938、`enableLanPerception=true`、`enableNativeEdit=true`、`enableWorldWrite=true`、`requireLocalEditApproval=true` 和 `editBatchSize=32`。测试区域覆盖主世界 (-80,-64,-80) 到 (80,110,80)。先退出游戏再编辑配置。
2. 按[观察员文档](../docs/observation-zh.md)配置第二账号，桥接端口改为 25939，绑定 UUID，关闭原生编辑、世界写入、玩家控制、命令和 UI 控制。两端分别启动，保持渲染。
3. 房主在空白超平坦世界使用创造模式。先确认未开放的 `lan_scan` 被拒绝。房主开放 LAN，让第二个客户端通过多人游戏页面的 LAN 条目加入，取得旁观模式。只允许这两人在线。将房主定位于 (0.5,-60,-11.5)，朝向南，即 yaw=0、pitch=0。旁观者位于 (1.5,-59,-12.5)。保持 (0,-59,-9) 至 (48,-40,-9) 范围为空气且区块已加载。附近可以有用于巡检的静态建筑，避免更改扫描区。
4. 构建 MCP Server 后，从项目根目录执行下方命令，最后一个目录必须还不存在。脚本将检查扫描覆盖、最高格、两人同时在线和旁观客户端权限。房主看到 `PAUSED` 后在 120 秒内用鼠标左键打掉 (0,-59,-9) 的玻璃，保持其他位置不动。

```sh
node mcp-server/test/live-lan.mjs /tmp/host /tmp/observer /tmp/results --disposable-superflat
```

脚本检查首次冲突所在阶段、恢复 979 格、跳过 1 格、两个端点为空气、五张不同 PNG、相机元数据和旁观者位置朝向。输出目录包括现场的扫描和图片，请保护隐私。测试异常退出时脚本会尝试取消在途事务，不保证还原，测试存档请整体丢弃。

额外回归可在同类空白世界手动进行。在目标格南侧放支撑，房主持玻璃。重复破坏操作，在任务进入 `rolling_back` 后立刻对支撑右键放回玻璃。最终该格应为玻璃，`rollbackSkipped=1`。标准脚本断言目标为空气，重放同值场景请单独进行。测试前后若没有观察到中间状态，按值比较无法识别两次改动。
