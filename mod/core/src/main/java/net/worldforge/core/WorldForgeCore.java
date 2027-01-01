package net.worldforge.core;

/**
 * Entry point of the pure-Java simulation core.
 *
 * <p>M0 stub: this module deliberately has no Minecraft or NeoForge dependency so the
 * simulation (event log, snapshots, rollback, export) can be unit-tested on a plain JVM.
 * The real core is built from M1 on.
 */
public final class WorldForgeCore {
    /** Identifier shared by the core and the NeoForge mod. */
    public static final String MOD_ID = "worldforge";

    private WorldForgeCore() {}

    /** Human-readable name of the core, used in logs. */
    public static String name() {
        return "WorldForge core";
    }
}
