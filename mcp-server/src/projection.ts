#!/usr/bin/env node
/** Local conversion only. No bridge, network, execution or model-selected JSON paths. */
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { formatState, parseState } from "./agent/build.js";
import { integer, MAX_NBT_BYTES, parseSnbt, snbt } from "./agent/nbt.js";
import {
  boundedFile, checkSize, indexOf, isSchematicName, parseSchematic, position, readSchematicFile, schematicsDir,
  VOID, writeSchematic, writeSchematicFile, type Schematic,
} from "./agent/schematic.js";

interface Cell {
  x: number;
  y: number;
  z: number;
  state: string;
  nbt?: string;
}

function jsonPath(name: string): string {
  if (!name.endsWith(".json") || !isSchematicName(name.slice(0, -5) + ".schem")) throw new Error("expected a .json basename");
  return join(schematicsDir(), name);
}

function fromJson(file: string): Schematic {
  const { blocks }: { blocks: Cell[] } = JSON.parse(boundedFile(jsonPath(file), MAX_NBT_BYTES).toString("utf8"));
  if (!Array.isArray(blocks) || !blocks.length) throw new Error("expected a non-empty blocks array");
  checkSize(blocks.length, 1, 1);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const { x, y, z } of blocks) {
    x0 = Math.min(x0, integer(x));
    y0 = Math.min(y0, integer(y));
    z0 = Math.min(z0, integer(z));
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    z1 = Math.max(z1, z);
  }
  const width = x1 - x0 + 1, height = y1 - y0 + 1, length = z1 - z0 + 1;
  const s: Schematic = { width, height, length, blocks: new Array(checkSize(width, height, length)).fill(VOID) };
  const seen = new Uint8Array(s.blocks.length);
  for (const cell of blocks) {
    const i = indexOf(s, cell.x - x0, cell.y - y0, cell.z - z0);
    if (seen[i]) throw new Error("duplicate JSON coordinate");
    seen[i] = 1;
    if (typeof cell.state !== "string" || cell.state.length > 4096) throw new Error("invalid state");
    s.blocks[i] = formatState(parseState(cell.state));
    if (cell.nbt !== undefined) {
      if (s.blocks[i] === VOID) throw new Error("structure void cannot contain NBT");
      const { x, y, z, ...nbt } = parseSnbt(cell.nbt);
      s.entities ??= new Map();
      s.entities.set(i, nbt);
    }
  }
  return s;
}

function toJson(s: Schematic, origin: number[]): Buffer {
  const rows: string[] = [];
  let bytes = 14;
  s.blocks.forEach((state, i) => {
    if (state === VOID) return;
    const [x, y, z] = position(s, i).map((n, axis) => integer(n + origin[axis]));
    const cell: Cell = { x, y, z, state };
    const tag = s.entities?.get(i);
    if (tag) {
      cell.nbt = snbt(tag);
      if (cell.nbt.length > 1_048_576) throw new Error("block entity exceeds SNBT budget");
    }
    const row = JSON.stringify(cell);
    bytes += Buffer.byteLength(row) + 1;
    if (bytes > MAX_NBT_BYTES) throw new Error("JSON byte budget exceeded");
    rows.push(row);
  });
  return Buffer.from('{"blocks":[' + rows.join(",") + "]}\n");
}

export function convert([source, target, ...args]: string[]): void {
  if (!source || !target || (args.length && (args.length !== 3 || !target.endsWith(".json")))) {
    throw new Error("Usage: node dist/projection.js source target [originX originY originZ]");
  }
  const origin = args.length ? args.map(n => integer(Number(n))) : [0, 0, 0];
  const s = source.endsWith(".json") ? fromJson(source) : parseSchematic(readSchematicFile(source));
  if (target.endsWith(".json")) writeFileSync(jsonPath(target), toJson(s, origin), { flag: "wx", mode: 0o600 });
  else writeSchematicFile(target, writeSchematic(s, target), false);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    convert(process.argv.slice(2));
  } catch (err) {
    // Parsing exceptions can contain raw JSON or block entity data.
    console.error(err instanceof SyntaxError ? "Invalid input syntax" : (err as Error).message);
    process.exitCode = 1;
  }
}
