package dev.mcpfabric.handlers.edit;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import dev.mcpfabric.bridge.RpcException;

// Validate before the first mutation. Never let the caller inject arbitrary loader-specific flags.
record EditPolicy(boolean raw, boolean neighbors, boolean shapes, boolean sync, boolean relight,
				  int blockTick, int fluidTick) {
	static EditPolicy parse(String mode, JsonObject options) throws RpcException {
		boolean normal = "normal".equals(mode);
		boolean raw = "raw".equals(mode);
		if (!normal && !raw && !"minimal".equals(mode)) throw RpcException.badRequest("Invalid edit mode.");
		if (options == null) options = new JsonObject();
		for (String key : options.keySet()) {
			switch (key) {
				case "neighbors", "shapes", "sync", "relight" -> {
					JsonElement value = options.get(key);
					if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isBoolean()) {
						throw RpcException.badRequest(key + " requires a boolean.");
					}
				}
				case "blockTick", "fluidTick" -> { }
				default -> throw RpcException.badRequest("Unknown update option.");
			}
		}
		boolean neighbors = flag(options, "neighbors", normal);
		boolean shapes = flag(options, "shapes", normal);
		if (raw && (neighbors || shapes)) throw RpcException.badRequest("Raw mode cannot propagate neighbors or shapes.");
		return new EditPolicy(raw, neighbors, shapes, flag(options, "sync", true), flag(options, "relight", false),
				delay(options, "blockTick"), delay(options, "fluidTick"));
	}

	private static boolean flag(JsonObject o, String key, boolean fallback) {
		return o.has(key) ? o.get(key).getAsBoolean() : fallback;
	}

	private static int delay(JsonObject o, String key) throws RpcException {
		JsonElement value = o.get(key);
		if (value == null) return 0;
		if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber() && value.getAsString().matches("[0-9]{1,6}")) {
			int ticks = value.getAsInt();
			if (ticks >= 1 && ticks <= 120_000) return ticks;
		}
		throw RpcException.badRequest(key + " must be an integer in 1..120000.");
	}

	// TagParser in 1.21.1 is recursive. Bound the depth before calling it, ignoring quoted text.
	static void checkSnbt(String text) throws RpcException {
		if (text.isEmpty() || text.length() > 262_144) throw RpcException.badRequest("SNBT requires 1..262144 characters.");
		char quote = 0;
		int depth = 0;
		int bytes = 0;
		for (int i = 0; i < text.length(); i++) {
			char c = text.charAt(i);
			if (quote != 0) {
				if (c == quote) {
					quote = 0;
					bytes = 0;
					continue;
				}
				if (c == '\\' && i + 1 < text.length()) c = text.charAt(++i);
			} else if (c == '"' || c == '\'') {
				quote = c;
				bytes = 0;
				continue;
			} else if (c == '{' || c == '[') {
				if (++depth > 64) throw RpcException.badRequest("SNBT nesting exceeds 64.");
				bytes = 0;
				continue;
			} else if (c == '}' || c == ']') {
				if (--depth < 0) throw RpcException.badRequest("Invalid SNBT nesting.");
				bytes = 0;
				continue;
			} else if (c == ',' || c == ':' || Character.isWhitespace(c)) {
				bytes = 0;
				continue;
			}
			// The game's disk format stores string lengths as unsigned shorts, in modified UTF-8.
			bytes += c > 0 && c <= 127 ? 1 : c <= 2047 ? 2 : 3;
			if (bytes > 65_535) throw RpcException.badRequest("SNBT string too large for the chunk file.");
		}
		if (quote != 0 || depth != 0) throw RpcException.badRequest("Unclosed SNBT value.");
	}
}
