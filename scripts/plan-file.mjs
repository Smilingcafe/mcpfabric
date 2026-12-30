// Submit a local design for preview only. No paths are accepted over MCP.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync, statSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const require = createRequire(new URL("../mcp-server/package.json", import.meta.url));
const [file, instance, mode="minimal", dimension="minecraft:overworld"] = process.argv.slice(2);
async function preview() {
  if (!file?.endsWith(".json") || !instance || !["minimal","normal","raw"].includes(mode) || process.argv.length > 6) {
    throw new Error();
  }
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 1048576) throw new Error();
  const { blocks } = JSON.parse(readFileSync(file,"utf8"));
  if (!Array.isArray(blocks) || !blocks.length) throw new Error();
  const { Discovery, defaultDiscoveryPath } = await import("../mcp-server/dist/discovery.js");
  const target = new Discovery(defaultDiscoveryPath(), instance).read();
  if (!target?.token || !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]+$/.test(target.url)) throw new Error();
  const { Client } = require("@modelcontextprotocol/client");
  const { StdioClientTransport } = require("@modelcontextprotocol/client/stdio");
  const client = new Client({name:"local-design-preview",version:"1"});
  const env = {
    MCPFABRIC_TRANSPORT:"stdio", MCPFABRIC_TOOLSETS:"edit", MCPFABRIC_AGENT:"0",
    MCPFABRIC_SCRIPTS:"0", MCPFABRIC_MULTI_CLIENT:"0", MCPFABRIC_URL:target.url, MCPFABRIC_TOKEN:target.token,
  };
  async function call(name, args) {
    const r = await client.callTool({name, arguments:args});
    if (r.isError || !r.structuredContent?.data) throw new Error();
    return r.structuredContent.data;
  }
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath,
      args:[fileURLToPath(new URL("../mcp-server/dist/index.js",import.meta.url))],
      env, stderr:"ignore",
    }));
    const { id } = await call("edit_plan",{blocks,mode,dimension});
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error();
    console.log(JSON.stringify({id}));
    const deadline = Date.now()+120000;
    while (Date.now()<deadline) {
      const s = await call("edit_status",{id,limit:1});
      if (s.phase === "preview") {
        console.log(JSON.stringify({id,phase:s.phase,total:s.total,dimension:s.dimension,mode:s.mode,bounds:s.bounds}));
        return;
      }
      if (s.phase !== "planning") throw new Error();
      await sleep(300);
    }
    console.error("等待超时，请用 edit_status 核实该计划。");
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}
try {
  await preview();
} catch {
  console.error("预览失败。请核对清单、实例自动发现、权限、区块加载及请求体积。");
  console.error("node scripts/plan-file.mjs design.json builder [minimal|normal|raw] [minecraft:overworld]");
  process.exitCode = 1;
}
