package dev.mcpfabric.handlers.edit;

import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.config.McpConfig;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;

final class EditPermission {
	private EditPermission() {}

	static void require(McpConfig c, boolean write) throws RpcException {
		if (!c.requireAuth || !c.enableNativeEdit || !c.enableVision || write && !c.enableWorldWrite) {
			throw RpcException.unavailable("Native editing needs authentication, enableNativeEdit, enableVision and enableWorldWrite for writes.");
		}
	}

	static void position(McpConfig c, String dimension, int x, int y, int z) throws RpcException {
		if (c.editRegions != null) {
			if (c.editRegions.isEmpty()) return;
			for (var r : c.editRegions) {
				if (r != null && dimension.equals(r.dimension()) && x >= r.minX() && x <= r.maxX()
						&& y >= r.minY() && y <= r.maxY() && z >= r.minZ() && z <= r.maxZ()) return;
			}
		}
		throw RpcException.unavailable("Outside allowed editRegions.");
	}

	// Read only on the bridge worker. No filename or path comes from the request.
	static synchronized void consume(Path dir, String id, String action) throws RpcException {
		Path file = dir.resolve("mcpfabric-approve.txt");
		try {
			if (id.matches("[0-9a-f-]{36}") && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
					&& Files.size(file) <= 128 && Files.readString(file).strip().equals(id + ":" + action)) {
				Files.delete(file);
				return;
			}
		} catch (IOException ignored) {
			// Fail closed, including if we cannot consume the approval.
		}
		throw RpcException.unavailable("Local operator approval required in config/mcpfabric-approve.txt.");
	}
}
