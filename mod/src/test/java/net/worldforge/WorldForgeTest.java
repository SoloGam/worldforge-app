package net.worldforge;

import static org.junit.jupiter.api.Assertions.assertEquals;

import net.worldforge.core.WorldForgeCore;
import org.junit.jupiter.api.Test;

class WorldForgeTest {
    @Test
    void modIdMatchesCore() {
        assertEquals("worldforge", WorldForge.MOD_ID);
        assertEquals(WorldForgeCore.MOD_ID, WorldForge.MOD_ID);
    }
}
