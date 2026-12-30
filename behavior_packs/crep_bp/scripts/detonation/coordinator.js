/**
 * @file Detonation orchestrator coordinating VFX, cutscene/local reactions, crater queuing, and post-blink damage.
 * Never performs per-detonation camera, fog, or input teardown (owned exclusively by cutscene.js).
 */

import { system, world } from "@minecraft/server";
import { CONFIG } from "../config.js";
import { playCutscene, playLocalReaction } from "../fx/cutscene.js";
import { spawnNukeEffects } from "../fx/nukeVisuals.js";
import { applyBlastDamage } from "../world/blastDamage.js";
import { enqueueCrater } from "../world/craterJob.js";

/**
 * Checks whether a solid ceiling sits above `center` within `CONFIG.CUTSCENE.roofCheckHeight`.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} center
 * @returns {boolean}
 */
export function isUnderSolidRoof(dimension, center) {
  try {
    const hit = dimension.getBlockFromRay(
      { x: center.x, y: center.y + 1, z: center.z },
      { x: 0, y: 1, z: 0 },
      {
        maxDistance: CONFIG.CUTSCENE.roofCheckHeight,
        includeLiquidBlocks: false,
        includePassableBlocks: false,
      }
    );
    return hit !== undefined;
  } catch {
    return false;
  }
}

/**
 * Handles a `crep:detonate` event for a valid baby creeper entity.
 * @param {import("@minecraft/server").Entity} entity
 * @returns {void}
 */
export function handleDetonation(entity) {
  if (!entity || !entity.isValid) {
    return;
  }

  const dimension = entity.dimension;
  const location = {
    x: entity.location.x,
    y: entity.location.y,
    z: entity.location.z,
  };

  try {
    entity.remove();
  } catch {
    // Ignore if removed by another trigger on the same tick.
  }

  const vfxHandle = spawnNukeEffects(dimension, location);
  const roofed = isUnderSolidRoof(dimension, location);

  /** @type {import("@minecraft/server").Player[]} */
  let nearbyPlayers = [];
  try {
    nearbyPlayers = dimension.getPlayers({
      location,
      maxDistance: CONFIG.CUTSCENE.triggerRadius,
    });
  } catch (err) {
    if (CONFIG.DEBUG) {
      console.warn(`[crep] getPlayers failed: ${String(err)}`);
    }
  }

  for (const player of nearbyPlayers) {
    if (!player.isValid) {
      continue;
    }

    let mode;
    try {
      mode = player.getGameMode();
    } catch {
      continue;
    }

    if (!CONFIG.CUTSCENE.eligibleGameModes.includes(mode)) {
      continue;
    }

    if (roofed) {
      playLocalReaction(player);
    } else {
      playCutscene(player, dimension, location);
    }
  }

  if (world.gameRules.mobGriefing) {
    enqueueCrater(dimension, location);
  }

  system.runTimeout(() => {
    vfxHandle.despawn();
  }, CONFIG.VISUALS.cloudDespawnTick);

  system.runTimeout(() => {
    applyBlastDamage(dimension, location);
  }, CONFIG.CUTSCENE.endTick);
}
