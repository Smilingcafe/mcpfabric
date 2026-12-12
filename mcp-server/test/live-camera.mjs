// Explicitly invoked integration test against a running client. Outputs only to a new directory.
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { pngSize } from "../dist/marks.js";

const [config, directory] = process.argv.slice(2);
if (!config || !directory) throw new Error("Usage: node test/live-camera.mjs path/to/mcpfabric.config.json output-directory");
const c = JSON.parse(readFileSync(config, "utf8"));
assert.ok(c.host === "127.0.0.1" && Number.isInteger(c.port) && c.requireAuth && c.token && c.agentPlayerUuid);
mkdirSync(directory, { mode: 0o700 });
const client = new Client({ name: "camera-test", version: "1" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
  env: {
    MCPFABRIC_TOKEN: c.token,
    MCPFABRIC_URL: `http://127.0.0.1:${c.port}`,
    MCPFABRIC_TIMEOUT_MS: "30000",
    MCPFABRIC_TOOLSETS: "vision,player",
    MCPFABRIC_AGENT: "0",
    MCPFABRIC_SCRIPTS: "0",
  },
  stderr: "ignore",
});

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name} failed`);
  return result;
}

const digests = new Set();
async function frame(label, view) {
  const response = view ? await call("capture_view", { view }) : await call("screenshot");
  const image = response.content[0];
  assert.ok(image.type === "image" && image.mimeType === "image/png");
  const png = Buffer.from(image.data, "base64");
  const { width, height } = pngSize(png);
  assert.ok(width > 0 && height > 0);
  writeFileSync(join(directory, label + ".png"), png, { flag: "wx", mode: 0o600 });
  const digest = createHash("sha256").update(png).digest("hex");
  if (view) {
    const meta = response.structuredContent;
    assert.ok(meta.pose && meta.dimension && Number.isInteger(meta.gameTick));
    assert.equal(meta.width, width);
    assert.equal(meta.height, height);
    assert.equal(meta.base64, undefined);
    writeFileSync(join(directory, label + ".json"), JSON.stringify(meta,null,2), { flag: "wx", mode: 0o600 });
    digests.add(digest);
  }
  console.log(label, width, height, png.length, digest);
}

try {
  await client.connect(transport);
  const capabilities = (await call("list_capabilities")).structuredContent;
  assert.equal(capabilities.groups.camera, true);
  const before = (await call("get_self")).structuredContent;
  assert.equal(before.gameMode, "spectator");
  const { x, y, z } = before;
  const target = { x, y, z };
  await frame("before");
  await frame("custom", { type: "camera", eye: { x, y: y + 6, z: z - 12 }, yaw: 0, pitch: 30 });
  for (const azimuth of [0, 90, 180, 270]) {
    await frame(`orbit-${azimuth}`, { type: "orbit", target, radius: 16, height: 10, azimuth });
  }
  await frame("overhead", { type: "overhead", target, height: 32 });
  assert.equal(digests.size, 6, "different viewpoints returned repeated frames");
  const outOfRange = await client.callTool({ name: "capture_view", arguments: {
    view: { type: "camera", eye: { x, y: y + 400, z }, yaw: 0, pitch: 0 },
  } });
  assert.equal(outOfRange.isError, true);
  const after = (await call("get_self")).structuredContent;
  for (const field of ["dimension", "gameMode", "x", "y", "z", "yaw", "pitch"]) assert.equal(before[field], after[field], field);
  await new Promise(resolve => setTimeout(resolve, 1000));
  await frame("after");
} finally {
  await client.close();
}
