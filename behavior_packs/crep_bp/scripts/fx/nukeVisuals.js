/**
 * @file Nuke cloud entity, ground shockwave ring, rim smoke puffs, and layered sound effects.
 */

import { CONFIG } from "../config.js";

/**
 * @typedef {object} NukeEffectsHandle
 * @property {() => void} despawn
 */

/**
 * Safely plays a configured sound in the dimension without throwing on unloaded positions.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} location
 * @param {{ id: string, pitch: number, volume: number }} sound
 * @returns {void}
 */
function playSafeSound(dimension, location, sound) {
  try {
    dimension.playSound(sound.id, location, {
      pitch: sound.pitch,
      volume: sound.volume,
    });
  } catch (err) {
    if (CONFIG.DEBUG) {
      console.warn(`[crep] playSound failed (${sound.id}): ${String(err)}`);
    }
  }
}

/**
 * Plays the baby creeper fuse sound at the priming entity's location.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} location
 * @returns {void}
 */
export function playFuseSound(dimension, location) {
  playSafeSound(dimension, location, CONFIG.VISUALS.sounds.fuse);
}

/**
 * Spawns the mushroom cloud entity, ground shockwave ring, rim smoke ring, and layered boom audio.
 * Returns an idempotent handle whose `despawn()` removes the cloud safely.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} location
 * @returns {NukeEffectsHandle}
 */
export function spawnNukeEffects(dimension, location) {
  /** @type {import("@minecraft/server").Entity | undefined} */
  let cloudEntity;

  try {
    cloudEntity = dimension.spawnEntity(CONFIG.IDS.nukeCloud, location);
  } catch (err) {
    if (CONFIG.DEBUG) {
      console.warn(`[crep] spawnEntity failed (${CONFIG.IDS.nukeCloud}): ${String(err)}`);
    }
  }

  try {
    dimension.spawnParticle(CONFIG.IDS.shockwaveParticle, {
      x: location.x,
      y: location.y + CONFIG.VISUALS.shockwaveYOffset,
      z: location.z,
    });
  } catch (err) {
    if (CONFIG.DEBUG) {
      console.warn(`[crep] shockwave particle failed: ${String(err)}`);
    }
  }

  const smokeCount = CONFIG.VISUALS.rimSmokeCount;
  const smokeRadius = CONFIG.VISUALS.rimSmokeRadius;
  for (let i = 0; i < smokeCount; i++) {
    const angle = (i / smokeCount) * Math.PI * 2;
    try {
      dimension.spawnParticle(CONFIG.IDS.rimSmokeParticle, {
        x: location.x + Math.cos(angle) * smokeRadius,
        y: location.y + 0.5,
        z: location.z + Math.sin(angle) * smokeRadius,
      });
    } catch (err) {
      if (CONFIG.DEBUG) {
        console.warn(`[crep] rim smoke particle #${i} failed: ${String(err)}`);
      }
    }
  }

  playSafeSound(dimension, location, CONFIG.VISUALS.sounds.boomPrimary);
  playSafeSound(dimension, location, CONFIG.VISUALS.sounds.boomLayered);

  let despawned = false;

  return {
    despawn() {
      if (despawned) {
        return;
      }
      despawned = true;

      if (!cloudEntity || !cloudEntity.isValid) {
        return;
      }

      try {
        cloudEntity.triggerEvent(CONFIG.IDS.despawnEvent);
      } catch {
        // Fallback to direct remove below if event fails.
      }

      if (cloudEntity.isValid) {
        try {
          cloudEntity.remove();
        } catch {
          // Ignore if already removed by instant_despawn.
        }
      }
    },
  };
}
