/**
 * @file Centralized, frozen configuration constants for the Crep v1 Behavior Pack.
 */

/**
 * Entity, event, particle, and fog identifiers.
 */
export const IDS = Object.freeze({
  babyCreeper: "crep:baby_creeper",
  nukeCloud: "crep:nuke_cloud",
  detonateEvent: "crep:detonate",
  primeEvent: "crep:start_priming",
  despawnEvent: "crep:despawn",
  shockwaveParticle: "crep:nuke_shockwave",
  rimSmokeParticle: "crep:nuke_rim_smoke",
  blastFog: "crep:blast_fog",
  blastFogTag: "crep_blast_fog",
});

/**
 * Toggle verbose diagnostic logging (must remain false for release).
 * @type {boolean}
 */
export const DEBUG = false;

/**
 * Ellipsoid crater carving parameters and excluded block IDs.
 */
export const CRATER = Object.freeze({
  radiusXZ: 11,
  depthY: 12,
  upperHeightCap: 4,
  jitterAmplitude: 0.14,
  sliceTicksTarget: 20,
  stripsPerYield: 30,
  excludeBlockTypes: Object.freeze([
    // Unbreakable / protected blocks
    "minecraft:bedrock",
    "minecraft:barrier",
    "minecraft:obsidian",
    "minecraft:crying_obsidian",
    "minecraft:portal",
    "minecraft:end_portal",
    "minecraft:end_portal_frame",
    "minecraft:end_gateway",
    "minecraft:command_block",
    "minecraft:repeating_command_block",
    "minecraft:chain_command_block",
    "minecraft:structure_block",
    "minecraft:jigsaw",
    // Fluids
    "minecraft:water",
    "minecraft:flowing_water",
    "minecraft:lava",
    "minecraft:flowing_lava",
    "minecraft:bubble_column",
  ]),
});

/**
 * Post-cutscene radial blast damage and knockback configuration.
 */
export const DAMAGE = Object.freeze({
  maxDamage: 60,
  radius: 22,
  knockbackHorizontalMax: 3.4,
  knockbackVerticalMax: 1.35,
  excludeTypes: Object.freeze(["minecraft:item", "minecraft:xp_orb", "crep:nuke_cloud"]),
  immuneGameModes: Object.freeze(["Creative", "Spectator"]),
});

/**
 * Cutscene camera, fade, shake, and timeline configuration.
 */
export const CUTSCENE = Object.freeze({
  triggerRadius: 48,
  cameraBackDist: 36,
  cameraUpDist: 26,
  cameraPullBackExtra: 5,
  cameraEaseSeconds: 1.55,
  initialFlash: Object.freeze({
    color: Object.freeze({ red: 1.0, green: 0.72, blue: 0.35 }),
    fadeInTime: 0.05,
    holdTime: 0.18,
    fadeOutTime: 0.45,
  }),
  returnBlink: Object.freeze({
    color: Object.freeze({ red: 0.12, green: 0.08, blue: 0.06 }),
    fadeInTime: 0.12,
    holdTime: 0.18,
    fadeOutTime: 0.25,
  }),
  shake: Object.freeze({
    duration: 1.6,
    intensity: 0.65,
    stackedIntensity: 0.85,
    stackedDuration: 0.6,
  }),
  showStartTick: 3,
  returnBlinkTick: 35,
  restoreTick: 39,
  endTick: 44,
  safetyTimeoutTicks: 80,
  roofCheckHeight: 14,
  eligibleGameModes: Object.freeze(["Survival", "Adventure"]),
});

/**
 * Visual effects and layered sound settings.
 */
export const VISUALS = Object.freeze({
  cloudDespawnTick: 39,
  rimSmokeCount: 8,
  rimSmokeRadius: 11.5,
  shockwaveYOffset: 0.1,
  sounds: Object.freeze({
    boomPrimary: Object.freeze({ id: "random.explode", pitch: 0.55, volume: 4.0 }),
    boomLayered: Object.freeze({ id: "ambient.weather.thunder", pitch: 0.65, volume: 2.5 }),
    fuse: Object.freeze({ id: "random.fuse", pitch: 1.15, volume: 1.2 }),
  }),
});

/**
 * Combined frozen configuration object.
 */
export const CONFIG = Object.freeze({
  IDS,
  DEBUG,
  CRATER,
  DAMAGE,
  CUTSCENE,
  VISUALS,
});
