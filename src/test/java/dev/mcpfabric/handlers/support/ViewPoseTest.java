package dev.mcpfabric.handlers.support;

import com.google.gson.JsonParser;
import dev.mcpfabric.bridge.RpcContext;
import dev.mcpfabric.bridge.RpcException;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class ViewPoseTest {
	private static ViewPose parse(String view) throws RpcException {
		return ViewPose.parse(new RpcContext("vision.view", JsonParser.parseString("{\"view\":" + view + "}").getAsJsonObject()));
	}

	@Test
	void cameraAndOverheadUseEyeCoordinates() throws RpcException {
		assertEquals(new ViewPose(1, 2, 3, -45, -22),
				parse("""
						{"type":"camera","eye":{"x":1,"y":2,"z":3},"yaw":-45,"pitch":-22}
						"""));
		assertEquals(new ViewPose(-3, 80, 42, 0, 90),
				parse("""
						{"type":"overhead","target":{"x":-3,"y":64,"z":42},"height":16}
						"""));
	}

	@Test
	void orbitFacesTargetFromEachQuadrant() throws RpcException {
		for (int angle : new int[]{0, 45, 90, 180, 270, -15}) {
			ViewPose p = parse("""
					{"type":"orbit","target":{"x":1,"y":64,"z":3},"radius":12,"height":12,"azimuth":%d}
					""".formatted(angle));
			assertEquals(45, p.pitch());
			assertEquals(angle, p.yaw());
			assertEquals(1, p.x() - 12 * Math.sin(Math.toRadians(p.yaw())), 1e-6);
			assertEquals(3, p.z() + 12 * Math.cos(Math.toRadians(p.yaw())), 1e-6);
			assertEquals(76, p.y());
		}
	}

	@Test
	void invalidViewsFailBeforeCameraIsSwitched() {
		for (String invalid : new String[]{
				"{}",
				"""
				{"type":"orbit","target":{"x":1,"y":2,"z":3},"radius":0,"height":0,"azimuth":20}
				""",
				"""
				{"type":"camera","eye":{"x":1,"y":2,"z":3},"yaw":-45,"pitch":91}
				""",
				"""
				{"type":"overhead","target":{"x":1,"y":2,"z":3},"height":-1}
				""",
				"""
				{"type":"overhead","target":{"x":1,"y":2,"z":3},"height":10,"yaw":-1}
				"""}) {
			assertEquals("bad_request", assertThrows(RpcException.class, () -> parse(invalid)).code());
		}
	}

	@Test
	void agentIdentityRequiresExactConfiguredProfile() throws RpcException {
		UUID profile = UUID.randomUUID();
		AgentIdentity.require(profile.toString(), profile);
		for (String configured : new String[]{null, "", " ", "not-a-profile", UUID.randomUUID().toString()}) {
			assertThrows(RpcException.class, () -> AgentIdentity.require(configured, profile));
		}
		assertThrows(RpcException.class, () -> AgentIdentity.require(profile.toString(), null));
	}
}
