//? if <1.21.2 {
/*package dev.mcpfabric.client.handlers;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.NativeImage;
import dev.mcpfabric.McpFabric;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.client.ClientMc;
import dev.mcpfabric.handlers.support.AgentIdentity;
import dev.mcpfabric.handlers.support.Gates;
import dev.mcpfabric.handlers.support.Levels;
import dev.mcpfabric.handlers.support.ViewPose;
import net.minecraft.client.Camera;
import net.minecraft.client.CameraType;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.Marker;
import net.minecraft.world.phys.Vec3;

import java.io.IOException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

// The marker is never spawned or sent to the server. Only the client render thread touches
// the camera. The HTTP worker waits for the frame, encodes it and releases the native pixels.
public final class ViewCapture {
	private static ViewCapture current;
	private final CompletableFuture<NativeImage> result;
	private final ViewPose pose;
	private final Vec3 eye;
	private final LocalPlayer owner;
	private final Marker marker;
	private final boolean hideGui;
	private int settled;
	private final JsonObject metadata;

	private ViewCapture(Minecraft mc, ViewPose pose, CompletableFuture<NativeImage> result, JsonObject metadata) throws RpcException {
		this.metadata = metadata;
		this.result = result;
		this.pose = pose;
		eye = new Vec3(pose.x(), pose.y(), pose.z());
		owner = ClientMc.player();
		requireReady(mc);
		if (mc.getCameraEntity() != owner) throw RpcException.unavailable("Return to your own camera first.");
		hideGui = mc.options.hideGui;
		marker = new Marker(EntityType.MARKER, ClientMc.level());
		marker.setPos(eye.x, eye.y - marker.getEyeHeight(), eye.z);
		marker.setYRot(pose.yaw());
		marker.setXRot(pose.pitch());
		marker.setOldPosAndRot();
	}

	private void requireReady(Minecraft mc) throws RpcException {
		Gates.vision();
		Gates.notPaused();
		AgentIdentity.require(McpFabric.config().agentPlayerUuid, owner.getUUID());
		if (mc.player != owner || mc.level != owner.level() || !owner.isSpectator()) {
			throw RpcException.unavailable("The dedicated observer must be in spectator mode.");
		}
		if (mc.screen != null || mc.getOverlay() != null || mc.options.getCameraType() != CameraType.FIRST_PERSON) {
			throw RpcException.unavailable("Close menus and switch to first person before capturing.");
		}
		if (eye.distanceToSqr(owner.getEyePosition()) > 256 * 256 || !mc.level.hasChunkAt(BlockPos.containing(eye))) {
			throw RpcException.unavailable("Choose a loaded camera position within 256 blocks of the observer.");
		}
	}

	static boolean active() {
		return current != null;
	}

	static JsonObject capture(ViewPose pose) throws RpcException {
		CompletableFuture<NativeImage> frame = new CompletableFuture<>();
		NativeImage pixels;
		JsonObject metadata = new JsonObject();
		try {
			ClientMc.call(() -> {
				if (active()) throw RpcException.unavailable("Another camera capture is running.");
				Minecraft mc = ClientMc.mc();
				ViewCapture next = new ViewCapture(mc, pose, frame, metadata);
				if (frame.isDone()) return null;
				current = next;
				try {
					mc.options.hideGui = true;
					mc.setCameraEntity(next.marker);
				} catch (RuntimeException failure) {
					next.restore(mc);
					throw RpcException.unavailable("Failed to activate client camera.");
				}
				return null;
			});
			pixels = frame.get(Math.max(500, McpFabric.config().callTimeoutMs), TimeUnit.MILLISECONDS);
		} catch (RpcException e) {
			// MainThread.call can time out after starting. The frame may already be in flight.
			cancel(frame);
			throw e;
		} catch (InterruptedException | TimeoutException e) {
			if (e instanceof InterruptedException) Thread.currentThread().interrupt();
			cancel(frame);
			throw new RpcException("timeout", "Client did not render the requested camera in time.");
		} catch (ExecutionException e) {
			if (e.getCause() instanceof RpcException rpc) throw rpc;
			throw RpcException.unavailable("Client camera unavailable.");
		}
		try (pixels) {
			JsonObject image = VisionHandlers.imageToJson(pixels);
			metadata.entrySet().forEach(e -> image.add(e.getKey(), e.getValue()));
			return image;
		} catch (IOException | RuntimeException e) {
			throw new RpcException("screenshot_failed", "Failed to encode camera image.");
		}
	}

	private static void cancel(CompletableFuture<NativeImage> frame) {
		if (!frame.cancel(false)) frame.thenAccept(NativeImage::close);
		Minecraft mc = ClientMc.mc();
		if (mc != null) mc.execute(() -> {
			if (current != null && current.result == frame) current.restore(mc);
		});
	}

	public static void tick(Minecraft mc) {
		ViewCapture shot = current;
		if (shot == null) return;
		try {
			if (shot.result.isDone()) {
				shot.restore(mc);
				return;
			}
			shot.requireReady(mc);
			if (mc.getCameraEntity() != shot.marker) throw RpcException.unavailable("Camera changed during capture.");
			// A tick alone does not imply a frame was drawn. Check the rendered camera as well
			// and allow the previous eye height to settle before reading the framebuffer.
			Camera camera = mc.gameRenderer.getMainCamera();
			if (camera.getEntity() != shot.marker || camera.getPosition().distanceToSqr(shot.eye) > 0.0001
					|| Math.abs(camera.getXRot() - shot.pose.pitch()) > 0.01
					|| Math.abs(camera.getYRot() - shot.pose.yaw()) > 0.01) {
				shot.settled = 0;
				return;
			}
			if (++shot.settled < 2) return;
			JsonObject pose = new JsonObject();
			pose.addProperty("x", camera.getPosition().x);
			pose.addProperty("y", camera.getPosition().y);
			pose.addProperty("z", camera.getPosition().z);
			pose.addProperty("yaw", camera.getYRot());
			pose.addProperty("pitch", camera.getXRot());
			shot.metadata.add("pose", pose);
			shot.metadata.addProperty("gameTick", mc.level.getGameTime());
			shot.metadata.addProperty("dimension", Levels.dimensionId(mc.level));
			NativeImage pixels = Screenshot.takeScreenshot(mc.getMainRenderTarget());
			if (!shot.result.complete(pixels)) pixels.close();
		} catch (RpcException e) {
			shot.result.completeExceptionally(e);
		} catch (RuntimeException e) {
			shot.result.completeExceptionally(new RpcException("screenshot_failed", "Failed to read camera frame."));
		} finally {
			if (shot.result.isDone()) shot.restore(mc);
		}
	}

	private void restore(Minecraft mc) {
		if (current != this) return;
		current = null;
		mc.options.hideGui = hideGui;
		if (mc.getCameraEntity() == marker) mc.setCameraEntity(mc.player);
	}
}
*///?}
