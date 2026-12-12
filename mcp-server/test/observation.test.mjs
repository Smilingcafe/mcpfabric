import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { TOOLS } from "../dist/tools.js";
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
