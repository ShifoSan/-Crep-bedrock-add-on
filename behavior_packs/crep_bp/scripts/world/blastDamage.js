/**
 * @file Single-pass radial blast damage, linear falloff, knockback vector, and immunity checks.
 */

import { EntityDamageCause } from "@minecraft/server";
import { CONFIG } from "../config.js";

/**
 * @typedef {object} DamageConfig
 * @property {number} maxDamage
 * @property {number} radius
 * @property {number} knockbackHorizontalMax
 * @property {number} knockbackVerticalMax
 * @property {readonly string[]} excludeTypes
 * @property {readonly string[]} immuneGameModes
 */

/**
 * @typedef {object} BlastFalloff
 * @property {number} damage
 * @property {number} horizontalKnockback
 * @property {number} verticalKnockback
 */

/**
 * @typedef {object} EntityLike
 * @property {boolean} isValid
 * @property {string} typeId
 * @property {() => string} [getGameMode]
 */

/**
 * Computes linear damage and knockback falloff from `maxDamage` at distance 0 to 0 at `radius`.
 * @param {number} distance
 * @param {DamageConfig} [damageConfig]
 * @returns {BlastFalloff}
 */
export function calculateBlastFalloff(distance, damageConfig = CONFIG.DAMAGE) {
  if (
    !Number.isFinite(distance) ||
    !Number.isFinite(damageConfig.radius) ||
    damageConfig.radius <= 0 ||
    distance >= damageConfig.radius
  ) {
    return { damage: 0, horizontalKnockback: 0, verticalKnockback: 0 };
  }

  const clampedDist = Math.max(0, distance);
  const factor = 1 - clampedDist / damageConfig.radius;

  return {
    damage: damageConfig.maxDamage * factor,
    horizontalKnockback: damageConfig.knockbackHorizontalMax * factor,
    verticalKnockback: damageConfig.knockbackVerticalMax * factor,
  };
}

/**
 * Computes an outward horizontal knockback vector of magnitude `horizontalStrength`.
 * Falls back cleanly to `{ x: horizontalStrength, z: 0 }` when `from` and `to` coincide.
 * @param {{ x: number, z: number }} from
 * @param {{ x: number, z: number }} to
 * @param {number} horizontalStrength
 * @returns {{ x: number, z: number }}
 */
export function computeKnockbackVector(from, to, horizontalStrength) {
  if (!Number.isFinite(horizontalStrength) || horizontalStrength <= 0) {
    return { x: 0, z: 0 };
  }

  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const horizDist = Math.hypot(dx, dz);

  if (!Number.isFinite(horizDist) || horizDist < 1e-6) {
    return { x: horizontalStrength, z: 0 };
  }

  return {
    x: (dx / horizDist) * horizontalStrength,
    z: (dz / horizDist) * horizontalStrength,
  };
}

/**
 * Determines whether an entity should skip blast damage and knockback.
 * @param {EntityLike | null | undefined} entity
 * @param {Pick<DamageConfig, "excludeTypes" | "immuneGameModes">} [damageConfig]
 * @returns {boolean}
 */
export function isDamageImmune(entity, damageConfig = CONFIG.DAMAGE) {
  if (!entity || !entity.isValid) {
    return true;
  }

  if (damageConfig.excludeTypes.includes(entity.typeId)) {
    return true;
  }

  if (entity.typeId === "minecraft:player" && typeof entity.getGameMode === "function") {
    try {
      const mode = entity.getGameMode();
      if (damageConfig.immuneGameModes.includes(mode)) {
        return true;
      }
    } catch {
      return true;
    }
  }

  return false;
}

/**
 * Applies single-pass radial explosion damage and knockback around `center`.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} center
 * @returns {void}
 */
export function applyBlastDamage(dimension, center) {
  const entities = dimension.getEntities({
    location: center,
    maxDistance: CONFIG.DAMAGE.radius,
    excludeTypes: [...CONFIG.DAMAGE.excludeTypes],
  });

  for (const entity of entities) {
    if (isDamageImmune(entity, CONFIG.DAMAGE)) {
      continue;
    }

    let loc;
    try {
      loc = entity.location;
    } catch {
      continue;
    }

    const dist = Math.hypot(loc.x - center.x, loc.y - center.y, loc.z - center.z);
    const falloff = calculateBlastFalloff(dist, CONFIG.DAMAGE);

    if (falloff.damage <= 0 && falloff.horizontalKnockback <= 0 && falloff.verticalKnockback <= 0) {
      continue;
    }

    try {
      if (falloff.damage > 0) {
        entity.applyDamage(falloff.damage, {
          cause: EntityDamageCause.entityExplosion,
        });
      }
    } catch (err) {
      if (CONFIG.DEBUG) {
        console.warn(`[crep] applyDamage failed for ${entity.typeId}: ${String(err)}`);
      }
    }

    if (entity.isValid && (falloff.horizontalKnockback > 0 || falloff.verticalKnockback > 0)) {
      try {
        const horiz = computeKnockbackVector(center, loc, falloff.horizontalKnockback);
        entity.applyKnockback(horiz, falloff.verticalKnockback);
      } catch (err) {
        if (CONFIG.DEBUG) {
          console.warn(`[crep] applyKnockback failed for ${entity.typeId}: ${String(err)}`);
        }
      }
    }
  }
}
