//? if <1.21.2 {
/*package dev.mcpfabric.handlers.edit;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import dev.mcpfabric.McpFabric;
import dev.mcpfabric.bridge.RpcContext;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.handlers.edit.NativeWorld.Cell;
import dev.mcpfabric.handlers.support.Gates;
import dev.mcpfabric.handlers.support.Levels;
import net.minecraft.core.BlockPos;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;

import java.util.Locale;
import java.util.Set;
import java.util.UUID;

final class EditJob implements EditJournal.Access<BlockPos, Cell> {
	final String id = UUID.randomUUID().toString();
	final EditJournal<BlockPos, Cell> log = new EditJournal<>(this);
	final ServerLevel level;
	final NativeWorld world;
	final String mode;
	final JsonObject options;
	final boolean snapshot;
	final int size, limit;
	boolean throttled;
	private int nbtChars;
	private BlockPos min, max;
	private Plan plan;

	private interface Plan {
		void visit(int i) throws RpcException;
	}

	EditJob(MinecraftServer server, RpcContext c, EditJob source) throws RpcException {
		level = Levels.resolve(server, c.optString("dimension", source == null ? null : Levels.dimensionId(source.level)));
		world = new NativeWorld(level);
		mode = c.optString("mode", "minimal");
		options = c.optObject("options");
		NativeWorld.validateOptions(mode, options);
		limit = Math.min(McpFabric.config().maxEditBlocks, 262144);
		if ((c.has("blocks") ? 1 : 0) + (c.has("region") ? 1 : 0) + (source == null ? 0 : 1) != 1) {
			throw RpcException.badRequest("Choose blocks, region or snapshotId.");
		}
		if (source != null) {
			if (!source.snapshot || !source.log.phase.equals("preview") || source.level != level) {
				throw RpcException.badRequest("Expected a ready snapshot of this dimension.");
			}
			size = source.log.entries.size();
			snapshot = false;
			plan = i -> {
				var e = source.log.entries.get(i);
				put(e.key, read(e.key), e.before);
			};
		} else if (c.has("blocks")) {
			JsonArray blocks = c.params().getAsJsonArray("blocks");
			size = blocks.size();
			snapshot = false;
			plan = i -> {
				var item = new RpcContext("block", blocks.get(i).getAsJsonObject());
				BlockPos pos = position(item);
				if (log.contains(pos)) throw RpcException.badRequest("Duplicate position.");
				put(pos, read(pos), parse(pos, item));
			};
		} else {
			var region = new Region(new RpcContext("region", c.getObject("region")));
			snapshot = region.op.equals("snapshot");
			size = region.volume;
			plan = region;
		}
		if (size < 1 || size > limit) throw RpcException.badRequest("Invalid edit size or exceeds maxEditBlocks.");
	}

	static BlockPos position(RpcContext c) throws RpcException {
		return new BlockPos(c.getInt("x"), c.getInt("y"), c.getInt("z"));
	}

	static void allow(ServerLevel level, BlockPos pos) throws RpcException {
		EditPermission.position(McpFabric.config(), Levels.dimensionId(level), pos.getX(), pos.getY(), pos.getZ());
	}

	@Override
	public Cell read(BlockPos p) throws RpcException {
		allow(level, p);
		return world.read(p);
	}

	@Override
	public void write(BlockPos p, Cell value, boolean restoring) throws RpcException {
		EditPermission.require(McpFabric.config(), true);
		allow(level, p);
		if (value.nbt() != null) Gates.commands();
		world.write(p, value, restoring ? "raw" : mode, restoring ? null : options);
	}

	private Cell parse(BlockPos pos, RpcContext c) throws RpcException {
		if (c.has("nbt")) Gates.commands();
		return world.parse(pos, c.getString("state"), c.optString("nbt", null));
	}

	private void put(BlockPos p, Cell before, Cell target) throws RpcException {
		if (!snapshot && (before.nbt() != null || target.nbt() != null)) Gates.commands();
		nbtChars += length(before) + length(target);
		if (nbtChars > 4_194_304) throw RpcException.badRequest("Snapshot SNBT budget exceeded.");
		if (log.entries.size() >= limit && !log.contains(p)) throw RpcException.badRequest("Too many affected cells.");
		if (min == null) {
			min = max = p;
		} else {
			min = new BlockPos(Math.min(min.getX(), p.getX()), Math.min(min.getY(), p.getY()), Math.min(min.getZ(), p.getZ()));
			max = new BlockPos(Math.max(max.getX(), p.getX()), Math.max(max.getY(), p.getY()), Math.max(max.getZ(), p.getZ()));
		}
		log.put(p, before, target);
	}

	private static int length(Cell cell) {
		return cell.nbt() == null ? 0 : cell.nbt().length();
	}

	private final class Region implements Plan {
		final RpcContext r;
		final String op;
		final BlockPos start, destination;
		final Rotation rotation;
		final Mirror mirror;
		final int dx, dz, volume;

		Region(RpcContext r) throws RpcException {
			this.r = r;
			op = r.getString("operation");
			if (!Set.of("fill", "replace", "copy", "move", "delete", "snapshot").contains(op)) {
				throw RpcException.badRequest("Unknown region operation.");
			}
			BlockPos a = corner("from"), b = corner("to");
			start = new BlockPos(Math.min(a.getX(), b.getX()), Math.min(a.getY(), b.getY()), Math.min(a.getZ(), b.getZ()));
			dx = span(a.getX(), b.getX());
			dz = span(a.getZ(), b.getZ());
			long total = (long) dx * dz * span(a.getY(), b.getY());
			if (total > limit) throw RpcException.badRequest("Region exceeds maxEditBlocks.");
			volume = (int) total;
			destination = op.equals("copy") || op.equals("move") ? corner("destination") : null;
			rotation = switch (r.optInt("rotation", 0)) {
				case 0 -> Rotation.NONE;
				case 90 -> Rotation.CLOCKWISE_90;
				case 180 -> Rotation.CLOCKWISE_180;
				case 270 -> Rotation.COUNTERCLOCKWISE_90;
				default -> throw RpcException.badRequest("Invalid rotation.");
			};
			mirror = Mirror.valueOf(r.optString("mirror", "none").toUpperCase(Locale.ROOT));
		}

		private int span(int a, int b) throws RpcException {
			long length = Math.abs((long) a - b) + 1;
			if (length > limit) throw RpcException.badRequest("Region span exceeds maxEditBlocks.");
			return (int) length;
		}

		private BlockPos corner(String key) throws RpcException {
			var p = position(new RpcContext(key, r.getObject(key)));
			allow(level, p);
			if (!level.isInWorldBounds(p)) throw RpcException.badRequest("Outside level.");
			return p;
		}

		private BlockPos transform(int x, int y, int z) {
			if (mirror == Mirror.LEFT_RIGHT) z = dz - 1 - z;
			if (mirror == Mirror.FRONT_BACK) x = dx - 1 - x;
			return switch (rotation) {
				case NONE -> destination.offset(x, y, z);
				case CLOCKWISE_90 -> destination.offset(dz - 1 - z, y, x);
				case CLOCKWISE_180 -> destination.offset(dx - 1 - x, y, dz - 1 - z);
				case COUNTERCLOCKWISE_90 -> destination.offset(z, y, dx - 1 - x);
			};
		}

		@Override
		public void visit(int i) throws RpcException {
			int x = i % dx, z = i / dx % dz, y = i / dx / dz;
			BlockPos p = start.offset(x, y, z);
			Cell before = read(p);
			Cell air = new Cell(Blocks.AIR.defaultBlockState(), null);
			switch (op) {
				case "copy", "move" -> {
					if (before.nbt() != null) Gates.commands();
					// Every destination wins over a source deletion, including overlapping moves.
					if (op.equals("move") && !log.contains(p)) put(p, before, air);
					BlockPos dst = transform(x, y, z);
					put(dst, read(dst), world.transform(dst, before, rotation, mirror));
				}
				case "snapshot" -> put(p, before, before);
				case "delete" -> put(p, before, air);
				case "fill" -> put(p, before, parse(p, r));
				case "replace" -> {
					String filter = r.getString("filter");
					var state = world.parse(p, filter, null).state();
					if (filter.contains("[") ? state == before.state() : state.getBlock() == before.state().getBlock()) {
						put(p, before, parse(p, r));
					}
				}
			}
		}
	}

	void step() {
		if (!log.phase.equals("planning")) {
			log.step();
			return;
		}
		try {
			plan.visit(log.processed++);
			if (log.processed == size) {
				plan = null;
				log.phase = "preview";
			}
		} catch (RpcException e) {
			plan = null;
			log.abort(e.code() + ": " + e.getMessage());
		} catch (RuntimeException e) {
			plan = null;
			log.abort("invalid_block_or_world_data");
		}
	}

	private static JsonObject coordinates(BlockPos pos) {
		JsonObject result = new JsonObject();
		result.addProperty("x", pos.getX());
		result.addProperty("y", pos.getY());
		result.addProperty("z", pos.getZ());
		return result;
	}

	static JsonObject describe(BlockPos pos, Cell cell) {
		JsonObject result = coordinates(pos);
		result.addProperty("state", NativeWorld.format(cell.state()));
		if (cell.nbt() != null) result.addProperty("nbt", cell.nbt());
		return result;
	}

	JsonObject status(int offset, int count) throws RpcException {
		if (offset < 0 || count < 1 || count > 128) throw RpcException.badRequest("Invalid page.");
		JsonObject result = new JsonObject();
		result.addProperty("id", id);
		result.addProperty("mode", mode);
		if (options != null) result.add("options", options);
		result.addProperty("averageMspt", level.getServer().getAverageTickTimeNanos() / 1000000.0);
		result.addProperty("tick", level.getServer().getTickCount());
		result.addProperty("dimension", Levels.dimensionId(level));
		result.addProperty("phase", log.phase);
		result.addProperty("paused", log.paused);
		result.addProperty("throttled", throttled);
		result.addProperty("snapshot", snapshot);
		result.addProperty("processed", log.busy() ? log.processed : log.entries.size());
		result.addProperty("total", log.phase.equals("planning") ? size : log.entries.size());
		result.addProperty("changed", log.changed);
		result.addProperty("conflicts", log.conflicts);
		result.addProperty("rollbackSkipped", log.rollbackSkipped);
		result.addProperty("rolledBack", log.rolledBack);
		if (log.conflictPhase != null) result.addProperty("conflictPhase", log.conflictPhase);
		if (min != null && plan == null) {
			JsonObject bounds = new JsonObject();
			bounds.add("from", coordinates(min));
			bounds.add("to", coordinates(max));
			result.add("bounds", bounds);
		}
		result.addProperty("mismatches", log.mismatches);
		if (log.error != null) result.addProperty("error", log.error);
		JsonArray samples = new JsonArray();
		log.samples.forEach((p, v) -> {
			JsonObject sample = describe(p, v);
			Cell expected = log.expectedSamples.get(p);
			sample.addProperty("expectedState", NativeWorld.format(expected.state()));
			sample.addProperty("nbtMismatch", !java.util.Objects.equals(v.nbt(), expected.nbt()));
			samples.add(sample);
		});
		result.add("samples", samples);
		JsonArray blocks = new JsonArray();
		int chars = 0;
		for (int i = offset; i < log.entries.size() && blocks.size() < count && chars < 262144; i++) {
			var e = log.entries.get(i);
			var block = describe(e.key, e.target);
			block.add("before", describe(e.key, e.before));
			chars += length(e.before) + length(e.target);
			blocks.add(block);
		}
		result.add("blocks", blocks);
		return result;
	}
}
*/
//?}
