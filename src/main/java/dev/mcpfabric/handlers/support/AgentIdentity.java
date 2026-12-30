package dev.mcpfabric.handlers.support;

import dev.mcpfabric.bridge.RpcException;

import java.util.UUID;

/** A dedicated game directory may pin the client bridge to a separate signed-in account. */
public final class AgentIdentity {
	private AgentIdentity() {}

	public static void require(String configured, UUID profile) throws RpcException {
		if (profile == null || !profile.toString().equalsIgnoreCase(configured)) {
			throw RpcException.unavailable("This operation requires the matching agentPlayerUuid account.");
		}
	}
}
