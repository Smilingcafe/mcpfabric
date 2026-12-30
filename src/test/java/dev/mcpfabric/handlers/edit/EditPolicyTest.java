package dev.mcpfabric.handlers.edit;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.mcpfabric.bridge.RpcException;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class EditPolicyTest {
	private static JsonObject options(String json) {
		return JsonParser.parseString(json).getAsJsonObject();
	}

	@Test
	void defaultsPreserveClientSyncAndOnlyNormalPropagates() throws RpcException {
		assertEquals(new EditPolicy(false, true, true, true, false, 0, 0), EditPolicy.parse("normal", null));
		assertEquals(new EditPolicy(false, false, false, true, false, 0, 0), EditPolicy.parse("minimal", null));
		assertEquals(new EditPolicy(true, false, false, true, false, 0, 0), EditPolicy.parse("raw", null));
	}

	@Test
	void individualFlagsAndTickBounds() throws RpcException {
		assertEquals(new EditPolicy(false, false, true, false, true, 1, 120_000), EditPolicy.parse("minimal",
				options("""
					{"shapes":true,"sync":false,"relight":true,"blockTick":1,"fluidTick":120000}
					""")));
		for (String value : List.of("-1", "0", "120001", "4294967297", "2.5", "null", "true", "\"1\"")) {
			assertThrows(RpcException.class, () -> EditPolicy.parse("normal", options("{\"blockTick\":" + value + "}")));
		}
	}

	@Test
	void invalidOrContradictoryPoliciesAreRefused() {
		assertThrows(RpcException.class, () -> EditPolicy.parse("", null));
		for (String json : List.of("{\"neighbors\":true}", "{\"shapes\":true}", "{\"sync\":\"true\"}", "{\"flags\":1}")) {
			assertThrows(RpcException.class, () -> EditPolicy.parse("raw", options(json)));
		}
	}

	@Test
	void snbtGuardCountsNestingAndModifiedUtfBytesOutsideEscapes() {
		assertDoesNotThrow(() -> EditPolicy.checkSnbt("{Lore:['" + "{".repeat(100) + "\\'']}"));
		assertDoesNotThrow(() -> EditPolicy.checkSnbt("{value:\"" + "字".repeat(21845) + "\"}"));
		for (String text : List.of("[", "}", "{value:\"open}", "{value:\"" + "字".repeat(21846) + "\"}",
				"[".repeat(65) + "]".repeat(65), "x".repeat(262145))) {
			assertThrows(RpcException.class, () -> EditPolicy.checkSnbt(text));
		}
	}
}
