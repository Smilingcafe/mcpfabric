import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { previewHtml } from "../src/preview.js";

const point = { x: 1, y: 5, z: -2, state: "minecraft:stone" };

test("preview merges untrusted and raw pages, elides NBT and escapes markup", () => {
  const a = { id: "same", total: 2, blocks: [{ ...point, before: { state: "minecraft:chest", nbt: "private" } }] };
  const b = { ...a, blocks: [{ ...point, before: point, x: 2, state: "</script><script>unexpected()", nbt: "secret" }] };
  const html = previewHtml([{ structuredContent: { untrusted: true, data: a } }, b]);
  assert.doesNotMatch(html, /private|secret|<script>unexpected/);
  assert.match(html, /"nbtChanged":true/);
  assert.match(html, /\\u003c\/script>/);
  assert.match(html, /default-src 'none'/);
  assert.throws(() => previewHtml([a, { ...b, id: "other" }]), /same edit/);
  assert.throws(() => previewHtml([a, a]), /Duplicate/);
  assert.throws(() => previewHtml([{ blocks: [{ ...point, x: 0.1 }] }]), /Expected/);
});

test("preview CLI accepts projection JSON and never overwrites an existing file", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-preview-"));
  const input = join(dir, "projection.json");
  const output = join(dir, "view.html");
  writeFileSync(input, JSON.stringify({ blocks: [point] }));
  const run = () => spawnSync(process.execPath, ["dist/preview.js", output, input], { encoding: "utf8" });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(output, "utf8"), /minecraft:stone/);
  assert.notEqual(run().status, 0);
});
