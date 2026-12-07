package com.spenza.app;

import java.util.ArrayList;
import java.util.List;

/**
 * Small persisted ring of recently handled notification keys ("key\tmillis" per line).
 * Pure Java so it can be unit-tested. Replaces the old single-slot dedupe, which let a
 * re-posted Google Messages conversation notification (it re-lists older messages)
 * either re-prompt or hide a new message behind an old one.
 */
final class RecentKeyLog {
    static final int MAX_ENTRIES = 80;

    final boolean seen;
    final String serialized;

    private RecentKeyLog(boolean seen, String serialized) {
        this.seen = seen;
        this.serialized = serialized;
    }

    /** Returns whether {@code key} was seen within {@code windowMs}, and the log to persist next. */
    static RecentKeyLog check(String serialized, String key, long now, long windowMs) {
        List<String> kept = new ArrayList<>();
        boolean seen = false;
        if (serialized != null && !serialized.isEmpty()) {
            for (String line : serialized.split("\n")) {
                int tab = line.lastIndexOf('\t');
                if (tab <= 0) continue;
                long at;
                try {
                    at = Long.parseLong(line.substring(tab + 1));
                } catch (NumberFormatException e) {
                    continue;
                }
                String lineKey = line.substring(0, tab);
                if (lineKey.equals(key)) {
                    if (now - at < windowMs) seen = true;
                    continue; // expired entry: re-added below with a fresh time
                }
                kept.add(line);
            }
        }
        if (seen) return new RecentKeyLog(true, serialized);
        kept.add(key.replace('\n', ' ').replace('\t', ' ') + "\t" + now);
        while (kept.size() > MAX_ENTRIES) kept.remove(0);
        StringBuilder out = new StringBuilder();
        for (String line : kept) {
            if (out.length() > 0) out.append('\n');
            out.append(line);
        }
        return new RecentKeyLog(seen, out.toString());
    }
}
