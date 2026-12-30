/**
 * @file Ellipsoid crater slice computation, FIFO crater job queue, and chunk-safe carving.
 * Intentionally contains zero camera, VFX, or cutscene imports.
 */

import { BlockVolume, system } from "@minecraft/server";
import { CONFIG } from "../config.js";

/**
 * @typedef {object} CraterConfig
 * @property {number} radiusXZ
 * @property {number} depthY
 * @property {number} upperHeightCap
 * @property {number} jitterAmplitude
 * @property {number} stripsPerYield
 * @property {readonly string[]} excludeBlockTypes
 */

/**
 * @typedef {object} HeightRange
 * @property {number} min
 * @property {number} max
 */

/**
 * @typedef {object} CraterStrip
 * @property {number} y
 * @property {number} z
 * @property {number} xMin
 * @property {number} xMax
 */

/**
 * @typedef {object} CraterJob
 * @property {import("@minecraft/server").Dimension} dimension
 * @property {import("@minecraft/server").Vector3} center
 */

/**
 * @typedef {object} CraterQueue
 * @property {(job: CraterJob) => void} enqueue
 * @property {() => number} size
 * @property {() => boolean} isRunning
 */

/**
 * Checks whether a block type ID should be preserved during crater carving.
 * @param {string} typeId
 * @param {readonly string[] | ReadonlySet<string>} [excluded]
 * @returns {boolean}
 */
export function isExcludedBlockType(typeId, excluded = CONFIG.CRATER.excludeBlockTypes) {
  if (excluded instanceof Set) {
    return excluded.has(typeId);
  }
  return Array.isArray(excluded) && excluded.includes(typeId);
}

/**
 * Deterministic 32-bit integer hash mapped to [-1, 1] for reproducible crater edge jitter.
 * @param {number} seedX
 * @param {number} seedY
 * @param {number} seedZ
 * @param {number} dx
 * @param {number} dy
 * @param {number} dz
 * @returns {number}
 */
function deterministicJitterUnit(seedX, seedY, seedZ, dx, dy, dz) {
  let h = seedX | 0;
  h = Math.imul(h ^ (seedY | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (seedZ | 0), 0x165667b1);
  h = Math.imul(h ^ (dx | 0), 0x9e3779b1);
  h = Math.imul(h ^ (dy | 0), 0x85ebca77);
  h = Math.imul(h ^ (dz | 0), 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return ((h >>> 0) / 0x80000000) - 1;
}

/**
 * Computes top-down 1-block-thick horizontal row strips `{ y, z, xMin, xMax }`
 * approximating a jittered ellipsoid crater clamped to `heightRange` and `upperHeightCap`.
 * @param {{ x: number, y: number, z: number }} center
 * @param {Pick<CraterConfig, "radiusXZ" | "depthY" | "upperHeightCap" | "jitterAmplitude">} [craterConfig]
 * @param {HeightRange} [heightRange]
 * @returns {CraterStrip[]}
 */
export function computeCraterSlices(
  center,
  craterConfig = CONFIG.CRATER,
  heightRange = { min: -64, max: 320 }
) {
  const rx = craterConfig.radiusXZ;
  const rz = craterConfig.radiusXZ;
  const ry = craterConfig.depthY;
  const jitterAmp = Math.max(0, craterConfig.jitterAmplitude);

  if (
    !Number.isFinite(rx) ||
    !Number.isFinite(ry) ||
    rx <= 0 ||
    ry <= 0 ||
    !Number.isFinite(heightRange.min) ||
    !Number.isFinite(heightRange.max) ||
    heightRange.min > heightRange.max
  ) {
    return [];
  }

  const floorX = Math.floor(center.x);
  const floorY = Math.floor(center.y);
  const floorZ = Math.floor(center.z);

  const yMax = Math.min(Math.floor(heightRange.max), floorY + Math.floor(craterConfig.upperHeightCap));
  const yMin = Math.max(Math.floor(heightRange.min), floorY - Math.floor(ry));
  if (yMin > yMax) {
    return [];
  }

  const maxHorizOffset = Math.ceil(rx * (1 + jitterAmp));
  const invRxSq = 1 / (rx * rx);
  const invRySq = 1 / (ry * ry);
  const invRzSq = 1 / (rz * rz);

  /** @type {CraterStrip[]} */
  const strips = [];

  for (let y = yMax; y >= yMin; y--) {
    const dy = y - floorY;
    const dyNormSq = dy * dy * invRySq;

    for (let dz = -maxHorizOffset; dz <= maxHorizOffset; dz++) {
      const dzNormSq = dz * dz * invRzSq;
      const z = floorZ + dz;
      let runStart = null;

      for (let dx = -maxHorizOffset; dx <= maxHorizOffset; dx++) {
        const distNormSq = dx * dx * invRxSq + dyNormSq + dzNormSq;
        const jitter =
          jitterAmp > 0
            ? deterministicJitterUnit(floorX, floorY, floorZ, dx, dy, dz) * jitterAmp
            : 0;
        const threshold = 1 + jitter;
        const inside = distNormSq <= threshold * threshold;

        if (inside) {
          if (runStart === null) {
            runStart = floorX + dx;
          }
        } else if (runStart !== null) {
          strips.push({ y, z, xMin: runStart, xMax: floorX + dx - 1 });
          runStart = null;
        }
      }

      if (runStart !== null) {
        strips.push({ y, z, xMin: runStart, xMax: floorX + maxHorizOffset });
      }
    }
  }

  return strips;
}

/**
 * Creates a strictly sequential FIFO queue that isolates job errors so subsequent jobs run.
 * Supports synchronous runners, Promise-returning async runners, and `(job, done)` runners.
 * @template T
 * @param {(job: T, done: () => void) => void | Promise<void>} runner
 * @param {(error: unknown, job: T) => void} [onError]
 * @returns {{ enqueue: (job: T) => void, size: () => number, isRunning: () => boolean }}
 */
export function createCraterQueue(runner, onError) {
  /** @type {T[]} */
  const pending = [];
  let running = false;

  /**
   * Drains queued jobs sequentially without recursive stack growth.
   * @returns {void}
   */
  const pump = () => {
    while (!running && pending.length > 0) {
      const nextJob = /** @type {T} */ (pending.shift());
      running = true;
      let settled = false;

      /**
       * Marks the active job complete exactly once and continues draining the FIFO queue.
       * @returns {void}
       */
      const finishCurrent = () => {
        if (settled) {
          return;
        }
        settled = true;
        running = false;
        pump();
      };

      try {
        const result = runner(nextJob, finishCurrent);
        if (result && typeof result.then === "function") {
          result.then(
            () => {
              finishCurrent();
            },
            (err) => {
              if (onError) {
                onError(err, nextJob);
              }
              finishCurrent();
            }
          );
          return;
        }
        if (runner.length < 2) {
          finishCurrent();
        } else if (!settled) {
          // Wait for callback-style runner to invoke done().
          return;
        }
      } catch (err) {
        if (onError) {
          onError(err, nextJob);
        }
        finishCurrent();
      }
    }
  };

  return {
    enqueue(job) {
      pending.push(job);
      pump();
    },
    size() {
      return pending.length;
    },
    isRunning() {
      return running;
    },
  };
}

/**
 * Generator executed via `system.runJob` that carves one crater strip-by-strip.
 * @param {CraterJob} job
 * @param {() => void} done
 * @returns {Generator<void, void, void>}
 */
function* craterCarveGenerator(job, done) {
  const { dimension, center } = job;
  const excludeTypes = [...CONFIG.CRATER.excludeBlockTypes];
  const stripsPerYield = Math.max(1, CONFIG.CRATER.stripsPerYield);

  try {
    const dimRange = dimension.heightRange;
    // Bedrock's upper heightRange bound is exclusive when addressing blocks.
    const safeRange = {
      min: dimRange.min,
      max: dimRange.max - 1,
    };
    const strips = computeCraterSlices(center, CONFIG.CRATER, safeRange);
    let processed = 0;

    for (const strip of strips) {
      try {
        const volume = new BlockVolume(
          { x: strip.xMin, y: strip.y, z: strip.z },
          { x: strip.xMax, y: strip.y, z: strip.z }
        );
        dimension.fillBlocks(volume, "minecraft:air", {
          ignoreChunkBoundErrors: true,
          blockFilter: { excludeTypes },
        });
      } catch (err) {
        if (CONFIG.DEBUG) {
          console.warn(`[crep] crater strip failed at y=${strip.y} z=${strip.z}: ${String(err)}`);
        }
      }

      processed += 1;
      if (processed >= stripsPerYield) {
        processed = 0;
        yield;
      }
    }
  } finally {
    done();
  }
}

/** @type {CraterQueue} */
const runtimeCraterQueue = createCraterQueue(
  (job, done) => {
    system.runJob(craterCarveGenerator(job, done));
  },
  (err) => {
    if (CONFIG.DEBUG) {
      console.warn(`[crep] crater job error: ${String(err)}`);
    }
  }
);

/**
 * Queues an ellipsoid crater excavation job to run sequentially via `system.runJob`.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {import("@minecraft/server").Vector3} center
 * @returns {void}
 */
export function enqueueCrater(dimension, center) {
  const snapshot = { x: center.x, y: center.y, z: center.z };
  runtimeCraterQueue.enqueue({ dimension, center: snapshot });
}
