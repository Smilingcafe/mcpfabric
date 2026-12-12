import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { parseSnbt, readNbt, snbt, writeNbt } from "../src/agent/nbt.js";
import { parseSchematic, readSchematicFile, schematicToPlan, VOID, writeSchematic, writeSchematicFile } from "../src/agent/schematic.js";
import { convert } from "../src/projection.js";

const dir = mkdtempSync(join(tmpdir(), "projection-"));
process.env.MCPFABRIC_SCHEMATICS_DIR = dir;

const tag = `{id:"machines:buffer",Items:[{Slot:-1b,id:'minecraft:apple',count:2}],energy:9007199254740993L,p:2.5f,d:-0d,n:21s,bytes:[B;-1b,127b],ints:[I;1,-2],longs:[L;3L,-4L],msg:"你好🌲\u0000"}`;

test("Sponge, Litematic and Java structures carry exact states and typed SNBT through JSON", () => {
  const blocks = [
    { x: 4, y: 80, z: -7, state: "machines:buffer[axis=y]", nbt: tag },
    { x: 83, y: 81, z: -5, state: "minecraft:oak_stairs[facing=east,half=top,shape=inner_left,waterlogged=false]" },
    { x: 15, y: 80, z: -6, state: "minecraft:air" },
  ];
  writeFileSync(join(dir, "in.json"), JSON.stringify({ blocks }));
  convert(["in.json", "step.schem"]);
  convert(["step.schem", "step.litematic"]);
  convert(["step.litematic", "step.nbt"]);
  convert(["step.nbt", "out.json", "4", "80", "-7"]);
  const result = JSON.parse(readFileSync(join(dir, "out.json"), "utf8"));
  assert.equal(result.blocks.length, 3);
  assert.deepEqual({ ...result.blocks[0], nbt: parseSnbt(result.blocks[0].nbt) }, { ...blocks[0], nbt: parseSnbt(tag) });
  assert.deepEqual(result.blocks[1], blocks[2]);
  assert.deepEqual(result.blocks[2], blocks[1]);
  const plan = schematicToPlan(parseSchematic(readSchematicFile("step.nbt")), {
    origin: { x: 0, y: 64, z: 0 }, name: "build", exact: true,
  });
  assert.deepEqual(Object.values(plan.palette), [blocks[0].state, blocks[1].state]);
  assert.throws(() => convert(["step.nbt", "out.json"]), /exist/i);
  assert.throws(() => convert(["step.nbt", "../out.json"]), /basename/);
});

test("Litematic palette indices straddling two 64-bit words survive", () => {
  const s = { width: 137, height: 3, length: 9, blocks: Array.from({ length: 137 * 3 * 9 }, (_, i) => "mod:test[prop=" + (i % 24) + "]") };
  assert.deepEqual(parseSchematic(writeSchematic(s, "build.litematic")), s);
});

test("negative selection sizes, signed words, holes and offsets in multiple Litematic regions", () => {
  const region = {
    Size: { x: -2, y: 1, z: 1 }, Position: { x: 0, y: 0, z: 0 },
    BlockStatePalette: [{ Name: "minecraft:air" }, { Name: "minecraft:stone" }],
    BlockStates: new BigInt64Array([1n]), TileEntities: [],
  };
  const other = { ...region, Position: { x: 3, y: 0, z: 0 }, BlockStates: new BigInt64Array([4n]) };
  const s = parseSchematic(writeNbt({ Regions: { a: region, b: other } }));
  assert.deepEqual(s.blocks, ["minecraft:stone", "minecraft:air", VOID, "minecraft:air", "minecraft:stone"]);
  assert.throws(() => parseSchematic(writeNbt({ Regions: { a: region, b: region } })), /overlapping/);
  assert.throws(() => parseSchematic(writeNbt({ Regions: { a: { ...region, BlockStates: new BigInt64Array([3n]) } } })), /palette/);
});

test("modified UTF-8 and typed arrays round trip with strict SNBT validation", () => {
  assert.equal(snbt(readNbt(writeNbt(parseSnbt(tag)))), snbt(parseSnbt(tag)));
  for (const bad of ["{x:128b}", "{list:[1,2b]}", "{a:[B;1000]}", "{x:2,x:1}", "{x:2} extra", "{x:'", "{v:9223372036854775808L}"]) {
    assert.throws(() => parseSnbt(bad));
  }
});

test("check volume before allocation and refuse links in the schematics directory", () => {
  const file = writeSchematic({ width: 1000, height: 1, length: 1, blocks: Array(1000).fill("minecraft:stone") });
  process.env.MCPFABRIC_SCHEMATIC_BLOCKS = "999";
  try {
    assert.throws(() => parseSchematic(file), /exceeds 999/);
  } finally {
    delete process.env.MCPFABRIC_SCHEMATIC_BLOCKS;
  }
  if (process.platform === "win32") return;
  const target = join(dir, "target");
  writeFileSync(target, "original");
  symlinkSync(target, join(dir, "symlink.nbt"));
  assert.throws(() => readSchematicFile("symlink.nbt"), /regular file/);
  writeSchematicFile("symlink.nbt", file, true);
  assert.equal(readFileSync(target, "utf8"), "original");
});

test("read Sponge v3 block entity data and the first vanilla palette", () => {
  const s = parseSchematic(writeNbt({ Schematic: {
    Version: 3, Width: 1, Height: 1, Length: 1, Blocks: {
      Palette: { "minecraft:oak_sign[rotation=6]": 0 }, Data: new Uint8Array([0]),
      BlockEntities: [{ Pos: new Int32Array(3), Id: "minecraft:sign", Data: { front_text: { messages: ["one", "two", "three", "four"] } } }],
    },
  } }));
  assert.equal(s.blocks[0], "minecraft:oak_sign[rotation=6]");
  assert.equal(snbt(s.entities!.get(0)!), '{"front_text":{"messages":["one","two","three","four"]},"id":"minecraft:sign"}');
  const multi = parseSchematic(writeNbt({
    size: [1, 2, 1], palettes: [[{ Name: "minecraft:stone" }], [{ Name: "minecraft:dirt" }]],
    blocks: [{ pos: [0, 1, 0], state: 0 }],
  }));
  assert.deepEqual(multi.blocks, [VOID, "minecraft:stone"]);
});

test("Sponge v2 includes the metadata and empty entity list expected by independent readers", () => {
  const root = readNbt(writeSchematic({ width: 1, height: 1, length: 1, blocks: ["minecraft:stone"] }));
  assert.deepEqual(root.Entities, []);
  assert.deepEqual(Array.from(root.Offset as Int32Array), [0, 0, 0]);
  assert.deepEqual(Object.entries(root.Metadata), [["WEOffsetX", 0], ["WEOffsetY", 0], ["WEOffsetZ", 0]]);
});

test("Sponge v2 writes multi-byte palette indices as VarInts", () => {
  const instruments = ["harp", "basedrum", "snare", "hat", "bass", "flute"];
  const blocks = Array.from({ length: 137 }, (_, i) =>
    `minecraft:note_block[instrument=${instruments[Math.floor(i / 25)]},note=${i % 25},powered=false]`
  );
  const file = writeSchematic({ width: blocks.length, height: 1, length: 1, blocks });
  const bytes = readNbt(file).BlockData as Uint8Array;
  assert.deepEqual([...bytes.slice(127, 132)], [127, 128, 1, 129, 1]);
  assert.deepEqual(parseSchematic(file).blocks, blocks);
});
