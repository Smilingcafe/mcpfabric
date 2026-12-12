//? if <1.21.2 {
/*package dev.mcpfabric.handlers.edit;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import dev.mcpfabric.McpFabric;
import dev.mcpfabric.ServerHolder;
import dev.mcpfabric.bridge.MainThread;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.bridge.RpcRouter;
import dev.mcpfabric.bridge.RpcContext;
import dev.mcpfabric.handlers.support.Gates;
import dev.mcpfabric.handlers.support.Levels;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.entity.EntityTypeTest;
import java.util.ArrayList;
import net.minecraft.world.phys.AABB;

// The integrated server owns the authoritative world. Do not publish the world,
// list network peers, move a player, or request a single new chunk.
public final class LanScan {
	private LanScan() {}

	public static void register(RpcRouter router) {
		router.register("lan.scan", c -> {
			Gates.vision();
			var config = McpFabric.config();
			if (!config.enableLanPerception || !config.requireAuth || !McpFabric.platform().isClient()) {
				throw RpcException.unavailable("Requires authenticated LAN perception on the host client.");
			}
			var server = ServerHolder.get();
			if (server == null) throw RpcException.noServer();
			int radius = c.optInt("radius", 4), height = c.optInt("height", 2);
			if (radius < 1 || radius > 8 || height < 1 || height > 4) {
				throw RpcException.badRequest("Expected radius 1..8 and height 1..4.");
			}
			return MainThread.call(server, config.callTimeoutMs, () -> {
				if (ServerHolder.get() != server || server.isDedicatedServer() || !server.isPublished()) {
					throw RpcException.unavailable("The host must first open this integrated world to LAN.");
				}
				var level = Levels.resolve(server, c.optString("dimension", null));
				var center = EditJob.position(new RpcContext("center", c.getObject("center")));
				return scan(level, center, radius, height, c.optBool("surfaceOnly", false));
			});
		});
	}

	public static JsonObject scan(ServerLevel level, BlockPos center, int radius, int height) throws RpcException {
		return scan(level, center, radius, height, false);
	}

	public static JsonObject scan(ServerLevel level, BlockPos center, int radius, int height, boolean surfaceOnly) throws RpcException {
		if (!level.getServer().isSameThread()) throw RpcException.unavailable("Run scans on the server thread.");
		if (!level.isInWorldBounds(center)) throw RpcException.badRequest("Outside level.");
		BlockPos min = center.offset(-radius, -height, -radius);
		BlockPos max = center.offset(radius, height, radius);
		JsonArray blocks = new JsonArray();
		int loaded = 0, unloaded = 0, nonAir = 0;
		int width = radius * 2 + 1;
		JsonObject[] tops = surfaceOnly ? new JsonObject[width * width] : null;
		JsonObject materials = new JsonObject();
		for (var p : BlockPos.betweenClosed(min, max)) {
			EditJob.allow(level, p);
			if (!level.isInWorldBounds(p) || !level.getWorldBorder().isWithinBounds(p)) {
				throw RpcException.badRequest("Scan crosses world bounds.");
			}
			if (!level.hasChunkAt(p)) {
				unloaded++;
				continue;
			}
			loaded++;
			var state = level.getBlockState(p);
			if (state.isAir()) continue;
			nonAir++;
			String id = Levels.blockId(state);
			materials.addProperty(id, materials.has(id) ? materials.get(id).getAsInt() + 1 : 1);
			int column = p.getX() - min.getX() + width * (p.getZ() - min.getZ());
			if (surfaceOnly && tops[column] != null && tops[column].get("y").getAsInt() >= p.getY()) continue;
			var block = xyz(p.getX(), p.getY(), p.getZ());
			block.addProperty("state", Levels.blockState(state));
			block.addProperty("light", level.getMaxLocalRawBrightness(p));
			block.addProperty("skyVisible", level.canSeeSky(p));
			if (surfaceOnly) tops[column] = block;
			else blocks.add(block);
		}
		if (surfaceOnly) {
			for (var top : tops) if (top != null) blocks.add(top);
		}
		AABB box = AABB.encapsulatingFullBlocks(min, max);
		JsonArray entities = new JsonArray();
		long players = level.players().stream().filter(p -> box.contains(p.position()) && !p.isRemoved()).count();
		var found = new ArrayList<Entity>();
		level.getEntities(EntityTypeTest.forClass(Entity.class), box,
				e -> box.contains(e.position()) && !e.isRemoved(), found, 65);
		boolean truncated = found.size() > 64;
		for (var e : found) {
			if (entities.size() >= 64) break;
			var entity = xyz(e.getX(), e.getY(), e.getZ());
			entity.addProperty("type", BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString());
			entities.add(entity);
		}
		JsonObject result = new JsonObject();
		result.addProperty("dimension", Levels.dimensionId(level));
		result.add("center", xyz(center.getX(), center.getY(), center.getZ()));
		result.addProperty("radius", radius);
		result.addProperty("height", height);
		result.addProperty("loaded", loaded);
		result.addProperty("unloaded", unloaded);
		result.addProperty("gameTick", level.getGameTime());
		result.addProperty("surfaceOnly", surfaceOnly);
		result.addProperty("nonAir", nonAir);
		result.add("materials", materials);
		result.add("blocks", blocks);
		result.add("entities", entities);
		result.addProperty("players", players);
		result.addProperty("truncated", truncated);
		return result;
	}

	private static JsonObject xyz(double x, double y, double z) {
		JsonObject o = new JsonObject();
		o.addProperty("x", x);
		o.addProperty("y", y);
		o.addProperty("z", z);
		return o;
	}
}
*/
//?}
