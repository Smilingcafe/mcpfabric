/** Binary NBT for local projection files. Int tags are numbers and Long tags are bigints.
 * Keep other numeric widths explicit so an SNBT round trip preserves modded data types. */
import { gunzipSync, gzipSync } from "node:zlib";

export const MAX_NBT_BYTES = 64 * 1024 * 1024;
const MAX_NBT_NODES = 2_000_000;

export class Scalar {
  constructor(readonly type: 1 | 2 | 5 | 6, readonly value: number) {}
}

export type Nbt = Scalar | number | bigint | string | Uint8Array | Int32Array | BigInt64Array | Nbt[] | NbtCompound;
export interface NbtCompound {
  [key: string]: Nbt;
}

class Reader {
  private pos = 0;
  private nodes = 0;
  constructor(private readonly buf: Buffer) {}

  private spend(n: number): void {
    this.nodes += n;
    if (this.nodes > MAX_NBT_NODES) throw new Error(`the schematic holds more than ${MAX_NBT_NODES} tags`);
  }

  private need(n: number): void {
    if (this.pos + n > this.buf.length) throw new Error("the schematic is truncated");
  }
  byte(): number {
    this.need(1);
    return this.buf.readInt8(this.pos++);
  }
  short(): number {
    this.need(2);
    const v = this.buf.readInt16BE(this.pos);
    this.pos += 2;
    return v;
  }
  int(): number {
    this.need(4);
    const v = this.buf.readInt32BE(this.pos);
    this.pos += 4;
    return v;
  }
  string(): string {
    const n = this.short() & 0xffff;
    this.need(n);
    const s = modifiedUtf(this.buf.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
  count(): number {
    const n = this.int();
    if (n < 0) throw new Error("the schematic has a negative length");
    return n;
  }

  payload(type: number, depth: number): Nbt {
    if (depth > 64) throw new Error("the schematic nests too deeply");
    this.spend(1);
    switch (type) {
      case 1:
        return new Scalar(1, this.byte());
      case 2:
        return new Scalar(2, this.short());
      case 3:
        return this.int();
      case 4: {
        this.need(8);
        const v = this.buf.readBigInt64BE(this.pos);
        this.pos += 8;
        return v;
      }
      case 5: {
        this.need(4);
        const v = this.buf.readFloatBE(this.pos);
        this.pos += 4;
        return new Scalar(5, v);
      }
      case 6: {
        this.need(8);
        const v = this.buf.readDoubleBE(this.pos);
        this.pos += 8;
        return new Scalar(6, v);
      }
      case 7: {
        const n = this.count();
        this.need(n);
        const v = new Uint8Array(this.buf.subarray(this.pos, this.pos + n));
        this.pos += n;
        return v;
      }
      case 8:
        return this.string();
      case 9: {
        const t = this.byte();
        const n = this.count();
        if (t === 0 && n > 0) throw new Error("the schematic has a list of nothing");
        // Every element takes at least one byte (an empty compound), so a count past the bytes left is a lie.
        this.need(n);
        this.spend(n);
        const out: Nbt[] = [];
        for (let i = 0; i < n; i++) out.push(this.payload(t, depth + 1));
        return out;
      }
      case 10: {
        const out: NbtCompound = Object.create(null);
        for (;;) {
          const t = this.byte();
          if (t === 0) return out;
          const name = this.string();
          if (Object.hasOwn(out, name)) throw new Error("duplicate NBT field");
          out[name] = this.payload(t, depth + 1);
        }
      }
      case 11: {
        const n = this.count();
        this.spend(n);
        this.need(n * 4);
        const v = new Int32Array(n);
        for (let i = 0; i < n; i++) v[i] = this.int();
        return v;
      }
      case 12: {
        const n = this.count();
        this.spend(n);
        this.need(n * 8);
        const v = new BigInt64Array(n);
        for (let i = 0; i < n; i++) {
          v[i] = this.buf.readBigInt64BE(this.pos);
          this.pos += 8;
        }
        return v;
      }
      default:
        throw new Error(`the schematic has an unknown NBT tag ${type}`);
    }
  }

  root(): NbtCompound {
    if (this.byte() !== 10) throw new Error("not a schematic: the file does not start with a compound tag");
    this.string();
    return this.payload(10, 0) as NbtCompound;
  }
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// DataInput.readUTF uses two bytes for NUL and two surrogate code units for supplementary characters.
// Also accept standard UTF-8 supplementary characters from non-Java exporters.
function modifiedUtf(bytes: Buffer): string {
  // Native decoding avoids a per-character concatenation chain for large text tags.
  if (!bytes.includes(192) && !bytes.includes(237)) return decoder.decode(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; ) {
    const first = bytes[i++];
    if (first < 128) {
      s += String.fromCharCode(first);
      continue;
    }
    if (first < 192 || first >= 245) throw new Error("invalid NBT string");
    const extra = first < 224 ? 1 : first < 240 ? 2 : 3;
    let code = first & (63 >> extra);
    for (let j = 0; j < extra; j++) {
      const next = bytes[i++];
      if ((next & 192) !== 128) throw new Error("invalid NBT string");
      code = (code << 6) | (next & 63);
    }
    if ((code !== 0 || extra !== 1) && code < [0, 128, 2048, 65536][extra]) throw new Error("invalid NBT string");
    s += String.fromCodePoint(code);
  }
  return s;
}

export function readNbt(file: Buffer): NbtCompound {
  const bytes = file[0] === 31 && file[1] === 139 ? gunzipSync(file, { maxOutputLength: MAX_NBT_BYTES }) : file;
  if (bytes.length > MAX_NBT_BYTES) throw new Error("NBT byte budget exceeded");
  return new Reader(bytes).root();
}

export function compound(v: Nbt | undefined): NbtCompound {
  if (!v || typeof v !== "object" || Array.isArray(v) || ArrayBuffer.isView(v) || v instanceof Scalar) {
    throw new Error("expected an NBT compound");
  }
  return v;
}

export function list(v: Nbt | undefined): Nbt[] {
  if (!Array.isArray(v)) throw new Error("expected an NBT list");
  return v;
}

export function integer(v: Nbt | undefined): number {
  if (v instanceof Scalar && v.type <= 2) return v.value;
  if (typeof v !== "number" || !Number.isInteger(v) || v < -2147483648 || v > 2147483647) throw new Error("expected an NBT integer");
  return v;
}

function tag(v: Nbt): number {
  if (v instanceof Scalar) return v.type;
  if (typeof v === "number") return 3;
  if (typeof v === "bigint") return 4;
  if (v instanceof Uint8Array) return 7;
  if (typeof v === "string") return 8;
  if (Array.isArray(v)) return 9;
  if (v instanceof Int32Array) return 11;
  if (v instanceof BigInt64Array) return 12;
  return 10;
}

export function writeNbt(root: NbtCompound, name = ""): Buffer {
  let out = Buffer.alloc(4096);
  let offset = 0;
  let nodes = 0;
  function reserve(n: number) {
    if (offset + n > MAX_NBT_BYTES) throw new Error("NBT byte budget exceeded");
    if (offset + n > out.length) {
      const next = Buffer.alloc(Math.min(MAX_NBT_BYTES, Math.max(out.length * 2, offset + n)));
      out.copy(next);
      out = next;
    }
  }
  function string(s: string) {
    if (s.length > 65535) throw new Error("NBT string too long");
    reserve(2 + s.length * 3);
    const start = offset;
    offset += 2;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c && c < 128) out[offset++] = c;
      else {
        if (c > 2047) {
          out[offset++] = 224 | (c >> 12);
          out[offset++] = 128 | ((c >> 6) & 63);
        } else out[offset++] = 192 | (c >> 6);
        out[offset++] = 128 | (c & 63);
      }
    }
    out.writeUInt16BE(offset - start - 2, start);
  }
  function payload(v: Nbt, depth: number) {
    if (depth > 64 || ++nodes > MAX_NBT_NODES) throw new Error("NBT node or depth budget exceeded");
    reserve(8);
    if (v instanceof Scalar) {
      if (v.type === 1) offset = out.writeInt8(v.value, offset);
      else if (v.type === 2) offset = out.writeInt16BE(v.value, offset);
      else if (v.type === 5) offset = out.writeFloatBE(v.value, offset);
      else offset = out.writeDoubleBE(v.value, offset);
    } else if (typeof v === "bigint") offset = out.writeBigInt64BE(v, offset);
    else if (typeof v === "number") offset = out.writeInt32BE(integer(v), offset);
    else if (typeof v === "string") string(v);
    else if (Array.isArray(v)) {
      const type = v.length ? tag(v[0]) : 0;
      out[offset++] = type;
      offset = out.writeInt32BE(v.length, offset);
      nodes += v.length;
      for (const elem of v) {
        if (tag(elem) !== type) throw new Error("mixed NBT list types");
        payload(elem, depth + 1);
      }
    } else if (ArrayBuffer.isView(v)) {
      reserve(4 + v.byteLength);
      offset = out.writeInt32BE(v.length, offset);
      if (v instanceof Uint8Array) {
        out.set(v, offset);
        offset += v.length;
      } else {
        nodes += v.length;
        if (v instanceof Int32Array) for (const i of v) offset = out.writeInt32BE(i, offset);
        else for (const l of v) offset = out.writeBigInt64BE(l, offset);
      }
    } else {
      for (const [field, value] of Object.entries(v)) {
        reserve(1);
        out[offset++] = tag(value);
        string(field);
        payload(value, depth + 1);
      }
      reserve(1);
      out[offset++] = 0;
    }
  }
  out[offset++] = 10;
  string(name);
  payload(root, 0);
  if (nodes > MAX_NBT_NODES) throw new Error("NBT node budget exceeded");
  return gzipSync(out.subarray(0, offset));
}

function quote(s: string): string {
  return '"' + s.replace(/["\\]/g, "\\$&") + '"';
}

export function snbt(v: Nbt): string {
  if (typeof v === "string") return quote(v);
  if (typeof v === "number") return String(v);
  if (typeof v === "bigint") return v + "L";
  if (v instanceof Scalar) {
    if (!Number.isFinite(v.value)) throw new Error("non-finite SNBT value");
    return (Object.is(v.value, -0) ? "-0" : String(v.value)) + ({ 1: "b", 2: "s", 5: "f", 6: "d" })[v.type];
  }
  if (ArrayBuffer.isView(v) && v.length > 524288) throw new Error("block entity exceeds SNBT budget");
  if (v instanceof Uint8Array) return "[B;" + Array.from(v, x => ((x << 24) >> 24) + "b").join(",") + "]";
  if (v instanceof Int32Array) return "[I;" + v.join(",") + "]";
  if (v instanceof BigInt64Array) return "[L;" + Array.from(v, x => x + "L").join(",") + "]";
  if (Array.isArray(v)) return "[" + v.map(snbt).join(",") + "]";
  return "{" + Object.entries(v).map(([k, value]) => quote(k) + ":" + snbt(value)).join(",") + "}";
}

// The SNBT emitted by Java 1.21.1 CompoundTag.toString(), including quoted strings and typed arrays.
export function parseSnbt(s: string): NbtCompound {
  if (typeof s !== "string" || s.length > 1_048_576) throw new Error("invalid or oversized block entity");
  let i = 0;
  const fail = (): never => { throw new Error("invalid block entity SNBT at character " + i); };
  function take(c: string) {
    while (/\s/.test(s[i] ?? "")) i++;
    if (s[i] !== c) return false;
    i++;
    return true;
  }
  function token(): string {
    if (take("'") || take('"')) {
      const delim = s[i - 1];
      let result = "";
      while (i < s.length) {
        if (s[i] === delim) {
          i++;
          return result;
        }
        if (s[i] === "\\") {
          i++;
          if (s[i] !== delim && s[i] !== "\\") fail();
        }
        result += s[i++];
      }
      return fail();
    }
    const start = i;
    while (i < s.length && /[a-zA-Z0-9.+_-]/.test(s[i])) i++;
    if (start === i) fail();
    return s.slice(start, i);
  }
  function parse(depth: number): Nbt {
    if (depth > 64) fail();
    if (take("{")) {
      const obj: NbtCompound = Object.create(null);
      while (!take("}")) {
        const name = token();
        if (Object.hasOwn(obj, name) || !take(":")) fail();
        obj[name] = parse(depth + 1);
        if (!take(",")) {
          if (!take("}")) fail();
          break;
        }
      }
      return obj;
    }
    if (take("[")) {
      const kind = s[i + 1] === ";" ? s[i] : undefined;
      if (kind) i += 2;
      const items: Nbt[] = [];
      while (!take("]")) {
        const v = parse(depth + 1);
        if (items.length && tag(v) !== tag(items[0])) fail();
        items.push(v);
        if (!take(",")) {
          if (!take("]")) fail();
          break;
        }
      }
      if (!kind) return items;
      if (kind === "B" && items.every(x => tag(x) === 1)) return Uint8Array.from(items.map(integer));
      if (kind === "I" && items.every(x => tag(x) === 3)) return Int32Array.from(items.map(integer));
      if (kind === "L" && items.every(x => tag(x) === 4)) return BigInt64Array.from(items as bigint[]);
      return fail();
    }
    if (s[i] === '"' || s[i] === "'") return token();
    const t = token();
    if (/^(true|false)$/i.test(t)) return new Scalar(1, Number(t.toLowerCase() === "true"));
    if (/^[+-]?\d+[lL]$/.test(t)) {
      if (t.length > 21) fail();
      const v = BigInt(t.slice(0, -1));
      if (BigInt.asIntN(64, v) !== v) fail();
      return v;
    }
    if (/^[+-]?\d+[sb]$/i.test(t)) {
      const byte = /b$/i.test(t);
      const n = Number(t.slice(0, -1));
      const limit = byte ? 128 : 32768;
      if (n < -limit || n >= limit) fail();
      return new Scalar(byte ? 1 : 2, n);
    }
    if (/^[+-]?\d+$/.test(t)) return integer(Number(t));
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[df]?$/i.test(t)) {
      const n = Number.parseFloat(t);
      const f = /f$/i.test(t);
      if (!Number.isFinite(f ? Math.fround(n) : n)) fail();
      return new Scalar(f ? 5 : 6, n);
    }
    return t;
  }
  const result = compound(parse(0));
  if (s.slice(i).trim()) fail();
  return result;
}
