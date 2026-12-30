/**
 * @file Centralized, frozen configuration constants for the Crep v2 Behavior Pack.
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
  // ~637-660 strips / 18 stripsPerYield = ~36-37 yields (~1.8-1.85s), smooth within the 3.4s cutaway.
  sliceTicksTarget: 36,
  stripsPerYield: 18,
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
 * Synced to `crep.nuke_blast` (6.635s): 0.00-0.24s ramp, 0.25-1.75s roar, 1.75-4.00s heavy rumble, 4.00-6.64s tail.
 */
export const CUTSCENE = Object.freeze({
  triggerRadius: 48,
  // Hero low-angle shot: back 40 -> 46, up 14 (3D dist 42.38 -> 48.08 <= 52 for 4-chunk mobile).
  cameraBackDist: 40,
  cameraUpDist: 14,
  cameraPullBackExtra: 6,
  cameraLookYOffsetStart: 22,
  cameraLookYOffsetEnd: 30,
  cameraEaseSeconds: 3.2,
  initialFlash: Object.freeze({
    color: Object.freeze({ red: 1.0, green: 0.72, blue: 0.35 }),
    fadeInTime: 0.05,
    holdTime: 0.2,
    fadeOutTime: 0.55,
  }),
  returnBlink: Object.freeze({
    color: Object.freeze({ red: 0.12, green: 0.08, blue: 0.06 }),
    // Peak darkness covers ticks [71, 76] (3.55s-3.80s); fadeOut completes at tick 80 (4.00s).
    fadeInTime: 0.15,
    holdTime: 0.25,
    fadeOutTime: 0.2,
  }),
  shake: Object.freeze({
    duration: 3.35,
    intensity: 0.65,
    stackedIntensity: 0.85,
    stackedDuration: 0.8,
  }),
  showStartTick: 3,
  returnBlinkTick: 68,
  restoreTick: 74,
  endTick: 80,
  safetyTimeoutTicks: 140,
  roofCheckHeight: 14,
  eligibleGameModes: Object.freeze(["Survival", "Adventure"]),
});

/**
 * Visual effects and sound settings.
 */
export const VISUALS = Object.freeze({
  cloudDespawnTick: 73,
  rimSmokeCount: 8,
  rimSmokeRadius: 11.5,
  shockwaveYOffset: 0.1,
  sounds: Object.freeze({
    // Mastered mono 11,025 Hz SFX (peak +0.55 dBFS, min_distance 48 / max_distance 160); keep volume at 1.0 to avoid clipping.
    boomPrimary: Object.freeze({ id: "crep.nuke_blast", pitch: 1.0, volume: 1.0 }),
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
