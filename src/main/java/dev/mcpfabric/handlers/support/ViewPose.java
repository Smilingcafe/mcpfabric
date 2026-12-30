package dev.mcpfabric.handlers.support;

import dev.mcpfabric.bridge.RpcContext;
import dev.mcpfabric.bridge.RpcException;

import java.util.Set;

/** Absolute eye position and angles using Minecraft's conventions (south is yaw zero). */
public record ViewPose(double x, double y, double z, float yaw, float pitch) {
	public static ViewPose parse(RpcContext request) throws RpcException {
		RpcContext view = new RpcContext(request.method(), request.getObject("view"));
		String type = view.getString("type");
		Set<String> keys = switch (type) {
			case "camera" -> Set.of("type", "eye", "yaw", "pitch");
			case "orbit" -> Set.of("type", "target", "azimuth", "radius", "height");
			case "overhead" -> Set.of("type", "target", "height");
			default -> throw RpcException.badRequest("Unknown view type.");
		};
		if (!keys.equals(view.params().keySet())) throw RpcException.badRequest("Wrong fields for the selected view.");
		if ("camera".equals(type)) {
			double[] p = view.getVec3("eye");
			return pose(p[0], p[1], p[2], bounded(view, "yaw", 360), bounded(view, "pitch", 90));
		}

		double[] target = view.getVec3("target");
		double height = bounded(view, "height", 256);
		if ("overhead".equals(type)) {
			if (height < 1) throw RpcException.badRequest("Overhead height must be at least 1.");
			return pose(target[0], target[1] + height, target[2], 0, 90);
		}
		double radius = view.getDouble("radius");
		if (radius < 1 || radius > 256) throw RpcException.badRequest("Orbit radius must be 1 through 256.");
		// Azimuth zero places the viewer north of the target, 90 degrees puts it east.
		double yaw = bounded(view, "azimuth", 360);
		double a = Math.toRadians(yaw);
		return pose(target[0] + radius * Math.sin(a), target[1] + height, target[2] - radius * Math.cos(a),
				yaw, Math.toDegrees(Math.atan2(height, radius)));
	}

	private static double bounded(RpcContext view, String key, int limit) throws RpcException {
		double n = view.getDouble(key);
		if (Math.abs(n) > limit) throw RpcException.badRequest(key + " exceeds the allowed range.");
		return n;
	}

	private static ViewPose pose(double x, double y, double z, double yaw, double pitch) throws RpcException {
		if (Math.max(Math.abs(x), Math.abs(z)) >= 30_000_000 || Math.abs(y) > 4096) {
			throw RpcException.badRequest("Camera is outside the supported coordinate range.");
		}
		return new ViewPose(x, y, z, (float) yaw, (float) pitch);
	}
}
