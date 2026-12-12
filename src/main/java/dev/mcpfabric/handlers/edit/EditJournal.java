package dev.mcpfabric.handlers.edit;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

// Owned exclusively by the server thread. One step touches at most one position.
// Values must be immutable snapshots including block entity data.
final class EditJournal<K, V> {
	interface Access<K, V> {
		V read(K key) throws Exception;
		void write(K key, V value, boolean restoring) throws Exception;
	}

	static final class Entry<K, V> {
		final K key;
		final V before;
		V target;
		V expected;
		V previous;
		Entry(K key, V before, V target) {
			this.key = key;
			this.before = this.expected = before;
			this.target = target;
		}
	}

	private final Access<K, V> access;
	private final Map<K, Entry<K, V>> index = new HashMap<>();
	final List<Entry<K, V>> entries = new ArrayList<>();
	private final List<Entry<K, V>> applied = new ArrayList<>();
	final Map<K, V> samples = new java.util.LinkedHashMap<>();
	final Map<K, V> expectedSamples = new HashMap<>();
	String conflictPhase;
	int rolledBack;
	String phase = "planning", error, origin;
	boolean paused;
	int processed, conflicts, rollbackSkipped, mismatches, changed;
	private String action;
	private Entry<K, V> conflictEntry;

	EditJournal(Access<K, V> access) {
		this.access = access;
	}

	boolean contains(K key) {
		return index.containsKey(key);
	}

	void put(K key, V before, V target) {
		Entry<K, V> existing = index.get(key);
		if (existing == null) {
			Entry<K, V> entry = new Entry<>(key, before, target);
			entries.add(entry);
			index.put(key, entry);
		} else {
			existing.target = target;
		}
	}

	boolean busy() {
		return switch (phase) {
			case "planning", "checking", "applying", "rechecking", "rolling_back", "verifying" -> true;
			default -> false;
		};
	}

	boolean allows(String next) {
		return switch (next) {
			case "commit" -> phase.equals("preview");
			case "undo" -> phase.equals("done");
			case "redo" -> phase.equals("undone");
			case "verify" -> phase.equals("preview") || phase.equals("done") || phase.equals("undone");
			default -> false;
		};
	}

	void begin(String next) {
		if (!allows(next)) throw new IllegalStateException();
		origin = phase;
		action = next;
		processed = conflicts = rollbackSkipped = mismatches = 0;
		samples.clear();
		expectedSamples.clear();
		rolledBack = 0;
		conflictPhase = null;
		conflictEntry = null;
		error = null;
		if (next.equals("verify")) {
			phase = "verifying";
		} else {
			changed = 0;
			applied.clear();
			phase = "checking";
		}
	}

	void abort(String reason) {
		if (!busy() || phase.equals("rolling_back")) return;
		paused = false;
		error = reason;
		if (phase.equals("verifying")) {
			phase = origin;
			return;
		}
		processed = 0;
		phase = applied.isEmpty() ? failure() : "rolling_back";
	}

	private String failure() {
		if (rollbackSkipped > 0) return "failed";
		if ("done".equals(origin) || "undone".equals(origin)) return origin;
		return "cancelled".equals(error) ? "cancelled" : "failed";
	}

	private void sample(K key, V actual, V expected) {
		if (samples.size() >= 16 || samples.containsKey(key)) return;
		samples.put(key, actual);
		expectedSamples.put(key, expected);
	}

	void step() {
		if (paused) return;
		if (phase.equals("rolling_back")) {
			Entry<K, V> entry = applied.removeLast();
			try {
				// Never overwrite a subsequent edit, even if it prevents full recovery.
				V observed = access.read(entry.key);
				// Once ownership is lost, a later change back to our value cannot restore it.
				if (entry != conflictEntry && observed.equals(entry.expected)) {
					access.write(entry.key, entry.previous, true);
					entry.expected = entry.previous;
					if (!access.read(entry.key).equals(entry.expected)) rollbackSkipped++;
					else rolledBack++;
				} else {
					sample(entry.key, observed, entry.expected);
					rollbackSkipped++;
				}
			} catch (Exception failure) {
				rollbackSkipped++;
			}
			processed++;
			if (applied.isEmpty()) phase = failure();
			return;
		}
		try {
			if (processed == entries.size()) {
				phase = switch (phase) {
					case "checking" -> "applying";
					case "verifying" -> origin;
					// An earlier cell may have changed while a later batch was writing.
					case "applying" -> "rechecking";
					case "rechecking" -> action.equals("undo") ? "undone" : "done";
					default -> throw new IllegalStateException();
				};
				processed = 0;
				return;
			}
			Entry<K, V> entry = entries.get(processed++);
			V actual = access.read(entry.key);
			if (phase.equals("verifying")) {
				if (!actual.equals(entry.target)) {
					mismatches++;
					sample(entry.key, actual, entry.target);
				}
				return;
			}
			if (!actual.equals(entry.expected)) {
				conflicts++;
				conflictPhase = phase;
				conflictEntry = entry;
				sample(entry.key, actual, entry.expected);
				abort("conflict");
				return;
			}
			if (!phase.equals("applying")) return;
			boolean undo = action.equals("undo");
			V target = undo ? entry.before : entry.target;
			if (target.equals(actual)) return;
			entry.previous = actual;
			applied.add(entry);
			// A callback may throw after partially changing the cell. Capture the result
			// before yielding the main thread so that rollback can still repair it.
			try {
				access.write(entry.key, target, undo);
				changed++;
			} finally {
				entry.expected = access.read(entry.key);
			}
			if (!entry.expected.equals(target)) abort("write_mismatch");
		} catch (Exception failure) {
			abort("world_access_failed");
		}
	}
}
