package dev.mcpfabric.handlers.edit;

import dev.mcpfabric.bridge.ReadAccess;
import dev.mcpfabric.bridge.RpcException;
import dev.mcpfabric.config.McpConfig;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class EditJournalTest {
	static class Fake implements EditJournal.Access<Integer, String> {
		final Map<Integer, String> cells = new HashMap<>();
		int fail = -1;
		boolean ignore;

		@Override public String read(Integer key) {
			return cells.getOrDefault(key, "air");
		}

		@Override public void write(Integer key, String value, boolean restoring) {
			if (!ignore || restoring) cells.put(key, value);
			if (!restoring && fail == key) throw new IllegalStateException();
		}

		EditJournal<Integer, String> plan(int count) {
			var j = new EditJournal<>(this);
			for (int i = 0; i < count; i++) j.put(i, read(i), "block" + i);
			j.phase = "preview";
			return j;
		}
	}

	static void drain(EditJournal<?, ?> j) {
		int budget = j.entries.size() * 4 + 5;
		while (j.busy() && --budget > 0) j.step();
		assertFalse(j.busy());
	}

	@Test void largePreviewVerifyPauseUndoRedo() {
		Fake f = new Fake();
		var j = f.plan(65536);
		assertTrue(f.cells.isEmpty());
		j.begin("verify");
		drain(j);
		assertEquals(65536, j.mismatches);
		assertEquals(16, j.samples.size());
		j.begin("commit");
		j.paused = true;
		j.step();
		assertEquals(0, j.processed);
		j.paused = false;
		drain(j);
		assertEquals("done", j.phase);
		assertEquals(65536, j.changed);
		j.begin("undo");
		drain(j);
		assertEquals("undone", j.phase);
		assertEquals("air", f.read(65535));
		j.begin("redo");
		drain(j);
		j.begin("verify");
		drain(j);
		assertEquals(0, j.mismatches);
	}

	@Test void competingEditorsAndLatePlayerChanges() {
		Fake f = new Fake();
		var a = f.plan(3);
		var b = f.plan(3);
		a.begin("commit");
		b.begin("commit");
		drain(a);
		drain(b);
		assertEquals("conflict", b.error);
		assertEquals("done", a.phase);
		a.begin("undo");
		while (a.changed < 1) a.step();
		f.cells.put(1, "player");
		drain(a);
		assertEquals("block0", f.read(0));
		assertEquals("player", f.read(1));
		assertEquals(1, a.conflicts);
	}

	@Test void earlierCellChangedWhilePausedIsNotReportedAsSuccess() {
		Fake f = new Fake();
		var j = f.plan(980);
		j.begin("commit");
		while (j.changed < 32) j.step();
		j.paused = true;
		f.cells.put(0, "player");
		j.step();
		j.paused = false;
		drain(j);
		assertEquals("failed", j.phase);
		assertEquals("rechecking", j.conflictPhase);
		assertEquals(1, j.conflicts);
		assertEquals("block0", j.expectedSamples.get(0));
		assertEquals("player", j.samples.get(0));
		assertEquals("player", f.read(0));
		assertEquals(1, j.rollbackSkipped);
		assertEquals(979, j.rolledBack);
		assertEquals("air", f.read(979));
	}

	@Test void rollbackSkipsObservedConflictEvenIfPlayerRebuildsTheSameState() {
		Fake f = new Fake();
		var j = f.plan(3);
		j.begin("commit");
		while (j.changed < 3) j.step();
		f.cells.put(0, "player");
		j.step();
		j.step();
		assertEquals("rolling_back", j.phase);
		f.cells.put(0, "block0");
		drain(j);
		assertEquals("block0", f.read(0));
		assertEquals("player", j.samples.get(0));
		assertEquals(1, j.rollbackSkipped);
		assertEquals(2, j.rolledBack);
	}

	@Test void silentWriteFailureIsDetected() {
		Fake f = new Fake();
		var j = f.plan(2);
		f.ignore = true;
		j.begin("commit");
		drain(j);
		assertEquals("failed", j.phase);
		assertEquals("write_mismatch", j.error);
		assertEquals("air", f.read(0));
	}

	@Test void exceptionAfterMutationRollsBackEvenThrowingCell() {
		Fake f = new Fake();
		var j = f.plan(10);
		f.fail = 5;
		j.begin("commit");
		drain(j);
		assertEquals("failed", j.phase);
		assertEquals("world_access_failed", j.error);
		assertEquals(0, j.rollbackSkipped);
		assertEquals(6, f.cells.size());
		assertTrue(f.cells.values().stream().allMatch("air"::equals));
	}

	@Test void emergencyStopDoesNotClobberOtherEdits() {
		Fake f = new Fake();
		var j = f.plan(4);
		j.begin("commit");
		while (j.changed < 2) j.step();
		f.cells.put(0, "player");
		j.abort("cancelled");
		drain(j);
		assertEquals(1, j.rollbackSkipped);
		assertEquals("player", f.read(0));
		assertEquals("air", f.read(1));
		assertEquals("failed", j.phase);
	}

	@Test void explicitCapabilitiesAndApproval(@TempDir Path dir) throws Exception {
		for (String method : List.of("edit.registry", "edit.inspect", "edit.plan", "edit.status", "edit.control", "vision.view")) {
			assertFalse(ReadAccess.allowed(method));
		}
		assertTrue(ReadAccess.editorMethod("edit.plan"));
		assertTrue(ReadAccess.editorMethod("lan.scan"));
		assertFalse(ReadAccess.editorMethod("command.run"));
		assertFalse(ReadAccess.editorMethod("world.setBlock"));
		assertFalse(ReadAccess.editorMethod("edit.unknown"));
		assertFalse(ReadAccess.allowed("lan.scan"));
		McpConfig cfg = new McpConfig();
		assertThrows(RpcException.class, () -> EditPermission.require(cfg, false));
		cfg.enableNativeEdit = true;
		cfg.enableWorldWrite = false;
		EditPermission.require(cfg, false);
		assertThrows(RpcException.class, () -> EditPermission.require(cfg, true));
		cfg.requireAuth = false;
		assertThrows(RpcException.class, () -> EditPermission.require(cfg, false));
		cfg.editRegions.add(new McpConfig.EditRegion("level", 0, 0, 0, 4, 4, 4));
		EditPermission.position(cfg, "level", 4, 4, 4);
		assertThrows(RpcException.class, () -> EditPermission.position(cfg, "level", 4, 4, 5));
		assertThrows(RpcException.class, () -> EditPermission.position(cfg, "other", 1, 2, 3));
		String id = UUID.randomUUID().toString();
		Files.writeString(dir.resolve("mcpfabric-approve.txt"), id + ":commit\n");
		assertThrows(RpcException.class, () -> EditPermission.consume(dir, id, "redo"));
		EditPermission.consume(dir, id, "commit");
		assertThrows(RpcException.class, () -> EditPermission.consume(dir, id, "commit"));
	}
}
