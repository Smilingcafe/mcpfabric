# Windows 启动验证

按[安装指南](guide-zh.md)安装 Node.js，完整解压运行包。若要在本机复查 Windows 的启动脚本，可在包的根目录新开命令提示符（cmd.exe） 并运行以下检查。它临时使用空的发现路径和不可连接的本机端口，只验证 stdio 通信。请在未设置手动认证令牌的终端中运行。

```bat
set "MCPFABRIC_URL=http://127.0.0.1:0"
set "MCPFABRIC_DISCOVERY=%TEMP%\mcpfabric-offline\bridge.json"
set "MCPFABRIC_TOOLSETS=edit"
(
  echo {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"startup-test","version":"1"}}}
  echo {"jsonrpc":"2.0","method":"notifications/initialized"}
  echo {"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
) | scripts\start-mcp.cmd
```

测试结束后关闭此窗口，避免后续命令沿用离线配置。应看到服务器名称 `mcpfabric`、版本号，以及 `get_status`、`list_capabilities`、`edit_registry`、`edit_inspect`、`edit_plan`、`edit_status`、`edit_control`。离线检查出现桥接不可达提示符合预期。实际连接检查请使用 `node scripts/check-mcp.mjs --game`。

## 已完成的兼容层测试

在 Debian 13 的临时 Wine 10.0 环境中使用官方 Windows x64 Node.js 24.22.3，按官方校验和验证了 `node.exe`。将已编译的 MCP Server、依赖和启动脚本复制到含空格的目录，从其他工作目录用 Wine 的 `cmd.exe` 经批处理调用 `scripts\start-mcp.cmd`。输入上面三个 JSON 消息，初始化协商版本为 2025-11-25，返回上述七项工具，退出码为 0。标准输出只有 JSON 消息。

本次测试未连接游戏，未覆盖原生 Windows、上面的命令行管道示例、首次从源码安装 npm 依赖、Codex 桌面端或真实世界操作。
