// Only for a disposable flat world. The host breaks one block using the game window.
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { createHash } from "node:crypto";

const [host, observer, output, flag] = process.argv.slice(2);
assert.equal(flag, "--disposable-superflat");
mkdirSync(output, { mode: 0o700 });
const config = dir => JSON.parse(readFileSync(join(dir, "config/mcpfabric.config.json"), "utf8"));
const h = config(host), o = config(observer);
for (const c of [h,o]) assert.ok(c.host === "127.0.0.1" && c.requireAuth && c.token && c.readToken && c.enableVision);
assert.ok(h.port === 25938 && h.requireLocalEditApproval && h.enableLanPerception && h.enableNativeEdit && h.editBatchSize === 32);
assert.ok(o.port === 25939 && !o.enableNativeEdit && !o.enablePlayerControl && o.agentPlayerUuid);
const clients = [];
async function connect(c) {
  const client = new Client({ name: "lan-test", version: "1" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL("../dist/index.js",import.meta.url))],
    env: {
      MCPFABRIC_URL: "http://127.0.0.1:" + c.port, MCPFABRIC_TOKEN: c.token,
      MCPFABRIC_TOOLSETS: "vision,edit,player", MCPFABRIC_AGENT: "0", MCPFABRIC_SCRIPTS: "0",
    },
    stderr: "ignore",
  }));
  return async (name, args = {}, deny = false) => {
    const r = await client.callTool({ name, arguments: args });
    const json = JSON.stringify(r);
    if ([h.token,h.readToken,o.token,o.readToken].some(secret => json.includes(secret))) throw new Error("Secret in response");
    if (!!r.isError !== deny) throw new Error("Unexpected result from " + name);
    if (name === "capture_view") return r;
    return r.structuredContent?.data ?? r.structuredContent;
  };
}
const from = {x:0,y:-59,z:-9}, to = {x:48,y:-40,z:-9};
const center = {x:0,y:-55,z:0};
const save = (name, data) => writeFileSync(join(output,name),data,{flag:"wx",mode:0o600});
let active, call;
try {
  call = await connect(h);
  const lens = await connect(o);
  const caps = await call("list_capabilities");
  assert.ok(caps.groups.lan_perception && caps.groups.native_edit);
  assert.equal((await call("get_status")).playerCount,2);
  const before = await lens("get_self");
  assert.equal(before.gameMode,"spectator");
  await lens("lan_scan",{center},true);
  await lens("edit_inspect",from,true);
  const scan = {center,radius:8,height:4};
  const full = await call("lan_scan",scan);
  const top = await call("lan_scan",{...scan,surfaceOnly:true});
  assert.equal(full.loaded,2601);
  assert.equal(full.unloaded,0);
  assert.equal(full.blocks.length,top.nonAir);
  assert.deepEqual(full.materials,top.materials);
  const cols = new Map();
  for (const b of full.blocks) {
    const key = b.x+","+b.z;
    cols.set(key,Math.max(b.y,cols.get(key) ?? -Infinity));
  }
  assert.equal(cols.size,top.blocks.length);
  for (const b of top.blocks) assert.equal(b.y,cols.get(b.x+","+b.z));
  save("surface.json",JSON.stringify(top,null,2));
  assert.equal((await call("lan_scan",{center:from,radius:5,height:3})).players,2);
  console.log("PASS LAN sample",top.loaded,top.nonAir,top.blocks.length,"players 2");
  const inspect = async p => (await call("edit_inspect",p)).state;
  const control = (id,action) => call("edit_control",{id,action});
  async function poll(id,phase) {
    const deadline = Date.now()+60000;
    while (Date.now()<deadline) {
      const s = await call("edit_status",{id,limit:1});
      if (s.phase === phase) return s;
      if (["failed","cancelled","done"].includes(s.phase)) throw new Error("Unexpected phase "+s.phase);
      await wait(75);
    }
    throw new Error("Timeout waiting for "+phase);
  }
  async function commit(data) {
    const {id} = await call("edit_plan",{mode:"raw",...data});
    await poll(id,"preview");
    writeFileSync(join(host,"config/mcpfabric-approve.txt"),id+":commit",{flag:"wx",mode:0o600});
    await call("edit_control",{id,action:"commit",confirm:true});
    active = id;
    return id;
  }
  assert.equal(await inspect(from),"minecraft:air");
  await poll(await commit({blocks:[{...from,state:"minecraft:gold_block"}]}),"done");
  const id = await commit({region:{operation:"fill",from,to,state:"minecraft:glass"}});
  await poll(id,"applying");
  const paused = await control(id,"pause");
  assert.ok(paused.paused && paused.changed>0 && paused.changed<980);
  assert.equal(await inspect(from),"minecraft:glass");
  console.log("PAUSED after",paused.changed,"writes. Break glass at 0 -59 -9 in the host window within 120 seconds.");
  const timeout = Date.now()+120000;
  while (await inspect(from) !== "minecraft:air") {
    if (Date.now()>timeout) throw new Error("No player edit");
    await wait(250);
  }
  await control(id,"resume");
  const s = await poll(id,"failed");
  active = undefined;
  assert.equal(s.conflictPhase,"rechecking");
  assert.equal(s.conflicts,1);
  assert.equal(s.rollbackSkipped,1);
  assert.equal(s.rolledBack,979);
  assert.equal(s.samples[0].expectedState,"minecraft:glass");
  assert.equal(s.samples[0].state,"minecraft:air");
  assert.deepEqual(s.bounds,{from,to});
  assert.equal(await inspect(from),"minecraft:air");
  assert.equal(await inspect(to),"minecraft:air");
  const {phase,conflicts,conflictPhase,changed,rolledBack,rollbackSkipped,samples,bounds} = s;
  save("conflict.json",JSON.stringify({phase,conflicts,conflictPhase,changed,rolledBack,rollbackSkipped,samples,bounds},null,2));
  console.log("PASS player edit preserved",conflictPhase,rolledBack,rollbackSkipped);
  const r = await lens("capture_view",{view:{type:"survey",from:{x:-9,y:-61,z:-8},to:{x:9,y:-47,z:7}}});
  const images = r.content.filter(item=>item.type==="image");
  assert.equal(images.length,5);
  const digests = new Set();
  for (const [i,image] of images.entries()) {
    const frame = r.structuredContent.frames[i];
    assert.ok(frame.pose && Number.isInteger(frame.gameTick) && frame.dimension === top.dimension);
    assert.equal(image.mimeType,"image/png");
    const png = Buffer.from(image.data,"base64");
    save("before-"+i+".png",png);
    digests.add(createHash("sha256").update(png).digest("hex"));
  }
  assert.equal(digests.size,5);
  save("survey.json",JSON.stringify(r.structuredContent,null,2));
  const after = await lens("get_self");
  for (const key of ["x","y","z","pitch","yaw"]) assert.equal(before[key],after[key]);
  assert.equal((await call("get_status")).playerCount,2);
  console.log("PASS 5 unique images with poses, observer unchanged, both players online");
} finally {
  if (active) await call("edit_control",{id:active,action:"cancel"}).catch(()=>{});
  await Promise.all(clients.map(client=>client.close()));
}
