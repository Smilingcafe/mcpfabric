import { z } from "zod";
import type { ToolAnnotations, ToolDef } from "./tools.js";

const position = z.strictObject({
  x: z.number().gt(-30_000_000).lt(30_000_000),
  y: z.number().min(-4096).max(4096),
  z: z.number().gt(-30_000_000).lt(30_000_000),
});
const angle = z.number().min(-360).max(360);

export function observationTools(action: ToolAnnotations): ToolDef[] {
  return [{
    name: "capture_view",
    method: "vision.view",
    title: "Photograph a build from a chosen angle",
    description:
      "Take one real Minecraft 1.21.1 PNG via a temporary client camera. Requires a pinned spectator account, loaded chunks within 256 blocks, enableVision and full token. Does not move the player. For an orbit, repeat with azimuth 0, 90, 180 and 270 (north, east, south, west). Height is relative to the target. Camera angles are Minecraft degrees.",
    annotations: action,
    fullToken: true,
    kind: "image",
    inputSchema: {
      view: z.discriminatedUnion("type", [
        z.strictObject({ type: z.literal("camera"), eye: position, yaw: angle, pitch: z.number().min(-90).max(90) }),
        z.strictObject({
          type: z.literal("orbit"), target: position, azimuth: angle,
          radius: z.number().min(1).max(256), height: z.number().min(-256).max(256),
        }),
        z.strictObject({ type: z.literal("overhead"), target: position, height: z.number().min(1).max(256) }),
      ]),
    },
  }];
}
