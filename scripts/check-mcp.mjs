// Check the packaged server over the same stdio transport used by Codex.
// Never log bridge responses, game data or process environment variables.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../mcp-server/package.json", import.meta.url));
const entry = fileURLToPath(new URL("../mcp-server/dist/index.js", import.meta.url));
const game = process.argv[2] === "--game";
const names = ["get_status", "list_capabilities", "edit_registry", "edit_inspect", "edit_plan", "edit_status", "edit_control"];

async function check() {
  const { Client } = require("@modelcontextprotocol/client");
  const { StdioClientTransport } = require("@modelcontextprotocol/client/stdio");
  const client = new Client({ name: "mcpfabric-check", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    stderr: "ignore",
    env: {
      MCPFABRIC_TRANSPORT: "stdio",
      MCPFABRIC_TOOLSETS: "edit",
      MCPFABRIC_INSTANCE: process.env.MCPFABRIC_INSTANCE || "builder",
      // Skip the normal discovery directory on a catalogue-only check.
      ...(!game && {
        MCPFABRIC_DISCOVERY: fileURLToPath(new URL("./no-game/bridge.json", import.meta.url)),
        MCPFABRIC_URL: "http://127.0.0.1:0",
      }),
    },
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    if (tools.length !== names.length || !names.every((name) => tools.some((tool) => tool.name === name))) {
      console.error("工具目录不一致。请确认增强版 MCP Server 已重新编译。");
      return false;
    }
    console.log("通过 MCP 初始化和编辑工具目录检查。");
    if (!game) return true;
    const status = await client.callTool({ name: "get_status", arguments: {} });
    if (status.isError || !status.structuredContent?.serverPresent) {
      console.error("无法读取服务端状态。检查实例名、自动发现、认证及世界是否已加载。");
      return false;
    }
    const caps = await client.callTool({ name: "list_capabilities", arguments: {} });
    if (!caps.structuredContent?.groups?.native_edit_read) {
      console.error("原生读取不可用。检查游戏版本、原生编辑与视觉权限。");
      return false;
    }
    const query = await client.callTool({ name: "edit_registry", arguments: { query: "minecraft:oak_stairs", limit: 1 } });
    const stairs = query.structuredContent?.data?.entries?.[0];
    if (query.isError || stairs?.id !== "minecraft:oak_stairs" || !stairs.properties?.facing?.includes("north")) {
      console.error("楼梯注册表检查未通过。");
      return false;
    }
    console.log("通过服务端状态、原生读取能力和楼梯属性检查。未执行编辑。");
    return true;
  } finally {
    await client.close();
  }
}

if (process.argv.length > (game ? 3 : 2)) {
  console.error("node scripts/check-mcp.mjs [--game]");
  process.exitCode = 2;
} else {
  try {
    if (!(await check())) process.exitCode = 1;
  } catch {
    console.error("MCP 检查失败。检查 Node.js、依赖、dist/index.js 和子进程启动权限。");
    process.exitCode = 1;
  }
}
