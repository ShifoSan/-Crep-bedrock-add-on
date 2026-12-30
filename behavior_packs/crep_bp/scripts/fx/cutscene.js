/**
 * @file Single owner of per-player detonation cutscene camera, fog, input locks, and cleanup.
 */

import { CameraShakeType, EasingType, InputPermissionCategory, system } from "@minecraft/server";
import { CONFIG } from "../config.js";

/**
 * @typedef {object} CutsceneEntry
 * @property {string} playerId
 * @property {number[]} timerIds
 * @property {import("@minecraft/server").Player | undefined} player
 * @property {boolean} fogPushed
 * @property {boolean} inputLocked
 * @property {boolean} cameraActive
 */

/**
 * @typedef {object} TrackerDeps
 * @property {(playerId: string, entry: CutsceneEntry) => void} [onEnter]
 * @property {(playerId: string, reason: string, entry: CutsceneEntry) => void} [onFinish]
 */

/**
 * @typedef {object} CutsceneStateTracker
 * @property {(playerId: string, onStacked?: (entry: CutsceneEntry) => void) => boolean} tryEnter
 * @property {(playerId: string, reason?: string) => boolean} finish
 * @property {(playerId: string) => boolean} isActive
 * @property {() => number} activeCount
 * @property {(playerId: string) => CutsceneEntry | undefined} get
 */

/**
 * @typedef {object} SightlineResult
 * @property {import("@minecraft/server").Vector3} location
 * @property {{ x: number, z: number }} direction
 * @property {number} clearDistance
 * @property {boolean} unobstructed
 */

/**
 * Creates a pure per-player active cutscene tracker with idempotent single-owner teardown.
 * Overlapping triggers invoke `onStacked` instead of resetting timers or re-locking inputs.
 * @param {TrackerDeps} [deps]
 * @returns {CutsceneStateTracker}
 */
export function createCutsceneStateTracker(deps = {}) {
  /** @type {Map<string, CutsceneEntry>} */
  const active = new Map();

  return {
    tryEnter(playerId, onStacked) {
      const existing = active.get(playerId);
      if (existing) {
        if (onStacked) {
          onStacked(existing);
        }
        return false;
      }

      /** @type {CutsceneEntry} */
      const entry = {
        playerId,
        timerIds: [],
        player: undefined,
        fogPushed: false,
        inputLocked: false,
        cameraActive: false,
      };
      active.set(playerId, entry);

      if (deps.onEnter) {
        deps.onEnter(playerId, entry);
      }

      return true;
    },

    finish(playerId, reason = "complete") {
      const entry = active.get(playerId);
      if (!entry) {
        return false;
      }

      // Remove before invoking teardown callbacks to guarantee strict idempotency.
      active.delete(playerId);

      if (deps.onFinish) {
        deps.onFinish(playerId, reason, entry);
      }

      return true;
    },

    isActive(playerId) {
      return active.has(playerId);
    },

    activeCount() {
      return active.size;
    },

    get(playerId) {
      return active.get(playerId);
    },
  };
}

/** @type {readonly { x: number, z: number }[]} */
const CARDINAL_DIRS = Object.freeze([
  Object.freeze({ x: 0, z: 1 }),
  Object.freeze({ x: 0, z: -1 }),
  Object.freeze({ x: 1, z: 0 }),
  Object.freeze({ x: -1, z: 0 }),
]);

/**
 * Evaluates 4 cardinal sightlines (`+Z`, `-Z`, `+X`, `-X`) from `center + (0, 2, 0)`
 * to an aerial camera offset and returns the clearest line (backed off 2 blocks if blocked).
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} center
 * @param {number} [backDist]
 * @param {number} [upDist]
 * @returns {SightlineResult}
 */
export function pickClearSightline(
  dimension,
  center,
  backDist = CONFIG.CUTSCENE.cameraBackDist,
  upDist = CONFIG.CUTSCENE.cameraUpDist
) {
  const origin = { x: center.x, y: center.y + 2, z: center.z };

  /** @type {SightlineResult | null} */
  let bestBlocked = null;

  for (const dir of CARDINAL_DIRS) {
    const target = {
      x: center.x + dir.x * backDist,
      y: center.y + upDist,
      z: center.z + dir.z * backDist,
    };

    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dz = target.z - origin.z;
    const totalDist = Math.hypot(dx, dy, dz);

    if (!Number.isFinite(totalDist) || totalDist < 1e-6) {
      continue;
    }

    const rayDir = {
      x: dx / totalDist,
      y: dy / totalDist,
      z: dz / totalDist,
    };

    /** @type {import("@minecraft/server").BlockRaycastHit | undefined} */
    let hit;
    try {
      hit = dimension.getBlockFromRay(origin, rayDir, {
        maxDistance: totalDist,
        includeLiquidBlocks: false,
        includePassableBlocks: false,
      });
    } catch {
      hit = undefined;
    }

    if (!hit) {
      return {
        location: target,
        direction: dir,
        clearDistance: totalDist,
        unobstructed: true,
      };
    }

    const hitDist = Math.hypot(
      hit.faceLocation.x - origin.x,
      hit.faceLocation.y - origin.y,
      hit.faceLocation.z - origin.z
    );
    const safeDist = hitDist > 2 ? hitDist - 2 : Math.max(0.5, hitDist * 0.5);

    if (!bestBlocked || hitDist > bestBlocked.clearDistance) {
      bestBlocked = {
        location: {
          x: origin.x + rayDir.x * safeDist,
          y: origin.y + rayDir.y * safeDist,
          z: origin.z + rayDir.z * safeDist,
        },
        direction: dir,
        clearDistance: hitDist,
        unobstructed: false,
      };
    }
  }

  if (bestBlocked) {
    return bestBlocked;
  }

  return {
    location: {
      x: center.x,
      y: center.y + upDist,
      z: center.z + backDist,
    },
    direction: { x: 0, z: 1 },
    clearDistance: Math.hypot(backDist, upDist),
    unobstructed: true,
  };
}

/**
 * Safely clears all camera, fog, and input-permission overrides on a player handle.
 * Each operation is isolated so one error cannot prevent unlocking the rest.
 * @param {import("@minecraft/server").Player | undefined} player
 * @returns {void}
 */
function restorePlayerOverrides(player) {
  if (!player || !player.isValid) {
    return;
  }

  try {
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, true);
  } catch {
    // Ignore if player left or handle invalidated mid-teardown.
  }

  try {
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Camera, true);
  } catch {
    // Ignore if player left or handle invalidated mid-teardown.
  }

  try {
    player.fogSettings.remove(CONFIG.IDS.blastFogTag);
  } catch {
    // Ignore if fog tag is already cleared or entity invalid.
  }

  try {
    player.camera.clear();
  } catch {
    // Ignore if camera is unavailable during transition/disconnect.
  }

  try {
    player.camera.stopShaking();
  } catch {
    // Ignore if no active shake or entity invalid.
  }
}

/**
 * Cancels all scheduled timeout IDs stored in a cutscene entry.
 * @param {CutsceneEntry} entry
 * @returns {void}
 */
function clearEntryTimers(entry) {
  for (const timerId of entry.timerIds) {
    try {
      system.clearRun(timerId);
    } catch {
      // Ignore already-completed timers.
    }
  }
  entry.timerIds.length = 0;
}

/** @type {CutsceneStateTracker} */
const activeCutscenes = createCutsceneStateTracker({
  onFinish(_playerId, reason, entry) {
    clearEntryTimers(entry);
    if (reason !== "disconnect") {
      restorePlayerOverrides(entry.player);
    }
    entry.player = undefined;
    entry.fogPushed = false;
    entry.inputLocked = false;
    entry.cameraActive = false;

    if (CONFIG.DEBUG) {
      console.warn(`[crep] cutscene finished (${reason})`);
    }
  },
});

/**
 * Plays a short positional fade flash on the player's camera.
 * @param {import("@minecraft/server").Player} player
 * @param {{ color: { red: number, green: number, blue: number }, fadeInTime: number, holdTime: number, fadeOutTime: number }} fadeCfg
 * @returns {void}
 */
function triggerFade(player, fadeCfg) {
  try {
    player.camera.fade({
      fadeColor: fadeCfg.color,
      fadeTime: {
        fadeInTime: fadeCfg.fadeInTime,
        holdTime: fadeCfg.holdTime,
        fadeOutTime: fadeCfg.fadeOutTime,
      },
    });
  } catch {
    // Ignore transient camera errors on invalid player.
  }
}

/**
 * Applies the stacked shake intensity used when another Crep detonates mid-cutscene.
 * @param {import("@minecraft/server").Player} player
 * @returns {void}
 */
function applyStackedShake(player) {
  if (!player.isValid) {
    return;
  }
  try {
    player.camera.addShake({
      duration: CONFIG.CUTSCENE.shake.stackedDuration,
      intensity: CONFIG.CUTSCENE.shake.stackedIntensity,
      type: CameraShakeType.Positional,
    });
  } catch {
    // Ignore transient camera errors.
  }
}

/**
 * Starts the aerial detonation cutscene for an eligible player.
 * If a cutscene is already active for that player, only triggers a stacked shake.
 * @param {import("@minecraft/server").Player} player
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} center
 * @returns {boolean} True if a new cutscene started, false if skipped or stacked.
 */
export function playCutscene(player, dimension, center) {
  if (!player || !player.isValid) {
    return false;
  }

  const playerId = player.id;
  const entered = activeCutscenes.tryEnter(playerId, () => {
    applyStackedShake(player);
  });

  if (!entered) {
    return false;
  }

  const entry = activeCutscenes.get(playerId);
  if (!entry) {
    return false;
  }
  entry.player = player;

  const centerSnapshot = { x: center.x, y: center.y, z: center.z };

  // Immediate warm flash to conceal the camera cut at tick 3.
  triggerFade(player, CONFIG.CUTSCENE.initialFlash);

  const showTimer = system.runTimeout(() => {
    if (!activeCutscenes.isActive(playerId) || !player.isValid) {
      activeCutscenes.finish(playerId, "invalid");
      return;
    }

    const sightline = pickClearSightline(
      dimension,
      centerSnapshot,
      CONFIG.CUTSCENE.cameraBackDist,
      CONFIG.CUTSCENE.cameraUpDist
    );

    try {
      player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, false);
      player.inputPermissions.setPermissionCategory(InputPermissionCategory.Camera, false);
      entry.inputLocked = true;
    } catch {
      // Proceed to safety cleanup on error.
      activeCutscenes.finish(playerId, "error");
      return;
    }

    try {
      player.fogSettings.push(CONFIG.IDS.blastFog, CONFIG.IDS.blastFogTag);
      entry.fogPushed = true;
    } catch {
      // Fog failure must not block or leak input locks.
    }

    const faceTarget = {
      x: centerSnapshot.x,
      y: centerSnapshot.y + CONFIG.CUTSCENE.cameraLookYOffsetStart,
      z: centerSnapshot.z,
    };

    try {
      player.camera.setCamera("minecraft:free", {
        location: sightline.location,
        facingLocation: faceTarget,
      });
      entry.cameraActive = true;
    } catch {
      activeCutscenes.finish(playerId, "error");
      return;
    }

    try {
      player.camera.addShake({
        duration: CONFIG.CUTSCENE.shake.duration,
        intensity: CONFIG.CUTSCENE.shake.intensity,
        type: CameraShakeType.Positional,
      });
    } catch {
      // Ignore shake errors.
    }

    if (sightline.unobstructed && CONFIG.CUTSCENE.cameraPullBackExtra > 0) {
      const pullTimer = system.runTimeout(() => {
        if (!activeCutscenes.isActive(playerId) || !player.isValid) {
          return;
        }
        try {
          player.camera.setCamera("minecraft:free", {
            location: {
              x: sightline.location.x + sightline.direction.x * CONFIG.CUTSCENE.cameraPullBackExtra,
              y: sightline.location.y,
              z: sightline.location.z + sightline.direction.z * CONFIG.CUTSCENE.cameraPullBackExtra,
            },
            facingLocation: {
              x: centerSnapshot.x,
              y: centerSnapshot.y + CONFIG.CUTSCENE.cameraLookYOffsetEnd,
              z: centerSnapshot.z,
            },
            easeOptions: {
              easeTime: CONFIG.CUTSCENE.cameraEaseSeconds,
              easeType: EasingType.OutCubic,
            },
          });
        } catch {
          // Ignore camera pull-back errors; restore tick still cleans up.
        }
      }, 1);
      entry.timerIds.push(pullTimer);
    }
  }, CONFIG.CUTSCENE.showStartTick);

  const blinkTimer = system.runTimeout(() => {
    if (!activeCutscenes.isActive(playerId) || !player.isValid) {
      return;
    }
    triggerFade(player, CONFIG.CUTSCENE.returnBlink);
  }, CONFIG.CUTSCENE.returnBlinkTick);

  const restoreTimer = system.runTimeout(() => {
    activeCutscenes.finish(playerId, "complete");
  }, CONFIG.CUTSCENE.restoreTick);

  const safetyTimer = system.runTimeout(() => {
    activeCutscenes.finish(playerId, "timeout");
  }, CONFIG.CUTSCENE.safetyTimeoutTicks);

  entry.timerIds.push(showTimer, blinkTimer, restoreTimer, safetyTimer);
  return true;
}

/**
 * Roofed detonation reaction: flash and positional shake without camera pull or input lock.
 * @param {import("@minecraft/server").Player} player
 * @returns {void}
 */
export function playLocalReaction(player) {
  if (!player || !player.isValid) {
    return;
  }

  triggerFade(player, CONFIG.CUTSCENE.initialFlash);

  try {
    player.camera.addShake({
      duration: CONFIG.CUTSCENE.shake.duration * 0.6,
      intensity: CONFIG.CUTSCENE.shake.intensity * 0.75,
      type: CameraShakeType.Positional,
    });
  } catch {
    // Ignore transient camera errors.
  }
}

/**
 * Safely releases cutscene state and restores camera, fog, and input overrides on spawn/respawn.
 * @param {import("@minecraft/server").Player} player
 * @param {string} [reason]
 * @returns {void}
 */
export function resetPlayerSafety(player, reason = "respawn") {
  if (!player || !player.isValid) {
    return;
  }

  const finishedActive = activeCutscenes.finish(player.id, reason);
  if (!finishedActive) {
    // Also clear any stale state surviving reconnect/reload.
    restorePlayerOverrides(player);
  }
}

/**
 * Clears active cutscene tracking and timers when a player disconnects.
 * @param {string} playerId
 * @returns {void}
 */
export function cleanupDisconnectedPlayer(playerId) {
  activeCutscenes.finish(playerId, "disconnect");
}
