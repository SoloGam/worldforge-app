package net.worldforge;

import com.mojang.logging.LogUtils;
import net.worldforge.core.WorldForgeCore;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import org.slf4j.Logger;

/** WorldForge mod entrypoint (NeoForge, Minecraft 1.21.1). M0 skeleton. */
@Mod(WorldForge.MOD_ID)
public final class WorldForge {
    public static final String MOD_ID = WorldForgeCore.MOD_ID;
    private static final Logger LOGGER = LogUtils.getLogger();

    public WorldForge(IEventBus modEventBus, ModContainer modContainer) {
        LOGGER.info("{} loaded (mod version {})", WorldForgeCore.name(),
                modContainer.getModInfo().getVersion());
    }
}
