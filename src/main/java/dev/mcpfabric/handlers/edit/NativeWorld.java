//? if <1.21.2 {
/*package dev.mcpfabric.handlers.edit;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.handlers.support.Levels;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.TagParser;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.Clearable;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.chunk.LevelChunk;

// Game-thread only. Positions belong to one ServerLevel. Permissions and transaction history
// live in the caller, including when restoring a previously snapshotted block entity.
public final class NativeWorld {
	public record Cell(BlockState state, String nbt) {}

	private final ServerLevel level;

	// A region fill uses the same specification at every position. Block states are immutable,
	// but block entities always need a fresh load at their own coordinates.
	private String lastSpec;
	private BlockState lastState;

	public NativeWorld(ServerLevel level) {
		this.level = level;
	}

	private void checkThread() {
		if (!level.getServer().isSameThread()) throw new IllegalStateException("Native edit off server thread.");
	}

	private void check(BlockPos pos) throws RpcException {
		checkThread();
		if (!level.isInWorldBounds(pos) || !level.getWorldBorder().isWithinBounds(pos)) {
			throw RpcException.badRequest("Outside level bounds or world border.");
		}
		if (!level.hasChunkAt(pos)) throw RpcException.notFound("Chunk is not loaded.");
	}

	public static String format(BlockState state) {
		return Levels.blockState(state);
	}

	private static <T extends Comparable<T>> JsonArray values(Property<T> property) {
		JsonArray out = new JsonArray();
		for (T value : property.getPossibleValues()) out.add(property.getName(value));
		return out;
	}

	public JsonObject registry(String query, int offset, int limit) throws RpcException {
		checkThread();
		if (query == null) query = "";
		if (query.length() > 256 || offset < 0 || limit < 1 || limit > 64) {
			throw RpcException.badRequest("Expected a query up to 256 characters, offset >= 0 and limit 1..64.");
		}
		int total = 0;
		JsonArray entries = new JsonArray();
		for (Block block : BuiltInRegistries.BLOCK) {
			String id = BuiltInRegistries.BLOCK.getKey(block).toString();
			if (!id.contains(query)) continue;
			if (total++ < offset || entries.size() >= limit) continue;
			JsonObject entry = new JsonObject();
			entry.addProperty("id", id);
			entry.addProperty("defaultState", format(block.defaultBlockState()));
			entry.addProperty("blockEntity", block.defaultBlockState().hasBlockEntity());
			JsonObject properties = new JsonObject();
			for (var p : block.getStateDefinition().getProperties()) properties.add(p.getName(), values(p));
			entry.add("properties", properties);
			entries.add(entry);
		}
		JsonObject result = new JsonObject();
		result.add("entries", entries);
		result.addProperty("total", total);
		result.addProperty("offset", offset);
		return result;
	}

	public Cell read(BlockPos pos) throws RpcException {
		check(pos);
		BlockState state = level.getBlockState(pos);
		if (!state.hasBlockEntity()) return new Cell(state, null);
		BlockEntity entity = level.getBlockEntity(pos);
		if (entity == null) throw RpcException.unavailable("Missing block entity, cannot snapshot safely.");
		return new Cell(state, encode(entity.saveWithFullMetadata(level.registryAccess())));
	}

	private static String encode(CompoundTag tag) throws RpcException {
		String text = tag.toString();
		EditPolicy.checkSnbt(text);
		return text;
	}

	public Cell parse(BlockPos pos, String text, String nbt) throws RpcException {
		check(pos);
		if (text == null || text.isBlank() || text.length() > 2048) throw RpcException.badRequest("Invalid state length.");
		if (text.equals(lastSpec)) return validate(pos, lastState, nbt);
		StringReader reader = new StringReader(text);
		BlockState state;
		try {
			state = BlockStateParser.parseForBlock(level.registryAccess().lookupOrThrow(Registries.BLOCK), reader, false).blockState();
		} catch (CommandSyntaxException e) {
			throw RpcException.badRequest("Unknown block, property or property value at character " + e.getCursor() + ".");
		}
		if (reader.canRead()) throw RpcException.badRequest("Trailing state data. Supply SNBT separately.");
		lastSpec = text;
		lastState = state;
		return validate(pos, state, nbt);
	}

	public Cell transform(BlockPos dest, Cell cell, Rotation rotation, Mirror mirror) throws RpcException {
		check(dest);
		return validate(dest, cell.state().mirror(mirror).rotate(rotation), cell.nbt());
	}

	private static CompoundTag decode(BlockPos pos, String text) throws RpcException {
		EditPolicy.checkSnbt(text);
		try {
			CompoundTag tag = TagParser.parseTag(text);
			tag.putInt("x", pos.getX());
			tag.putInt("y", pos.getY());
			tag.putInt("z", pos.getZ());
			return tag;
		} catch (CommandSyntaxException e) {
			throw RpcException.badRequest("Invalid block entity SNBT.");
		}
	}

	private static BlockEntity create(BlockPos pos, BlockState state) throws RpcException {
		if (state.getBlock() instanceof EntityBlock factory) {
			BlockEntity entity = factory.newBlockEntity(pos.immutable(), state);
			if (entity != null && entity.isValidBlockState(state)) return entity;
		}
		throw RpcException.badRequest("This block cannot create a compatible block entity.");
	}

	private void load(BlockEntity entity, CompoundTag tag) throws RpcException {
		String id = BuiltInRegistries.BLOCK_ENTITY_TYPE.getKey(entity.getType()).toString();
		if (tag.contains("id") && !id.equals(tag.getString("id"))) {
			throw RpcException.badRequest("Block entity id does not match this block.");
		}
		entity.loadWithComponents(tag, level.registryAccess());
	}

	// Decode into an unregistered instance, never into a live inventory during preview.
	private Cell validate(BlockPos pos, BlockState state, String nbt) throws RpcException {
		if (!state.hasBlockEntity()) {
			if (nbt != null) throw RpcException.badRequest("This state has no block entity.");
			return new Cell(state, null);
		}
		try {
			BlockEntity entity = create(pos, state);
			CompoundTag input = nbt == null ? null : decode(pos, nbt);
			if (input != null) load(entity, input.copy());
			CompoundTag output = entity.saveWithFullMetadata(level.registryAccess());
			if (input != null) {
				for (String key : input.getAllKeys()) {
					if (!output.contains(key) || input.getTagType(key) != output.getTagType(key)) {
						throw RpcException.badRequest("Block entity discarded or changed the type of a field.");
					}
				}
				if (input.contains("Items") && !input.get("Items").equals(output.get("Items"))) {
					throw RpcException.badRequest("Inventory did not round-trip. Use canonical item data and slot order.");
				}
			}
			return new Cell(state, encode(output));
		} catch (RuntimeException ex) {
			throw RpcException.badRequest("Block entity could not load or save this data.");
		}
	}

	public static void validateOptions(String mode, JsonObject options) throws RpcException {
		EditPolicy.parse(mode, options);
	}

	public void write(BlockPos pos, Cell cell, String mode) throws RpcException {
		write(pos, cell, mode, null);
	}

	public void write(BlockPos pos, Cell cell, String mode, JsonObject options) throws RpcException {
		check(pos);
		if (level.isDebug()) throw RpcException.unavailable("Debug worlds cannot be edited.");
		EditPolicy policy = EditPolicy.parse(mode, options);
		BlockState before = level.getBlockState(pos);
		BlockState state = cell.state();
		CompoundTag tag = cell.nbt() == null ? null : decode(pos, cell.nbt());
		if (state.hasBlockEntity() != (tag != null)) throw RpcException.badRequest("Incomplete block entity data.");
		if (policy.raw()) {
			raw(pos.immutable(), before, state, tag);
		} else {
			int flags = (policy.neighbors() ? Block.UPDATE_NEIGHBORS : 0)
					| (policy.shapes() ? 0 : Block.UPDATE_KNOWN_SHAPE)
					| (policy.sync() ? Block.UPDATE_CLIENTS : 0);
			if (before != state) {
				// Like vanilla setblock, prevent a replaced container from spilling the saved items.
				if (before.hasBlockEntity() && before.getBlock() != state.getBlock()) {
					Clearable.tryClear(level.getBlockEntity(pos));
				}
				if (!level.setBlock(pos, state, flags) || level.getBlockState(pos) != state) {
					throw RpcException.unavailable("Level did not accept or retain the requested state.");
				}
			}
			if (tag != null) {
				BlockEntity entity = level.getBlockEntity(pos);
				if (entity == null) throw RpcException.unavailable("No block entity after placement.");
				load(entity, tag.copy());
				// Some loaders merge omitted keys into existing data. Never silently keep stale
				// inventory, components or custom data when a full replacement was requested.
				if (!entity.saveWithFullMetadata(level.registryAccess()).equals(tag)) {
					throw RpcException.unavailable("Block entity did not retain the validated data.");
				}
				level.blockEntityChanged(pos);
				if (policy.neighbors()) level.updateNeighbourForOutputSignal(pos, state.getBlock());
			}
		}
		if (policy.sync() && (policy.raw() || tag != null)) level.sendBlockUpdated(pos, before, state, Block.UPDATE_CLIENTS);
		if (policy.relight()) level.getLightEngine().checkBlock(pos.immutable());
		if (policy.blockTick() > 0) level.scheduleTick(pos, state.getBlock(), policy.blockTick());
		var fluid = state.getFluidState();
		if (policy.fluidTick() > 0 && !fluid.isEmpty()) level.scheduleTick(pos, fluid.getType(), policy.fluidTick());
	}

	// Section mutation skips LevelChunk's onRemove/onPlace and Level's neighbor propagation.
	// Repair the bookkeeping normally performed by those paths before returning to the tick loop.
	private void raw(BlockPos pos, BlockState before, BlockState state, CompoundTag tag) throws RpcException {
		BlockEntity replacement = null;
		if (tag != null) {
			replacement = create(pos, state);
			load(replacement, tag);
		}
		LevelChunk chunk = level.getChunkAt(pos);
		if (before.hasBlockEntity()) chunk.removeBlockEntity(pos);
		if (before != state) {
			int x = pos.getX() & 15, y = pos.getY(), z = pos.getZ() & 15;
			var section = chunk.getSection(chunk.getSectionIndex(y));
			boolean empty = section.hasOnlyAir();
			section.setBlockState(x, y & 15, z, state);
			for (var entry : chunk.getHeightmaps()) entry.getValue().update(x, y, z, state);
			if (empty != section.hasOnlyAir()) level.getLightEngine().updateSectionStatus(SectionPos.of(pos), !empty);
			chunk.getSkyLightSources().update(chunk, x, y, z);
			level.getLightEngine().checkBlock(pos);
			level.onBlockStateChange(pos, before, state);
		}
		if (replacement != null) chunk.addAndRegisterBlockEntity(replacement);
		chunk.setUnsaved(true);
	}
}
*/
//?}
