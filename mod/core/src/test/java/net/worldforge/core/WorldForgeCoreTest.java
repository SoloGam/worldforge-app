package net.worldforge.core;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class WorldForgeCoreTest {
    @Test
    void modIdIsWorldforge() {
        assertEquals("worldforge", WorldForgeCore.MOD_ID);
    }

    @Test
    void coreHasNoMinecraftOrLoaderClassesOnItsClasspath() {
        for (String forbidden : new String[] {
            "net.minecraft.server.MinecraftServer",
            "net.neoforged.fml.common.Mod",
            "net.neoforged.neoforge.common.NeoForge",
        }) {
            boolean present;
            try {
                Class.forName(forbidden, false, WorldForgeCore.class.getClassLoader());
                present = true;
            } catch (ClassNotFoundException e) {
                present = false;
            }
            assertEquals(false, present, forbidden + " must not be on the core classpath");
        }
    }
}
