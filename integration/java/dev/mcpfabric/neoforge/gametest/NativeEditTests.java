package dev.mcpfabric.neoforge.gametest;

import com.google.gson.JsonObject;
import dev.mcpfabric.McpFabric;
import dev.mcpfabric.ServerHolder;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.handlers.edit.NativeWorld;
import dev.mcpfabric.handlers.edit.LanScan;
import dev.mcpfabric.handlers.edit.NativeWorld.Cell;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.entity.ChestBlockEntity;
import net.minecraft.world.level.block.entity.SignBlockEntity;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

@GameTestHolder("mcpfabric_test")
@PrefixGameTestTemplate(false)
public final class NativeEditTests {
	private static final String DIAL = "mcpfabric_test:dial[setting=6]";
	private static final String FENCE = "minecraft:oak_fence[east=true,south=true]";

	@GameTest(template = "blank")
	public static void perceptionSample(GameTestHelper h) throws RpcException {
		var level = h.getLevel();
		BlockPos p = h.absolutePos(new BlockPos(3, 4, 3));
		NativeWorld world = new NativeWorld(level);
		world.write(p, world.parse(p, DIAL, "{Value:97}"), "raw");
		var sample = LanScan.scan(level, p, 1, 1);
		h.assertTrue(sample.get("loaded").getAsInt() == 27 && sample.get("unloaded").getAsInt() == 0, "Cell coverage");
		var blocks = sample.getAsJsonArray("blocks");
		h.assertTrue(blocks.size() == 1, "Unexpected non-air count");
		var block = blocks.get(0).getAsJsonObject();
		h.assertTrue(block.get("state").getAsString().equals(DIAL) && block.has("light") && block.has("skyVisible")
				&& !block.has("nbt"), "Scan state and lighting");
		world.write(p.above(), world.parse(p.above(), DIAL, "{Value:99}"), "raw");
		var tops = LanScan.scan(level, p, 1, 1, true);
		h.assertTrue(tops.get("nonAir").getAsInt() == 2 && tops.getAsJsonArray("blocks").size() == 1
				&& tops.getAsJsonArray("blocks").get(0).getAsJsonObject().get("y").getAsInt() == p.getY() + 1
				&& tops.getAsJsonObject("materials").get(DIAL.split("\\[")[0]).getAsInt() == 2, "Column tops and full counts");
		h.succeed();
	}

	@GameTest(template = "blank")
	public static void complexStates(GameTestHelper h) throws RpcException {
		NativeWorld world = new NativeWorld(h.getLevel());
		BlockPos start = h.absolutePos(new BlockPos(2, 4, 2));
		String[] states = {
				"minecraft:oak_stairs[facing=east,half=top,shape=inner_right,waterlogged=true]",
				FENCE,
				"minecraft:cobblestone_wall[north=tall,west=low,up=false]",
				"minecraft:rail[shape=ascending_south]",
				"minecraft:iron_door[half=upper,hinge=right,open=true,facing=south]",
				"minecraft:oak_trapdoor[facing=west,open=true,waterlogged=true,half=top]",
				"minecraft:sand"
		};
		Cell[] expected = new Cell[states.length];
		for (int i = 0; i < states.length; i++) {
			BlockPos p = start.east(i);
			expected[i] = world.parse(p, states[i], null);
			world.write(p, expected[i], "raw");
			h.assertTrue(world.read(p).equals(expected[i]), "Immediate readback " + states[i]);
		}
		h.runAfterDelay(30, () -> {
			for (int i = 0; i < states.length; i++) {
				h.assertTrue(h.getLevel().getBlockState(start.east(i)) == expected[i].state(), "Tick 30 " + states[i]);
			}
			h.succeed();
		});
	}

	@GameTest(template = "blank")
	public static void registryAndBlockEntities(GameTestHelper h) throws Exception {
		NativeWorld world = new NativeWorld(h.getLevel());
		BlockPos p = h.absolutePos(new BlockPos(2, 4, 2));
		var entry = world.registry("mcpfabric_test:dial", 0, 1).getAsJsonArray("entries").get(0).getAsJsonObject();
		h.assertTrue(entry.getAsJsonObject("properties").getAsJsonArray("setting").size() == 6, "Mod values");
		Cell dial = world.parse(p, DIAL, "{Value:73}");
		world.write(p, dial, "normal");
		h.assertTrue(world.read(p).equals(dial) && ((EditFixture.DialData) h.getLevel().getBlockEntity(p)).value == 73,
				"Mod block and data");
		Cell chest = world.parse(p, "minecraft:chest[facing=north]", "{Items:[{Slot:0b,id:\"minecraft:diamond\",count:3}]}");
		world.write(p, chest, "minimal");
		h.assertTrue(world.read(p).equals(chest), "Chest round trip");
		BlockPos dest = p.east(3);
		Cell copy = world.transform(dest, chest, Rotation.CLOCKWISE_90, Mirror.NONE);
		world.write(dest, copy, "raw");
		ChestBlockEntity inventory = (ChestBlockEntity) h.getLevel().getBlockEntity(dest);
		h.assertTrue(inventory.getItem(0).is(Items.DIAMOND) && inventory.getItem(0).getCount() == 3,
				"Transformed inventory");
		h.assertTrue(NativeWorld.format(copy.state()).contains("facing=east") && world.read(dest).equals(copy),
				"Transformed facing and coordinates");
		Cell sign = world.parse(p, "minecraft:oak_sign", "{front_text:{messages:['\"test\"','\"\"','\"\"','\"\"']}}");
		world.write(p, sign, "raw");
		SignBlockEntity board = (SignBlockEntity) h.getLevel().getBlockEntity(p);
		h.assertTrue(world.read(p).equals(sign) && board.getFrontText().getMessage(0, false).getString().equals("test"),
				"Sign text");
		for (String invalid : new String[] { "minecraft:chest[facing=up]", "mcpfabric_test:dial[setting=8]", DIAL }) {
			try {
				world.parse(p, invalid, invalid.equals(DIAL) ? "{id:\"minecraft:chest\"}" : null);
				h.fail("Expected validation error for " + invalid);
			} catch (RpcException expected) {
				h.assertTrue(world.read(p).equals(sign), "Validation changed the world");
			}
		}
		h.succeed();
	}

	@GameTest(template = "blank")
	public static void explicitTicks(GameTestHelper h) throws RpcException {
		var level = h.getLevel();
		NativeWorld world = new NativeWorld(level);
		BlockPos p = h.absolutePos(new BlockPos(4, 3, 4));
		Cell wet = world.parse(p, "minecraft:oak_slab[type=top,waterlogged=true]", null);
		JsonObject options = new JsonObject();
		options.addProperty("blockTick", 50);
		options.addProperty("fluidTick", 60);
		world.write(p, wet, "raw", options);
		h.assertTrue(level.getBlockTicks().hasScheduledTick(p, wet.state().getBlock()), "Missing block tick");
		h.assertTrue(level.getFluidTicks().hasScheduledTick(p, wet.state().getFluidState().getType()), "Missing fluid tick");
		h.succeed();
	}

	@GameTest(template = "blank", timeoutTicks = 500)
	public static void chunkReload(GameTestHelper h) throws Exception {
		// A temporary ticket outside the test structures. Confirm a different chunk object is loaded.
		var level = h.getLevel();
		BlockPos p = new BlockPos(8194, 128, 8194);
		var original = level.getChunkAt(p);
		NativeWorld world = new NativeWorld(level);
		Cell fence = world.parse(p, FENCE, null);
		Cell dial = world.parse(p.east(), DIAL, "{Value:97}");
		world.write(p, fence, "raw");
		world.write(p.east(), dial, "raw");
		h.runAfterDelay(100, () -> {
			h.assertFalse(level.hasChunkAt(p), "Temporary chunk still loaded");
			h.assertTrue(original != level.getChunkAt(p), "Chunk was reused");
			try {
				h.assertTrue(world.read(p).equals(fence), "Fence state after chunk reload");
				h.assertTrue(world.read(p.east()).equals(dial), "Mod data after chunk reload");
			} catch (RpcException e) {
				h.fail(e.getMessage());
			}
			h.succeed();
		});
	}

	@GameTest(template = "blank", timeoutTicks = 10000000)
	public static void serverLifecycle(GameTestHelper h) {
		h.assertTrue(ServerHolder.get() == h.getLevel().getServer(), "Missing server bridge");
		h.assertTrue(ServerHolder.get().isSameThread(), "Unexpected thread");
		if (!Boolean.getBoolean("mcpfabric.test.waitForRpc")) {
			h.succeed();
			return;
		}
		McpFabric.LOGGER.info("Enhanced RPC test area {}", h.absolutePos(new BlockPos(2, 4, 2)));
		waitForRpc(h, System.nanoTime() + TimeUnit.MINUTES.toNanos(5));
	}

	private static void waitForRpc(GameTestHelper h, long until) {
		if (System.nanoTime() >= until || Files.exists(Path.of("release-rpc"))) h.succeed();
		else h.runAfterDelay(50, () -> waitForRpc(h, until));
	}
}
