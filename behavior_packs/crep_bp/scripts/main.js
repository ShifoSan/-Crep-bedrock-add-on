/**
 * @file Thin event-wiring entrypoint for Crep v1.
 * Early-execution safe: top-level only registers event subscriptions.
 */

import { world } from "@minecraft/server";
import { CONFIG } from "./config.js";
import { handleDetonation } from "./detonation/coordinator.js";
import { cleanupDisconnectedPlayer, resetPlayerSafety } from "./fx/cutscene.js";
import { playFuseSound } from "./fx/nukeVisuals.js";

world.afterEvents.dataDrivenEntityTrigger.subscribe(
  (event) => {
    const { entity, eventId } = event;
    if (!entity || !entity.isValid) {
      return;
    }

    if (eventId === CONFIG.IDS.primeEvent) {
      playFuseSound(entity.dimension, entity.location);
    } else if (eventId === CONFIG.IDS.detonateEvent) {
      handleDetonation(entity);
    }
  },
  {
    entityTypes: [CONFIG.IDS.babyCreeper],
    eventTypes: [CONFIG.IDS.detonateEvent, CONFIG.IDS.primeEvent],
  }
);

world.afterEvents.playerSpawn.subscribe((event) => {
  resetPlayerSafety(event.player, "spawn");
});

world.afterEvents.playerLeave.subscribe((event) => {
  cleanupDisconnectedPlayer(event.playerId);
});
