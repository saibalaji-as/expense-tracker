package com.spenza.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RecentKeyLogTest {
    @Test
    public void newKeyIsNotSeenThenIsSeenWithinWindow() {
        RecentKeyLog first = RecentKeyLog.check("", "a", 1000, 500);
        assertFalse(first.seen);
        assertTrue(RecentKeyLog.check(first.serialized, "a", 1200, 500).seen);
    }

    @Test
    public void keyExpiresAfterWindow() {
        RecentKeyLog first = RecentKeyLog.check("", "a", 1000, 500);
        assertFalse(RecentKeyLog.check(first.serialized, "a", 2000, 500).seen);
    }

    @Test
    public void olderMessageDoesNotHideNewOne() {
        RecentKeyLog log = RecentKeyLog.check("", "m:1:old", 1000, 10_000);
        assertFalse(RecentKeyLog.check(log.serialized, "m:2:new", 1100, 10_000).seen);
        assertTrue(RecentKeyLog.check(log.serialized, "m:1:old", 1100, 10_000).seen);
    }

    @Test
    public void ringIsCapped() {
        String log = "";
        for (int i = 0; i < RecentKeyLog.MAX_ENTRIES + 20; i++) {
            log = RecentKeyLog.check(log, "k" + i, 1000 + i, 1_000_000).serialized;
        }
        assertEquals(RecentKeyLog.MAX_ENTRIES, log.split("\n").length);
    }
}
