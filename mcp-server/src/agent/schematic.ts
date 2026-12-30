/**
 * Sponge, Litematic and Java structure files. Plans carry blocks. The offline projection
 * converter also handles typed block entities, which stay outside model memory.
 *
 * Files live in one folder (MCPFABRIC_SCHEMATICS_DIR, default ~/.mcpfabric/schematics) and are named
 * without a path, so a model cannot read or write anywhere else.
 */
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { readNbt, writeNbt, Scalar, compound, list, integer, type Nbt, type NbtCompound } from "./nbt.js";

import { ANY, EMPTY, compilePlan, formatState, parseState, type PlanInput } from "./build.js";
import type { Pos } from "./format.js";

const MAX_FILE_BYTES = 16 * 1024 * 1024;
/** The DataVersion written: Minecraft 1.21.1, the oldest version the mod supports. */
const DATA_VERSION = 3955;
export const VOID = "minecraft:structure_void";
const AIR = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air"]);

// ---- files ---------------------------------------------------------------------------------

export function schematicsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.MCPFABRIC_SCHEMATICS_DIR || join(env.MCPFABRIC_DATA_DIR || join(homedir(), ".mcpfabric"), "schematics");
}

/** A path as the model is shown it: the home folder as "~", so the account name stays out. */
export function shownPath(path: string, home: string = homedir()): string {
  // Either slash: MCPFABRIC_SCHEMATICS_DIR may be written with "/" on Windows.
  const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
  if (home.length > 3 && norm(path).startsWith(norm(home))) return "~" + path.slice(home.length);
  return path;
}

/** A file name in the schematics folder: no folders, defaults to .schem. */
export function isSchematicName(name: string): boolean {
  return /^[\w][\w .-]{0,79}\.(schem|litematic|nbt)$/.test(name) && !name.includes("..") && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name);
}

export function schematicPath(file: string, dir = schematicsDir()): string {
  const name = /\.(schem|litematic|nbt)$/.test(file) ? file : `${file}.schem`;
  if (!isSchematicName(name)) {
    throw new Error(`"${file}" is not a schematic file name: use letters, digits, spaces, '.', '_' or '-', without folders`);
  }
  return join(dir, name);
}

export function readSchematicFile(file: string, dir = schematicsDir()): Buffer {
  const path = schematicPath(file, dir);
  if (!existsSync(path)) throw new Error(`no schematic "${file}" in ${shownPath(dir)}`);
  return boundedFile(path, MAX_FILE_BYTES);
}

export function boundedFile(path: string, max: number): Buffer {
  if (!lstatSync(path).isFile()) throw new Error("expected a regular file");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile() || stats.nlink > 1 || stats.size > max) throw new Error("invalid file or byte budget exceeded");
    const data = Buffer.alloc(stats.size);
    let used = 0;
    while (used < data.length) {
      const n = readSync(fd, data, used, data.length - used, used);
      if (!n) throw new Error("file truncated");
      used += n;
    }
    return data;
  } finally {
    closeSync(fd);
  }
}

export function writeSchematicFile(file: string, data: Buffer, overwrite: boolean, dir = schematicsDir()): string {
  const path = schematicPath(file, dir);
  if (existsSync(path) && !overwrite) throw new Error(`"${file}" exists in ${shownPath(dir)}; pass overwrite to replace it`);
  mkdirSync(dir, { recursive: true });
  if (data.length > MAX_FILE_BYTES) throw new Error("output exceeds schematic byte budget");
  if (overwrite) {
    // Replace a directory entry without following its target or truncating hard links.
    const tmp = join(dir, ".projection-" + randomUUID());
    writeFileSync(tmp, data, { flag: "wx", mode: 0o600 });
    try {
      renameSync(tmp, path);
    } catch (err) {
      unlinkSync(tmp);
      throw err;
    }
  } else writeFileSync(path, data, { flag: "wx", mode: 0o600 });
  return path;
}

function varints(bytes: Uint8Array, count: number): number[] {
  const out: number[] = [];
  let i = 0;
  while (out.length < count) {
    let value = 0;
    let shift = 0;
    for (;;) {
      if (i >= bytes.length) throw new Error("the schematic's block data is shorter than its size");
      const b = bytes[i++]!;
      if (shift === 28 && b > 7) throw new Error("invalid block palette index");
      value |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 28) throw new Error("the schematic's block data has a malformed number");
    }
    out.push(value);
  }
  if (i !== bytes.length) throw new Error("extra block data beyond schematic size");
  return out;
}

function toVarints(values: number[]): Uint8Array {
  const out: number[] = [];
  for (let v of values) {
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
  }
  return Uint8Array.from(out);
}

// ---- schematic <-> blocks ------------------------------------------------------------------

/** Blocks of a schematic: `blocks[(y * length + z) * width + x]` is a full block state. */
export interface Schematic {
  width: number;
  height: number;
  length: number;
  blocks: string[];
  entities?: Map<number, NbtCompound>;
}

/** Bound the volume, including gaps between Litematic regions, before allocating or iterating. */
export function checkSize(width: number, height: number, length: number): number {
  const budget = Number(process.env.MCPFABRIC_SCHEMATIC_BLOCKS ?? 262144);
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 4194304) throw new Error("MCPFABRIC_SCHEMATIC_BLOCKS must be 1..4194304");
  const n = width * height * length;
  if (![width, height, length].every(x => Number.isSafeInteger(x) && x > 0) || n > budget) {
    throw new Error(`schematic size ${width}x${height}x${length} is invalid or exceeds ${budget} cells`);
  }
  return n;
}

export function indexOf(s: Schematic, x: number, y: number, z: number): number {
  if (x < 0 || y < 0 || z < 0 || x >= s.width || y >= s.height || z >= s.length) throw new Error("position outside schematic");
  return (y * s.length + z) * s.width + x;
}

export function position(s: Schematic, i: number): number[] {
  return [i % s.width, Math.floor(i / (s.width * s.length)), Math.floor(i / s.width) % s.length];
}

function xyz(v: Nbt): number[] {
  if (v instanceof Int32Array) return [...v];
  if (Array.isArray(v)) return v.map(integer);
  const pos = compound(v);
  return [pos.x, pos.y, pos.z].map(integer);
}

function triple(v: Nbt): [number, number, number] {
  const values = xyz(v);
  if (values.length !== 3) throw new Error("expected a position with three coordinates");
  return values as [number, number, number];
}

function blockEntity(s: Schematic, i: number, tag: NbtCompound) {
  if (s.blocks[i] === VOID) throw new Error("structure void cannot contain NBT");
  const { x, y, z, ...data } = tag;
  s.entities ??= new Map();
  if (s.entities.has(i)) throw new Error("duplicate block entity");
  s.entities.set(i, data);
}

function canonical(state: string): string {
  if (typeof state !== "string" || state.length > 4096) throw new Error("invalid block state");
  return formatState(parseState(state));
}

function paletteState(v: Nbt): string {
  const { Name, Properties } = compound(v);
  if (typeof Name !== "string") throw new Error("invalid palette");
  const props = Properties === undefined ? {} : compound(Properties);
  if (Object.values(props).some(p => typeof p !== "string")) throw new Error("invalid property");
  return canonical(formatState({ id: Name, props: props as Record<string, string> }));
}

function stateAt(states: string[], index: number): string {
  const state = states[index];
  if (!state) throw new Error(`missing palette index ${index}`);
  return state;
}

function readStructure(root: NbtCompound): Schematic {
  const [width, height, length] = triple(root.size);
  const s: Schematic = { width, height, length, blocks: new Array(checkSize(width, height, length)).fill(VOID) };
  const states = list(root.palette ?? list(root.palettes)[0]).map(paletteState);
  const used = new Set<number>();
  for (const row of list(root.blocks)) {
    const block = compound(row);
    const i = indexOf(s, ...triple(block.pos));
    if (used.has(i)) throw new Error("duplicate structure block");
    used.add(i);
    s.blocks[i] = stateAt(states, integer(block.state));
    if (block.nbt !== undefined) blockEntity(s, i, compound(block.nbt));
  }
  return s;
}

function readLitematic(root: NbtCompound): Schematic {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let total = 0;
  const regions = Object.values(compound(root.Regions)).map(v => {
    const region = compound(v);
    const pos = triple(region.Position);
    const size = triple(region.Size);
    // Negative sizes denote selections made from the far corner. Storage always starts at min.
    const start = pos.map((c, axis) => c + Math.min(0, size[axis] + 1));
    const [w, h, l] = size.map(Math.abs);
    const count = checkSize(w, h, l);
    total += count;
    checkSize(total, 1, 1);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], start[axis]);
      max[axis] = Math.max(max[axis], start[axis] + Math.abs(size[axis]));
    }
    return { region, start, count, w, h, l };
  });
  const [width, height, length] = max.map((n, axis) => n - min[axis]);
  const s: Schematic = { width, height, length, blocks: new Array(checkSize(width, height, length)).fill(VOID) };
  const used = new Uint8Array(s.blocks.length);
  for (const { region, start, count, w, h, l } of regions) {
    const [x0, y0, z0] = start.map((v, axis) => v - min[axis]);
    const states = list(region.BlockStatePalette).map(paletteState);
    const words = region.BlockStates;
    const bits = Math.max(2, Math.ceil(Math.log2(states.length)));
    const mask = (1n << BigInt(bits)) - 1n;
    if (!(words instanceof BigInt64Array) || words.length !== Math.ceil(count * bits / 64)) throw new Error("invalid Litematic bit array");
    for (let i = 0; i < count; i++) {
      const word = Math.floor(i * bits / 64);
      const shift = i * bits % 64;
      let value = BigInt.asUintN(64, words[word]) >> BigInt(shift);
      if (shift + bits > 64) value |= words[word + 1] << BigInt(64 - shift);
      const j = indexOf(s, x0 + i % w, y0 + Math.floor(i / (w * l)), z0 + Math.floor(i / w) % l);
      if (used[j]) throw new Error("overlapping Litematic regions");
      used[j] = 1;
      s.blocks[j] = stateAt(states, Number(value & mask));
    }
    for (const row of list(region.TileEntities ?? [])) {
      const [x, y, z] = triple(row);
      if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= l) throw new Error("block entity outside its region");
      blockEntity(s, indexOf(s, x0 + x, y0 + y, z0 + z), compound(row));
    }
  }
  return s;
}

export function parseSchematic(file: Buffer): Schematic {
  let root = readNbt(file);
  if (root.Regions) return readLitematic(root);
  if (root.size && root.blocks) return readStructure(root);
  if (root.Schematic) root = compound(root.Schematic);
  const width = integer(root.Width) & 0xffff;
  const height = integer(root.Height) & 0xffff;
  const length = integer(root.Length) & 0xffff;
  const count = checkSize(width, height, length);
  const container = root.Blocks ? compound(root.Blocks) : root;
  const data = container.Data ?? container.BlockData;
  if (!(data instanceof Uint8Array)) throw new Error("not a schematic: no block data");
  const byIndex = new Map<number, string>();
  for (const [state, index] of Object.entries(compound(container.Palette))) {
    const i = integer(index);
    if (i < 0 || byIndex.has(i)) throw new Error("invalid palette index");
    byIndex.set(i, canonical(state));
  }
  const blocks = varints(data, count).map(i => {
    const state = byIndex.get(i);
    if (!state) throw new Error(`the schematic uses palette index ${i}, which its palette does not have`);
    return state;
  });
  const s: Schematic = { width, height, length, blocks };
  for (const row of list(container.BlockEntities ?? container.TileEntities ?? [])) {
    const { Pos, Id, ...other } = compound(row);
    const tag = root.Blocks ? compound(other.Data ?? {}) : other;
    blockEntity(s, indexOf(s, ...triple(Pos)), Id === undefined ? tag : { ...tag, id: Id });
  }
  return s;
}

function packedStates(data: number[], paletteSize: number): BigInt64Array {
  const bits = Math.max(2, Math.ceil(Math.log2(paletteSize)));
  const words = new BigInt64Array(Math.ceil(data.length * bits / 64));
  data.forEach((idx, i) => {
    const word = Math.floor(i * bits / 64);
    const shift = i * bits % 64;
    words[word] |= BigInt(idx) << BigInt(shift);
    if (shift + bits > 64) words[word + 1] |= BigInt(idx) >> BigInt(64 - shift);
  });
  return words;
}

export function writeSchematic(s: Schematic, file = "out.schem"): Buffer {
  const { width, height, length, blocks } = s;
  if (blocks.length !== checkSize(width, height, length)) throw new Error("invalid block count");
  const lite = file.endsWith(".litematic");
  const palette = new Map<string, number>();
  if (lite) palette.set("minecraft:air", 0);
  const data = blocks.map(b => {
    let i = palette.get(b);
    if (i === undefined) {
      canonical(b);
      palette.set(b, (i = palette.size));
    }
    return i;
  });
  const entities = [...(s.entities ?? [])];
  if (lite || file.endsWith(".nbt")) {
    const states: Nbt[] = Array.from(palette.keys(), state => {
      const { id, props } = parseState(state);
      const entry: NbtCompound = { Name: id };
      if (Object.keys(props).length) entry.Properties = props;
      return entry;
    });
    if (lite) {
      const size = { x: width, y: height, z: length };
      const region = {
        Position: { x: 0, y: 0, z: 0 }, Size: size, BlockStatePalette: states,
        BlockStates: packedStates(data, palette.size),
        TileEntities: entities.map(([i, tag]) => {
          const [x, y, z] = position(s, i);
          return { ...tag, x, y, z };
        }),
        Entities: [], PendingBlockTicks: [], PendingFluidTicks: [],
      };
      return writeNbt({
        Version: 6, SubVersion: 1, MinecraftDataVersion: DATA_VERSION, Regions: { Build: region },
        Metadata: {
          Name: "Build", Author: "", Description: "", RegionCount: 1, EnclosingSize: size,
          TotalVolume: blocks.length, TotalBlocks: blocks.reduce((n, id) => n + Number(!AIR.has(id)), 0),
          TimeCreated: 0n, TimeModified: 0n,
        },
      });
    }
    const rows: Nbt[] = [];
    data.forEach((state, i) => {
      if (blocks[i] === VOID) return;
      const row: NbtCompound = { pos: position(s, i), state };
      const nbt = s.entities?.get(i);
      if (nbt) row.nbt = nbt;
      rows.push(row);
    });
    return writeNbt({ DataVersion: DATA_VERSION, size: [width, height, length], palette: states, blocks: rows, entities: [] });
  }
  const short = (n: number) => {
    if (n > 65535) throw new Error("Sponge dimensions must fit an unsigned short");
    return new Scalar(2, n > 32767 ? n - 65536 : n);
  };
  return writeNbt({
    Version: 2, DataVersion: DATA_VERSION, Width: short(width), Height: short(height), Length: short(length),
    // Some Sponge v2 readers expect both the empty entity list and WorldEdit offset metadata.
    Offset: new Int32Array(3), Metadata: { WEOffsetX: 0, WEOffsetY: 0, WEOffsetZ: 0 }, Entities: [],
    PaletteMax: palette.size, Palette: Object.fromEntries(palette), BlockData: toVarints(data),
    BlockEntities: entities.map(([i, { id, ...tag }]) => {
      if (typeof id !== "string") throw new Error("Sponge block entities require an id");
      if (Object.hasOwn(tag, "Pos") || Object.hasOwn(tag, "Id")) throw new Error("Sponge v2 reserves the Pos and Id fields");
      return { ...tag, Id: id, Pos: Int32Array.from(position(s, i)) };
    }),
  }, "Schematic");
}

// ---- schematic <-> plan --------------------------------------------------------------------

/**
 * Properties the game sets from the neighbours when a block is placed (fence and wall connections,
 * stair corners, leaf distance, snowy grass): a plan that pinned them would report every fence as
 * wrong, so they are left free.
 */
function freeProps(id: string, props: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(props)) {
    if (["north", "east", "south", "west"].includes(k) && ["true", "false", "none", "low", "tall", "side", "up"].includes(v)) continue;
    if (k === "up" && (id.endsWith("_wall") || id === "minecraft:fire")) continue;
    if (k === "shape" && id.endsWith("_stairs")) continue;
    if (k === "distance" || k === "snowy" || (k === "waterlogged" && v === "false")) continue;
    out[k] = v;
  }
  return out;
}

/** Palette characters: letters and digits first, then a run of CJK ideographs (one character each). */
function paletteChar(i: number): string {
  const easy = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#@$%&*+=?!";
  if (i < easy.length) return easy[i]!;
  const code = 0x4e00 + i - easy.length;
  // Skip UTF-16 surrogate code units. A row must split into exactly one character per block.
  return String.fromCodePoint(code >= 0xd800 ? code + 0x800 : code);
}

export interface ImportOptions {
  name: string;
  origin: Pos;
  rotate?: 0 | 90 | 180 | 270;
  /** What air in the schematic means: "any" leaves the cell alone (default), "empty" requires it to be empty. */
  air?: "any" | "empty";
  exact?: boolean;
}

export function schematicToPlan(s: Schematic, opts: ImportOptions): PlanInput {
  const chars = new Map<string, string>();
  const cache = new Map<string, string>();
  const palette: Record<string, string> = {};
  const layers: string[][] = [];
  for (let y = 0; y < s.height; y++) {
    const layer: string[] = [];
    for (let z = 0; z < s.length; z++) {
      let row = "";
      for (let x = 0; x < s.width; x++) {
        const state = s.blocks[(y * s.length + z) * s.width + x]!;
        const cached = cache.get(state);
        if (cached !== undefined) {
          row += cached;
          continue;
        }
        const wanted = parseState(state);
        if (wanted.id === VOID) row += ANY;
        else if (AIR.has(wanted.id)) row += opts.air === "empty" ? EMPTY : ANY;
        else {
          const text = formatState({ id: wanted.id, props: opts.exact ? wanted.props : freeProps(wanted.id, wanted.props) });
          let ch = chars.get(text);
          if (ch === undefined) {
            ch = paletteChar(chars.size);
            chars.set(text, ch);
            palette[ch] = text;
          }
          cache.set(state, ch);
          row += ch;
        }
      }
      layer.push(row);
    }
    layers.push(layer);
  }
  if (chars.size === 0 && opts.air !== "empty") throw new Error("the schematic has only air");
  return { name: opts.name, origin: opts.origin, ...(opts.rotate ? { rotate: opts.rotate } : {}), palette, layers };
}

/** A plan as a schematic, unturned: cells not checked become structure voids, empty cells air. */
export function planToSchematic(plan: PlanInput): Schematic {
  compilePlan(plan); // the same checks as build_plan
  const height = plan.layers.length;
  const length = plan.layers.reduce((n, layer) => Math.max(n, layer.length), 1);
  let width = 1;
  for (const layer of plan.layers) for (const row of layer) width = Math.max(width, [...row].length);
  const blocks: string[] = new Array(checkSize(width, height, length)).fill(VOID);
  plan.layers.forEach((layer, y) =>
    layer.forEach((row, z) =>
      [...row].forEach((ch, x) => {
        const i = (y * length + z) * width + x;
        if (ch === EMPTY) blocks[i] = "minecraft:air";
        else if (ch !== ANY) blocks[i] = formatState(parseState(plan.palette[ch]!));
      }),
    ),
  );
  return { width, height, length, blocks };
}
