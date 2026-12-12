// Destructive acceptance suite for a disposable local flat server only. See integration/README.md.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

const [dir, flag] = process.argv.slice(2);
assert.equal(flag, "--disposable-superflat");
const config = join(dir, "config");
const c = JSON.parse(readFileSync(join(config, "mcpfabric.config.json"), "utf8"));
assert.ok(c.host === "127.0.0.1" && c.port === 25661 && c.instanceName === "enhanced-smoke");
assert.ok(c.requireAuth && c.token && c.readToken && c.requireLocalEditApproval && c.enableNativeEdit);
const url = "http://127.0.0.1:25661";
const clients = [];
async function connect(name) {
  const client = new Client({name, version:"1"});
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    env: { MCPFABRIC_URL: url, MCPFABRIC_TOKEN: c.token, MCPFABRIC_TOOLSETS:"edit,vision", MCPFABRIC_AGENT:"0", MCPFABRIC_SCRIPTS:"0" },
    stderr:"ignore",
  }));
  clients.push(client);
  return async (name, args = {}, deny = false) => {
    const r = await client.callTool({ name, arguments:args });
    if (JSON.stringify(r).includes(c.token) || JSON.stringify(r).includes(c.readToken)) throw new Error("Secret in response");
    assert.equal(!!r.isError, deny, name);
    return r.structuredContent?.data ?? r.structuredContent;
  };
}

try {
  const [a,b] = await Promise.all([connect("editor-a"), connect("editor-b")]);
  const status = await a("get_status");
  assert.equal(status.side, "dedicated_server");
  assert.equal(status.playerCount, 0, "Use an empty test world");
  assert.ok(status.capabilities.includes("native_edit"));
  if (c.editorOnly) {
    assert.ok(status.editorOnly && !status.methods.includes("command.run"));
    const info = await a("list_capabilities");
    assert.ok(info.groups.native_edit && !info.groups.command && !info.groups.world_write);
    const check = await fetch(url+"/rpc",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+c.token},body:JSON.stringify({method:"world.getBlock",params:{x:0,y:75,z:0}})});
    assert.equal(check.status,403);
  }
  const p = {x:0,y:75,z:0};
  const q = {...p,x:1};
  const call = (id,action) => a("edit_control",{id,action});
  let maxAverage = 0;
  async function poll(id, phase, actor = a) {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const s = await actor("edit_status",{id,limit:1});
      maxAverage = Math.max(maxAverage,s.averageMspt);
      if (s.phase === phase) return s;
      if (s.phase === "failed" || s.phase === "cancelled") throw new Error(phase+" "+s.phase+" "+s.error);
      await wait(70);
    }
    throw new Error("Timed out awaiting " + phase);
  }
  const plan = async (data, actor = a) => (await poll((await actor("edit_plan",{mode:"raw",...data})).id,"preview",actor)).id;
  async function apply(id,action="commit",phase="done",actor=a) {
    writeFileSync(join(config,"mcpfabric-approve.txt"),id+":"+action,{flag:"wx",mode:0o600});
    const result = await actor("edit_control",{id,action,confirm:true});
    if (phase === "start") return result;
    return poll(id,phase,actor);
  }
  for (const [token, expected] of [[null,401],[c.readToken,403]]) {
    const result = await fetch(url+"/rpc",{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify({method:"edit.registry"})});
    assert.equal(result.status,expected);
  }
  await a("lan_scan",{center:p},true);
  await a("edit_inspect",{...p,x:65},true);
  await a("edit_plan",{region:{operation:"delete",from:p,to:{x:63,y:315,z:63}}},true);
  const registry = await a("edit_registry",{query:"minecraft:oak_stairs"});
  assert.ok(registry.entries[0].properties.facing.includes("north"));
  const air = async pos => assert.equal((await a("edit_inspect",pos)).state,"minecraft:air");
  await air(p);
  await air(q);
  const snap = await plan({region:{operation:"snapshot",from:p,to:q}});
  const [first,other] = await Promise.all([
    plan({blocks:[{...p,state:"minecraft:oak_stairs[facing=east,half=top,waterlogged=true]"},{...q,state:"minecraft:chest",nbt:"{Items:[{Slot:0b,id:'minecraft:diamond',count:3}]}"}]}),
    plan({blocks:[{...p,state:"minecraft:stone"}]},b),
  ]);
  await a("edit_control",{id:first,action:"commit",confirm:true},true);
  await air(p);
  assert.equal((await apply(first)).changed,2);
  assert.match((await a("edit_inspect",q)).nbt,/diamond/);
  assert.equal((await apply(other,"commit","failed",b)).conflicts,1);
  await call(first,"verify");
  assert.equal((await poll(first,"done")).mismatches,0);
  await apply(first,"undo","undone");
  await air(p);
  await apply(first,"redo");
  const dest = {...p,z:2};
  const chest = {...q,z:2};
  await air(dest);
  await air(chest);
  await apply(await plan({region:{operation:"copy",from:p,to:q,destination:dest}}));
  assert.equal((await a("edit_inspect",dest)).state,(await a("edit_inspect",p)).state);
  assert.match((await a("edit_inspect",chest)).nbt,/diamond/);
  await apply(await plan({region:{operation:"delete",from:dest,to:chest}}));
  await air(dest);
  await air(chest);
  const move = await plan({region:{operation:"move",from:p,to:q,destination:q,rotation:90,mirror:"left_right"}});
  await apply(move);
  await air(p);
  assert.match((await a("edit_inspect",q)).state,/facing=south/);
  assert.match((await a("edit_inspect",{...q,z:1})).nbt,/diamond/);
  await apply(move,"undo","undone");
  await apply(await plan({snapshotId:snap}));
  await air(p);
  await air(q);
  console.log("PASS auth, region and volume, approval, registry, NBT, two MCP editors, verify, undo/redo, copy, delete, move, snapshot");
  const region = {operation:"fill",from:{x:-16,y:120,z:-16},to:{x:15,y:151,z:15},state:"minecraft:glass"};
  const batch = await plan({region});
  const before = await a("edit_status",{id:batch,limit:1});
  maxAverage = before.averageMspt;
  const start = performance.now();
  const done = await apply(batch);
  assert.equal(done.changed,32768);
  console.log("PASS 32768 writes",JSON.stringify({ms:Math.round(performance.now()-start),ticks:done.tick-before.tick,initialAverageMspt:before.averageMspt,maxSampledAverageMspt:maxAverage,finalAverageMspt:done.averageMspt}));
  const replace = await plan({region:{...region,operation:"replace",filter:"minecraft:glass",state:"minecraft:stone"}});
  await apply(replace,"commit","start");
  await poll(replace,"applying");
  await wait(300);
  const paused = await call(replace,"pause");
  assert.ok(paused.paused && paused.changed > 0);
  await wait(250);
  assert.equal((await a("edit_status",{id:replace})).changed,paused.changed);
  await call(replace,"resume");
  await wait(150);
  await a("edit_control",{action:"stop"});
  const cancelled = await poll(replace,"cancelled");
  assert.equal(cancelled.rollbackSkipped,0);
  await call(batch,"verify");
  assert.equal((await poll(batch,"done")).mismatches,0);
  console.log("PASS pause, resume, stop, rollback",cancelled.changed,"writes, 0 mismatches");
  await apply(batch,"undo","undone");
  await air(region.from);
  await air(region.to);
  console.log("PASS undo of large batch");
} finally {
  await Promise.all(clients.map(client=>client.close()));
}
