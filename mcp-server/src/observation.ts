import { z } from "zod";
import { BridgeClient } from "./bridge.js";
import type { Bridge } from "./agent/body.js";
import type { ToolAnnotations, ToolDef } from "./tools.js";

const position = z.strictObject({
  x: z.number().gt(-30_000_000).lt(30_000_000),
  y: z.number().min(-4096).max(4096),
  z: z.number().gt(-30_000_000).lt(30_000_000),
});
const angle = z.number().min(-360).max(360);

const coordinate = z.int32().gt(-30_000_000).lt(30_000_000);
const corner = z.strictObject({ x: coordinate, y: z.int32().min(-4096).max(4095), z: coordinate });
const survey = z.strictObject({
  type: z.literal("survey"),
  from: corner,
  to: corner,
  azimuths: z.array(angle).min(1).max(4).default([0, 90, 180, 270]),
  overhead: z.boolean().default(true),
}).refine(v => new Set(v.azimuths.map(a => ((a % 360) + 360) % 360)).size === v.azimuths.length, "Choose distinct angles.");

export function observationTools(action: ToolAnnotations): ToolDef[] {
  return [{
    name: "capture_view",
    method: "vision.view",
    title: "Photograph a build from a chosen angle",
    description:
      "Capture a real 1.21.1 PNG or a labelled survey of an inclusive build box (1–4 azimuths plus optional overhead) for design review. Requires a pinned spectator account, loaded chunks within 256 blocks, enableVision and full token. Does not move the player. Survey defaults to 0, 90, 180 and 270 degrees (north, east, south, west) and overhead. Height is relative to the target. Camera angles are Minecraft degrees.",
    annotations: action,
    fullToken: true,
    kind: "image",
    inputSchema: {
      view: z.discriminatedUnion("type", [
        survey,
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

const frame = z.object({
  format: z.literal("png"),
  width: z.int().positive(),
  height: z.int().positive(),
  base64: z.string().min(1),
  pose: z.object({ x: z.number(), y: z.number(), z: z.number(), yaw: z.number(), pitch: z.number() }).optional(),
  gameTick: z.int().optional(),
  dimension: z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/).max(256).optional(),
});

/** Keep image bytes out of structured metadata, including on older bridges. */
export function cameraMetadata(raw: unknown) {
  const parsed = frame.safeParse(raw);
  if (!parsed.success || !parsed.data.pose) return {};
  const { base64, ...metadata } = parsed.data;
  return { structuredContent: metadata };
}

// Fit the circumscribed sphere into a 60 degree field of view, including the outer block faces.
function plan({ from, to, azimuths, overhead }: z.infer<typeof survey>) {
  const target = { x: (from.x + to.x + 1) / 2, y: (from.y + to.y + 1) / 2, z: (from.z + to.z + 1) / 2 };
  const span = (axis: keyof typeof target) => Math.abs(from[axis] - to[axis]) + 1;
  const distance = Math.max(5, Math.ceil(1.1 * Math.hypot(span("x"), span("y"), span("z"))));
  if (distance > 256) throw new Error("Survey exceeds camera range. Split the build into smaller boxes.");
  const radius = distance * Math.cos(Math.PI / 8), height = distance * Math.sin(Math.PI / 8);
  const views = azimuths.map(azimuth => ({ type: "orbit" as const, target, radius, height, azimuth }));
  return { target, shots: [...views, ...(overhead ? [{ type: "overhead" as const, target, height: distance }] : [])] };
}

const SURVEY_TIMEOUT_MS = 45_000;
const SURVEY_MAX_BYTES = 16 * 1024 * 1024;

/** Expand the MCP-only survey into consecutive calls, pinning discovery to one game. */
export function optionalSurvey(bridge: Bridge, method: string, args: Record<string, unknown>, signal?: AbortSignal) {
  if (method !== "vision.view" || (args.view as { type?: string } | undefined)?.type !== "survey") return undefined;
  return captureSurvey(bridge, survey.parse(args.view), signal);
}

async function captureSurvey(bridge: Bridge, request: z.infer<typeof survey>, signal?: AbortSignal) {
  const { target, shots } = plan(request);
  const endpoint = bridge instanceof BridgeClient ? bridge.target() : undefined;
  const deadline = performance.now() + SURVEY_TIMEOUT_MS;
  const frames = [];
  let bytes = 0;
  for (const view of shots) {
    signal?.throwIfAborted();
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error("Survey timed out.");
    const game = endpoint ? new BridgeClient(endpoint.url, endpoint.token, remaining) : bridge;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const raw = await Promise.race([
        game.call("vision.view", { view }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Survey timed out.")), remaining); }),
      ]);
      signal?.throwIfAborted();
      const parsed = frame.safeParse(raw);
      if (!parsed.success) throw new Error("Invalid survey image or camera metadata.");
      const image = parsed.data;
      if (frames.length && image.dimension !== frames[0].dimension) throw new Error("Dimension changed during survey.");
      if ((bytes += Buffer.byteLength(image.base64)) > SURVEY_MAX_BYTES) throw new Error("Survey exceeds 16 MiB. Use fewer views or a smaller window.");
      const label = view.type === "overhead" ? "Overhead" : "Orbit " + view.azimuth + "°";
      frames.push({ label, view, ...image });
    } finally {
      clearTimeout(timer);
    }
  }
  return { from: request.from, to: request.to, target, frames };
}
