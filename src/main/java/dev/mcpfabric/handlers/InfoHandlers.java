package dev.mcpfabric.handlers;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import dev.mcpfabric.McpFabric;
import dev.mcpfabric.ServerHolder;
import dev.mcpfabric.bridge.RpcRouter;
import dev.mcpfabric.bridge.ReadAccess;
import dev.mcpfabric.handlers.support.Takeover;
import net.minecraft.server.MinecraftServer;

/** Status / capability discovery handlers. */
public final class InfoHandlers {
	private InfoHandlers() {}

	public static void register(RpcRouter router) {
		router.register("info.status", ctx -> {
			boolean client = McpFabric.platform().isClient();
			MinecraftServer server = ServerHolder.get();
			boolean serverPresent = server != null;

			JsonObject o = new JsonObject();
			o.addProperty("mod", "mcpfabric");
			o.addProperty("modVersion", McpFabric.platform().modVersion());
			o.addProperty("minecraftVersion", McpFabric.platform().minecraftVersion());
			o.addProperty("loader", McpFabric.platform().loader());
			o.addProperty("side", client ? "client" : "dedicated_server");
			// The player paused the AI (client only): actions are refused until they resume it.
			o.addProperty("aiPaused", Takeover.paused());
			// Groups whose calls wait for the player's approval; a refused one is not to be retried.
			JsonArray approval = new JsonArray();
			McpFabric.config().requireApproval.forEach(approval::add);
			o.add("requireApproval", approval);
			o.addProperty("serverPresent", serverPresent);
			o.addProperty("integratedServer", client && serverPresent);
			// Benign off-thread read (a single int) — intentionally NOT scheduled onto the game thread
			// so get_status stays responsive even when the server thread is busy/stalled.
			o.addProperty("playerCount", serverPresent ? server.getPlayerCount() : 0);
			o.add("capabilities", capabilities(client, serverPresent));
			var methods = router.methodNames();
			if (McpFabric.config().editorOnly) methods.asList().removeIf(m -> !ReadAccess.editorMethod(m.getAsString()));
			o.addProperty("editorOnly", McpFabric.config().editorOnly);
			o.add("methods", methods);
			return o;
		});

		router.register("info.capabilities", ctx -> {
			boolean client = McpFabric.platform().isClient();
			boolean serverPresent = ServerHolder.isPresent();

			JsonObject groups = new JsonObject();
			groups.addProperty("info", true);
			groups.addProperty("lan_perception", lan());
			groups.addProperty("camera", camera(client));
			groups.addProperty("native_edit_read", edit(serverPresent));
			groups.addProperty("native_edit", edit(serverPresent) && McpFabric.config().enableWorldWrite);
			groups.addProperty("world_read", serverPresent);
			groups.addProperty("world_write", serverPresent && McpFabric.config().enableWorldWrite);
			groups.addProperty("entities", serverPresent);
			groups.addProperty("players_admin", serverPresent && McpFabric.config().enableCommands);
			groups.addProperty("command", serverPresent && McpFabric.config().enableCommands);
			groups.addProperty("player_local", client);
			groups.addProperty("control", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("interact", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("inventory", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("chat", true);
			groups.addProperty("vision", client && McpFabric.config().enableVision);
			groups.addProperty("navigation", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("perception", client && McpFabric.config().enableVision);
			groups.addProperty("containers", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("recipes", client);
			groups.addProperty("crafting", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("session", client && McpFabric.config().enablePlayerControl);
			groups.addProperty("ui", client && McpFabric.config().enablePlayerControl && McpFabric.config().enableUiControl);
			groups.addProperty("ui_menus", client && McpFabric.config().enablePlayerControl && McpFabric.config().enableUiControl
					&& McpFabric.config().enableMenuUiControl);
			groups.addProperty("supervised", McpFabric.config().enableSupervisedControl);
			groups.addProperty("events", true);
			groups.addProperty("devtools", McpFabric.config().enableDevTools);

			JsonObject o = new JsonObject();
			if (McpFabric.config().editorOnly) {
				for (String key : groups.keySet()) {
					if (!key.equals("info") && !key.equals("lan_perception") && !key.startsWith("native_edit")) {
						groups.addProperty(key, false);
					}
				}
			}
			o.add("groups", groups);
			return o;
		});
	}

	private static boolean lan() {
		var c = McpFabric.config();
		return c.requireAuth && c.enableLanPerception && c.enableVision && McpFabric.lanPublished();
	}

	private static boolean camera(boolean client) {
		var c = McpFabric.config();
		return client && !c.editorOnly && c.requireAuth && c.enableVision && c.agentPlayerUuid != null && !c.agentPlayerUuid.isBlank()
				&& McpFabric.platform().minecraftVersion().equals("1.21.1");
	}

	private static boolean edit(boolean serverPresent) {
		var c = McpFabric.config();
		return serverPresent && c.requireAuth && c.enableNativeEdit && c.enableVision && McpFabric.router().has("edit.plan");
	}

	private static JsonArray capabilities(boolean client, boolean serverPresent) {
		JsonArray a = new JsonArray();
		a.add("info");
		if (lan()) a.add("lan_perception");
		if (camera(client)) a.add("camera");
		if (edit(serverPresent)) {
			a.add("native_edit_read");
			if (McpFabric.config().enableWorldWrite) a.add("native_edit");
		}
		if (McpFabric.config().editorOnly) return a;
		a.add("chat");
		a.add("events");
		if (McpFabric.config().enableSupervisedControl) a.add("supervised");
		if (McpFabric.config().enableDevTools) a.add("devtools");
		if (serverPresent) {
			a.add("world_read");
			a.add("entities");
			if (McpFabric.config().enableWorldWrite) a.add("world_write");
			if (McpFabric.config().enableCommands) {
				a.add("command");
				a.add("players_admin");
			}
		}
		if (client) {
			a.add("player_local");
			a.add("recipes");
			if (McpFabric.config().enablePlayerControl) {
				a.add("inventory");
				a.add("control");
				a.add("interact");
				a.add("navigation");
				a.add("containers");
				a.add("crafting");
				a.add("session");
				if (McpFabric.config().enableUiControl) a.add("ui");
				if (McpFabric.config().enableUiControl && McpFabric.config().enableMenuUiControl) a.add("ui_menus");
			}
			if (McpFabric.config().enableVision) {
				a.add("vision");
				a.add("perception");
			}
		}
		return a;
	}
}
