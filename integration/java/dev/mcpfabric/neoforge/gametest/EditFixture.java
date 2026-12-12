package dev.mcpfabric.neoforge.gametest;

import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.entity.BlockEntityType;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.StateDefinition;
import net.minecraft.world.level.block.state.properties.IntegerProperty;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.registries.RegisterEvent;

/** An actual registered mod block, with an integer state property and persistent block entity data. */
@Mod("mcpfabric_test")
public final class EditFixture {
	private static final ResourceLocation ID = ResourceLocation.fromNamespaceAndPath("mcpfabric_test", "dial");
	private static final IntegerProperty SETTING = IntegerProperty.create("setting", 1, 6);
	private static Block block;
	private static BlockEntityType<DialData> type;

	public EditFixture(IEventBus bus) {
		bus.addListener(EditFixture::register);
	}

	private static void register(RegisterEvent event) {
		event.register(Registries.BLOCK, ID, () -> block = new Dial());
		event.register(Registries.BLOCK_ENTITY_TYPE, ID, () ->
				type = BlockEntityType.Builder.of(DialData::new, block).build(null));
	}

	private static final class Dial extends Block implements EntityBlock {
		Dial() {
			super(Properties.of());
		}

		@Override
		protected void createBlockStateDefinition(StateDefinition.Builder<Block, BlockState> builder) {
			builder.add(SETTING);
		}

		@Override
		public BlockEntity newBlockEntity(BlockPos pos, BlockState state) {
			return new DialData(pos, state);
		}
	}

	static final class DialData extends BlockEntity {
		int value;

		DialData(BlockPos pos, BlockState state) {
			super(type, pos, state);
		}

		@Override
		protected void loadAdditional(CompoundTag tag, HolderLookup.Provider registries) {
			super.loadAdditional(tag, registries);
			value = tag.getInt("Value");
		}

		@Override
		protected void saveAdditional(CompoundTag tag, HolderLookup.Provider registries) {
			super.saveAdditional(tag, registries);
			tag.putInt("Value", value);
		}
	}
}
