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
