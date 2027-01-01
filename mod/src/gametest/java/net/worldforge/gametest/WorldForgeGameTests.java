package net.worldforge.gametest;

import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;
import net.worldforge.WorldForge;
import net.worldforge.core.WorldForgeCore;

/**
 * M0 smoke GameTests. They prove that WorldForge GameTests are discovered and run by
 * {@code runGameTestServer} (v1 reported "No test functions were given!").
 * Uses the empty template {@code worldforge:empty} (data/worldforge/structure/empty.nbt).
 */
@GameTestHolder(WorldForge.MOD_ID)
@PrefixGameTestTemplate(false)
public final class WorldForgeGameTests {
    private WorldForgeGameTests() {}

    @GameTest(template = "empty")
    public static void modIdIsWorldforge(GameTestHelper helper) {
        helper.assertTrue("worldforge".equals(WorldForge.MOD_ID), "mod id must be worldforge");
        helper.succeed();
    }

    @GameTest(template = "empty")
    public static void coreIsReachableFromTheMod(GameTestHelper helper) {
        helper.assertTrue(WorldForge.MOD_ID.equals(WorldForgeCore.MOD_ID), "mod and core must share the mod id");
        helper.succeed();
    }
}
