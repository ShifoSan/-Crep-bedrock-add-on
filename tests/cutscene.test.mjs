import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

const scheduler = {
  now: 0,
  nextId: 1,
  timers: new Map(),
  reset() {
    this.now = 0;
    this.nextId = 1;
    this.timers.clear();
  },
  runTimeout(cb, tickDelay = 0) {
    const id = this.nextId++;
    this.timers.set(id, { cb, fireAt: this.now + tickDelay });
    return id;
  },
  clearRun(id) {
    this.timers.delete(id);
  },
  advanceTo(targetTick) {
    while (true) {
      let nextEntry = null;
      let nextId = null;
      for (const [id, entry] of this.timers.entries()) {
        if (entry.fireAt <= targetTick) {
          if (!nextEntry || entry.fireAt < nextEntry.fireAt || (entry.fireAt === nextEntry.fireAt && id < nextId)) {
            nextEntry = entry;
            nextId = id;
          }
        }
      }
      if (!nextEntry || nextId === null) {
        this.now = targetTick;
        break;
      }
      this.timers.delete(nextId);
      this.now = nextEntry.fireAt;
      nextEntry.cb();
    }
  },
};
globalThis.__crepCutsceneScheduler = scheduler;

const mockServerSource = `
export const CameraShakeType = {
  Positional: "Positional",
  Rotational: "Rotational",
};

export const InputPermissionCategory = {
  Camera: 1,
  Movement: 2,
};

export const system = {
  runTimeout(cb, tickDelay) {
    return globalThis.__crepCutsceneScheduler.runTimeout(cb, tickDelay);
  },
  clearRun(id) {
    globalThis.__crepCutsceneScheduler.clearRun(id);
  },
};
`;

register(
  `data:text/javascript,${encodeURIComponent(`
    const MOCK_URL = "mock:@minecraft/server";
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === "@minecraft/server") {
        return { url: MOCK_URL, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    }
    export async function load(url, context, nextLoad) {
      if (url === MOCK_URL) {
        return {
          format: "module",
          source: ${JSON.stringify(mockServerSource)},
          shortCircuit: true,
        };
      }
      return nextLoad(url, context);
    }
  `)}`,
);

const { CONFIG } = await import("../behavior_packs/crep_bp/scripts/config.js");
const {
  cleanupDisconnectedPlayer,
  createCutsceneStateTracker,
  pickClearSightline,
  playCutscene,
  playLocalReaction,
  resetPlayerSafety,
} = await import("../behavior_packs/crep_bp/scripts/fx/cutscene.js");

function createMockPlayer(id = "player-1") {
  const calls = [];
  return {
    id,
    isValid: true,
    calls,
    inputPermissions: {
      setPermissionCategory(category, enabled) {
        calls.push({ op: "input", category, enabled });
      },
    },
    fogSettings: {
      push(fogId, tag) {
        calls.push({ op: "fogPush", fogId, tag });
        return 1;
      },
      remove(tag) {
        calls.push({ op: "fogRemove", tag });
        return true;
      },
    },
    camera: {
      fade(opts) {
        calls.push({ op: "fade", opts });
      },
      setCamera(preset, opts) {
        calls.push({ op: "setCamera", preset, opts });
      },
      addShake(opts) {
        calls.push({ op: "addShake", opts });
      },
      clear() {
        calls.push({ op: "cameraClear" });
      },
      stopShaking() {
        calls.push({ op: "stopShaking" });
      },
    },
  };
}

function createClearDimension() {
  return {
    getBlockFromRay() {
      return undefined;
    },
  };
}

test("createCutsceneStateTracker prevents chain-locking and fires stacked shake callback", () => {
  const entered = [];
  const finished = [];
  const stacked = [];
  const tracker = createCutsceneStateTracker({
    onEnter(playerId) {
      entered.push(playerId);
    },
    onFinish(playerId, reason) {
      finished.push([playerId, reason]);
    },
  });

  assert.equal(tracker.tryEnter("p1", () => stacked.push("first")), true);
  assert.equal(tracker.isActive("p1"), true);
  assert.equal(tracker.activeCount(), 1);

  const firstEntry = tracker.get("p1");
  firstEntry.timerIds.push(101, 102);

  // Second Crep detonates mid-cutscene: must not replace entry or reset timers.
  assert.equal(tracker.tryEnter("p1", (entry) => stacked.push(entry.timerIds.length)), false);
  assert.deepEqual(stacked, [2]);
  assert.equal(tracker.get("p1"), firstEntry);
  assert.deepEqual(entered, ["p1"]);
  assert.equal(tracker.activeCount(), 1);

  // Teardown and strictly idempotent double-cleanup.
  assert.equal(tracker.finish("p1", "complete"), true);
  assert.equal(tracker.finish("p1", "timeout"), false);
  assert.equal(tracker.isActive("p1"), false);
  assert.equal(tracker.activeCount(), 0);
  assert.deepEqual(finished, [["p1", "complete"]]);
});

test("createCutsceneStateTracker handles timeout, respawn, and disconnect reasons cleanly", () => {
  for (const reason of ["complete", "timeout", "respawn", "disconnect"]) {
    const seen = [];
    const tracker = createCutsceneStateTracker({
      onFinish(playerId, r) {
        seen.push(`${playerId}:${r}`);
      },
    });
    assert.equal(tracker.tryEnter("p2"), true);
    assert.equal(tracker.finish("p2", reason), true);
    assert.equal(tracker.finish("p2", "duplicate"), false);
    assert.deepEqual(seen, [`p2:${reason}`]);
  }
});

test("playCutscene stacks shake on overlapping detonation and restores cleanly at restoreTick", () => {
  scheduler.reset();
  const player = createMockPlayer("p-stack");
  const dimension = createClearDimension();
  const center = { x: 0, y: 64, z: 0 };

  assert.equal(playCutscene(player, dimension, center), true);
  assert.equal(player.calls.filter((c) => c.op === "fade").length, 1);

  // Overlapping blast before tick 3: must invoke stacked shake only, no extra lock/fade.
  assert.equal(playCutscene(player, dimension, { x: 3, y: 64, z: 2 }), false);
  const stackedShakes = player.calls.filter((c) => c.op === "addShake");
  assert.equal(stackedShakes.length, 1);
  assert.equal(stackedShakes[0].opts.intensity, CONFIG.CUTSCENE.shake.stackedIntensity);
  assert.equal(stackedShakes[0].opts.duration, CONFIG.CUTSCENE.shake.stackedDuration);
  assert.equal(player.calls.filter((c) => c.op === "fade").length, 1);

  // Tick 3: lock Movement & Camera, push blast fog, snap free camera, start shake.
  scheduler.advanceTo(CONFIG.CUTSCENE.showStartTick);
  assert.equal(
    player.calls.filter((c) => c.op === "input" && c.enabled === false).length,
    2,
  );
  assert.equal(
    player.calls.filter((c) => c.op === "fogPush" && c.fogId === CONFIG.IDS.blastFog).length,
    1,
  );
  assert.equal(
    player.calls.filter((c) => c.op === "setCamera" && c.preset === "minecraft:free").length,
    1,
  );

  // Overlapping blast mid-aerial: still only fires stacked shake.
  assert.equal(playCutscene(player, dimension, { x: -2, y: 64, z: -2 }), false);
  assert.equal(player.calls.filter((c) => c.op === "input" && c.enabled === false).length, 2);

  // Tick 35: return blink fade.
  scheduler.advanceTo(CONFIG.CUTSCENE.returnBlinkTick);
  assert.equal(player.calls.filter((c) => c.op === "fade").length, 2);

  // Tick 39: single-owner restore clears locks, fog, camera, shake, and cancels safety timer.
  scheduler.advanceTo(CONFIG.CUTSCENE.restoreTick);
  assert.equal(
    player.calls.filter((c) => c.op === "input" && c.enabled === true).length,
    2,
  );
  assert.equal(player.calls.filter((c) => c.op === "fogRemove").length, 1);
  assert.equal(player.calls.filter((c) => c.op === "cameraClear").length, 1);
  assert.equal(player.calls.filter((c) => c.op === "stopShaking").length, 1);
  assert.equal(scheduler.timers.size, 0, "safety timer should be cleared after normal finish");

  // Double-cleanup via safety timeout tick or respawn is strictly idempotent for active tracker.
  scheduler.advanceTo(CONFIG.CUTSCENE.safetyTimeoutTicks);
  assert.equal(player.calls.filter((c) => c.op === "cameraClear").length, 1);
});

test("resetPlayerSafety and cleanupDisconnectedPlayer release active cutscenes idempotently", () => {
  scheduler.reset();
  const respawning = createMockPlayer("p-respawn");
  const dimension = createClearDimension();

  assert.equal(playCutscene(respawning, dimension, { x: 0, y: 64, z: 0 }), true);
  scheduler.advanceTo(CONFIG.CUTSCENE.showStartTick);
  resetPlayerSafety(respawning, "respawn");

  assert.equal(scheduler.timers.size, 0, "respawn reset must cancel all cutscene timers");
  assert.equal(respawning.calls.filter((c) => c.op === "cameraClear").length, 1);
  assert.equal(respawning.calls.filter((c) => c.op === "fogRemove").length, 1);
  assert.equal(
    respawning.calls.filter((c) => c.op === "input" && c.enabled === true).length,
    2,
  );

  // Disconnect cleanup cancels timers without calling entity APIs.
  const leaver = createMockPlayer("p-leave");
  assert.equal(playCutscene(leaver, dimension, { x: 0, y: 64, z: 0 }), true);
  const callsBeforeLeave = leaver.calls.length;
  cleanupDisconnectedPlayer(leaver.id);
  cleanupDisconnectedPlayer(leaver.id); // idempotent second call
  assert.equal(scheduler.timers.size, 0, "disconnect cleanup must cancel all timers");
  assert.equal(leaver.calls.length, callsBeforeLeave, "disconnect must not mutate player handle");
});

test("playLocalReaction fires flash and shake without camera pull or input lock", () => {
  const player = createMockPlayer("p-roof");
  playLocalReaction(player);
  assert.equal(player.calls.filter((c) => c.op === "fade").length, 1);
  assert.equal(player.calls.filter((c) => c.op === "addShake").length, 1);
  assert.equal(player.calls.filter((c) => c.op === "setCamera").length, 0);
  assert.equal(player.calls.filter((c) => c.op === "input").length, 0);
  assert.equal(player.calls.filter((c) => c.op === "fogPush").length, 0);
});

test("pickClearSightline selects unobstructed line or backs off 2 blocks along longest blocked ray", () => {
  const clear = pickClearSightline(createClearDimension(), { x: 0, y: 64, z: 0 }, 36, 26);
  assert.equal(clear.unobstructed, true);
  assert.deepEqual(clear.direction, { x: 0, z: 1 });

  const blockedDim = {
    getBlockFromRay(origin, rayDir) {
      // Make +X ray travel farthest (18 blocks) before hitting a wall.
      const dist = rayDir.x > 0.5 ? 18 : 6;
      return {
        faceLocation: {
          x: origin.x + rayDir.x * dist,
          y: origin.y + rayDir.y * dist,
          z: origin.z + rayDir.z * dist,
        },
      };
    },
  };
  const best = pickClearSightline(blockedDim, { x: 0, y: 64, z: 0 }, 36, 26);
  assert.equal(best.unobstructed, false);
  assert.deepEqual(best.direction, { x: 1, z: 0 });
  assert.ok(Math.abs(best.clearDistance - 18) < 1e-6);
  const actualBackoffDist = Math.hypot(
    best.location.x - 0,
    best.location.y - 66,
    best.location.z - 0,
  );
  assert.ok(
    Math.abs(actualBackoffDist - 16) < 1e-6,
    `expected 2-block backoff (16), got ${actualBackoffDist}`,
  );
});
