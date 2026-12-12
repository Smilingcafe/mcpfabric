import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { TOOLS } from "../dist/tools.js";
import { optionalSurvey } from "../dist/observation.js";
import { ScriptHost } from "../dist/script/tools.js";
import { servesHints, parseToolsets } from "../dist/toolsets.js";

test("capture_view is full-token only and accepts one bounded, unambiguous pose", () => {
  const tool = TOOLS.find(t => t.name === "capture_view");
  assert.equal(tool.fullToken, true);
  assert.equal(servesHints(parseToolsets("vision,readonly"), tool.annotations, tool.fullToken), false);
  const schema = z.object(tool.inputSchema);
  const target = { x: -1, y: 61, z: 4 };
  const camera = { type: "camera", eye: target, yaw: 40, pitch: -20 };
  const orbit = { type: "orbit", target, azimuth: 45, radius: 10, height: 10 };
  const overhead = { type: "overhead", target, height: 32 };
  for (const view of [camera, orbit, overhead]) assert.deepEqual(schema.parse({view}), {view});
  for (const view of [
    {}, { ...camera, pitch: 91 }, { ...camera, eye: { ...target, x: NaN } },
    { ...orbit, azimuth: 361 }, { ...orbit, radius: 0 }, { ...orbit, radius: 257 },
    { ...overhead, height: -1 }, { ...overhead, yaw: 1 }, { ...camera, target },
  ]) assert.equal(schema.safeParse({ view }).success, false);
});

const box = { type: "survey", from: { x: 1, y: 60, z: -5 }, to: { x: 8, y: 64, z: -1 } };
const png = { format: "png", width: 1, height: 1, base64: "iVBORw0KGgo=" };

test("survey validates geometry, sizes and angular uniqueness before starting", async () => {
  const schema = z.object(TOOLS.find(t => t.name === "capture_view").inputSchema);
  assert.deepEqual(schema.parse({ view: box }).view.azimuths, [0,90,180,270]);
  for (const bad of [
    { from: { ...box.from, x: 0.3 } }, { azimuths: [] }, { azimuths: [-90,270] },
    { azimuths: [0,1,2,3,4] }, { overhead: "yes" }, { radius: 8 },
  ]) assert.equal(schema.safeParse({ view: { ...box, ...bad } }).success, false);
  const noCall = { call() { assert.fail("unreachable bridge"); } };
  const view = { ...box, to: { ...box.to, x: 270 } };
  await assert.rejects(optionalSurvey(noCall, "vision.view", { view }), /exceeds camera range/);
  await assert.rejects(optionalSurvey(noCall, "vision.view", { view: box }, AbortSignal.abort()), /abort/i);
});

test("survey stops on dimension changes, failure or oversized results", async () => {
  let calls = 0;
  const switchWorld = { call: async () => ({ ...png, dimension: "minecraft:world" + calls++ }) };
  await assert.rejects(optionalSurvey(switchWorld, "vision.view", { view: box }), /Dimension changed/);
  assert.equal(calls, 2);
  await assert.rejects(optionalSurvey({ call: async () => ({ ...png, format: "jpeg" }) }, "vision.view", { view: box }), /Invalid survey/);
  const big = { call: async () => ({ ...png, base64: "a".repeat(4 * 1024 * 1024) }) };
  await assert.rejects(optionalSurvey(big, "vision.view", { view: box }), /16 MiB/);
});

test("script survey expands the same poses sequentially and retains image data", async () => {
  const calls = [];
  let pending = false;
  const api = new ScriptHost({ call: async (method, args) => {
    assert.equal(pending, false);
    pending = true;
    await Promise.resolve();
    calls.push([method, args.view.type]);
    pending = false;
    return png;
  } }).api();
  const result = await api.call("capture_view", { view: { ...box, azimuths: [120, -30], overhead: false } });
  assert.deepEqual(calls, [["vision.view","orbit"],["vision.view","orbit"]]);
  assert.equal(result.frames[1].base64, png.base64);
  assert.equal(result.frames[1].view.azimuth, -30);
});

test("a stalled camera times out without requesting subsequent poses", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const stalled = { call: () => { calls++; return new Promise(() => {}); } };
  const check = assert.rejects(optionalSurvey(stalled, "vision.view", { view: box }), /timed out/);
  t.mock.timers.tick(45_000);
  await check;
  assert.equal(calls, 1);
});
