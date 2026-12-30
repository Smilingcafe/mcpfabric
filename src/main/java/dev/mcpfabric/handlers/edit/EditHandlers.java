//? if <1.21.2 {
/*package dev.mcpfabric.handlers.edit;

import com.google.gson.JsonObject;
import dev.mcpfabric.McpFabric;
import dev.mcpfabric.ServerHolder;
import dev.mcpfabric.bridge.MainThread;
import dev.mcpfabric.bridge.RpcContext;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.bridge.RpcRouter;
import dev.mcpfabric.handlers.support.Gates;
import dev.mcpfabric.handlers.support.Levels;
import dev.mcpfabric.handlers.support.Takeover;
import net.minecraft.server.MinecraftServer;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

public final class EditHandlers {
	private EditHandlers() {}

	private static final Map<String, EditJob> JOBS = new LinkedHashMap<>();
	private static final Set<String> MUTATIONS = Set.of("commit", "undo", "redo");
	private static int cursor;
	private static boolean stopping;

	public static void register(RpcRouter router) {
		router.register("edit.registry", EditHandlers::dispatch);
		router.register("edit.inspect", EditHandlers::dispatch);
		router.register("edit.plan", EditHandlers::dispatch);
		router.register("edit.status", EditHandlers::dispatch);
		router.register("edit.control", EditHandlers::dispatch);
	}

	private static JsonObject dispatch(RpcContext c) throws RpcException {
		var cfg = McpFabric.config();
		boolean control = c.method().equals("edit.control");
		EditPermission.require(cfg, control || c.method().equals("edit.plan"));
		Gates.vision();
		var server = ServerHolder.get();
		if (server == null) throw RpcException.noServer();
		String action = control ? c.getString("action") : "";
		if (MUTATIONS.contains(action)) {
			Gates.notPaused();
			if (!c.optBool("confirm", false)) throw RpcException.badRequest("Explicit confirmation required.");
			if (cfg.requireLocalEditApproval) EditPermission.consume(McpFabric.platform().configDir(), c.getString("id"), action);
		}
		return MainThread.call(server, cfg.callTimeoutMs, () -> {
			if (stopping || ServerHolder.get() != server) throw RpcException.noServer();
			try {
				return handle(server, c, action);
			} catch (RuntimeException e) {
				throw RpcException.badRequest("Invalid request or world data.");
			}
		});
	}

	private static EditJob get(String id) throws RpcException {
		var job = JOBS.get(id);
		if (job == null) throw RpcException.notFound("Unknown or expired edit.");
		return job;
	}

	private static JsonObject handle(MinecraftServer server, RpcContext c, String action) throws RpcException {
		switch (c.method()) {
			case "edit.registry":
				return new NativeWorld(server.overworld()).registry(c.optString("query", ""), c.optInt("offset", 0), c.optInt("limit", 16));
			case "edit.inspect":
				var level = Levels.resolve(server, c.optString("dimension", null));
				var pos = EditJob.position(c);
				EditJob.allow(level, pos);
				return EditJob.describe(pos, new NativeWorld(level).read(pos));
			case "edit.status":
				return get(c.getString("id")).status(c.optInt("offset", 0), c.optInt("limit", 16));
			case "edit.plan":
				Gates.notPaused();
				var source = c.has("snapshotId") ? get(c.getString("snapshotId")) : null;
				var job = new EditJob(server, c, source);
				if (JOBS.size() >= 8) {
					String discard = JOBS.values().stream().filter(j -> !j.log.busy() && j != source)
							.map(j -> j.id).findFirst().orElseThrow(() -> RpcException.unavailable("All edit slots busy."));
					JOBS.remove(discard);
				}
				JOBS.put(job.id, job);
				return job.status(0, 1);
			default:
				if ("stop".equals(action)) {
					JOBS.values().forEach(j -> j.log.abort("cancelled"));
					JsonObject out = new JsonObject();
					out.addProperty("stopRequested", true);
					return out;
				}
				var target = get(c.getString("id"));
				var log = target.log;
				switch (action) {
					case "cancel" -> {
						if ("preview".equals(log.phase)) log.phase = "cancelled";
						else log.abort("cancelled");
					}
					case "pause", "resume" -> {
						if (!log.busy() || "rolling_back".equals(log.phase)) throw RpcException.badRequest("Cannot pause this phase.");
						log.paused = action.equals("pause");
					}
					default -> {
						Gates.notPaused();
						if (!log.allows(action) || target.snapshot && !"verify".equals(action)) {
							throw RpcException.badRequest("Invalid action for this phase or snapshot.");
						}
						log.begin(action);
					}
				}
				return target.status(0, 1);
		}
	}

	// Called before worlds are saved. Keep shutdown bounded even if a mod refuses a restore.
	public static void stopping() {
		stopping = true;
		long deadline = System.nanoTime() + 5_000_000_000L;
		for (EditJob j : JOBS.values()) {
			if (!j.log.busy()) continue;
			j.log.abort("cancelled");
			while (j.log.busy() && System.nanoTime() < deadline) j.log.step();
			if (j.log.busy() || j.log.rollbackSkipped > 0) {
				McpFabric.LOGGER.warn("Incomplete shutdown rollback of native edit {} (skipped {}, phase {})",
						j.id, j.log.rollbackSkipped, j.log.phase);
			}
		}
	}

	public static void clear() {
		stopping = false;
		JOBS.clear();
	}

	public static void tick(MinecraftServer server) {
		if (JOBS.isEmpty()) return;
		var c = McpFabric.config();
		long deadline = System.nanoTime() + Math.clamp(c.editBudgetMicros, 50, 10000) * 1000L;
		boolean overloaded = server.getAverageTickTimeNanos() > Math.clamp(c.editMaxMspt, 1, 1000) * 1000000L;
		var jobs = JOBS.values().toArray(EditJob[]::new);
		int idle = 0;
		int remaining = Math.clamp(c.editBatchSize, 1, 4096);
		while (remaining > 0 && idle < jobs.length && System.nanoTime() < deadline) {
			EditJob j = jobs[Math.floorMod(cursor++, jobs.length)];
			if (Takeover.paused()) j.log.abort("cancelled");
			j.throttled = overloaded && !"rolling_back".equals(j.log.phase);
			if (j.throttled || !j.log.busy() || j.log.paused) {
				idle++;
				continue;
			}
			idle = 0;
			remaining--;
			String phase = j.log.phase;
			j.step();
			if (!phase.equals(j.log.phase) && c.auditLog) {
				McpFabric.LOGGER.info("Native edit {} {} -> {} cells={} changed={} conflicts={} rollbackSkipped={}",
						j.id, phase, j.log.phase, j.log.entries.size(), j.log.changed, j.log.conflicts, j.log.rollbackSkipped);
			}
		}
	}
}
*/
//?}
