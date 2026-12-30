import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

const mockServerSource = `
export class BlockVolume {
  constructor(from, to) {
    this.from = from;
    this.to = to;
  }
}

export const system = {
  jobs: [],
  runJob(gen) {
    this.jobs.push(gen);
    return this.jobs.length;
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
  computeCraterSlices,
  createCraterQueue,
  enqueueCrater,
  isExcludedBlockType,
} = await import("../behavior_packs/crep_bp/scripts/world/craterJob.js");
const { system } = await import("@minecraft/server");

test("computeCraterSlices emits true ellipsoid 1-block-thick horizontal row strips (not boxes)", () => {
  const center = { x: 10, y: 64, z: -20 };
  const strips = computeCraterSlices(center, CONFIG.CRATER, { min: -64, max: 319 });

  assert.ok(strips.length > 0, "should emit non-empty strips");

  for (const s of strips) {
    assert.equal(typeof s.y, "number");
    assert.equal(typeof s.z, "number");
    assert.equal(typeof s.xMin, "number");
    assert.equal(typeof s.xMax, "number");
    assert.ok(s.xMin <= s.xMax, `invalid X span ${s.xMin}..${s.xMax}`);
  }

  // Group total X coverage per Z on the equatorial Y layer (y === center.y).
  const eqByZ = new Map();
  for (const s of strips) {
    if (s.y !== center.y) continue;
    const width = s.xMax - s.xMin + 1;
    eqByZ.set(s.z, (eqByZ.get(s.z) ?? 0) + width);
  }

  const centerWidth = eqByZ.get(center.z) ?? 0;
  assert.ok(
    centerWidth >= 20 && centerWidth <= 27,
    `expected ~22 XZ wide at equator center z, got ${centerWidth}`,
  );

  // Extreme Z rows must be strictly narrower than Z=center.z (proving ellipsoid, not rectangle).
  const zValues = [...eqByZ.keys()];
  const minZ = Math.min(...zValues);
  const maxZ = Math.max(...zValues);
  const extremeNorthWidth = eqByZ.get(minZ) ?? 0;
  const extremeSouthWidth = eqByZ.get(maxZ) ?? 0;

  assert.ok(
    extremeNorthWidth < centerWidth,
    `north edge width (${extremeNorthWidth}) must be narrower than center (${centerWidth})`,
  );
  assert.ok(
    extremeSouthWidth < centerWidth,
    `south edge width (${extremeSouthWidth}) must be narrower than center (${centerWidth})`,
  );

  // Verify unjittered ellipsoid hits exact expected bounds (-11..+11 XZ, -12..+4 Y).
  const clean = computeCraterSlices(
    { x: 0, y: 64, z: 0 },
    { ...CONFIG.CRATER, jitterAmplitude: 0 },
    { min: -64, max: 319 },
  );
  const cleanEqCenter = clean.find((s) => s.y === 64 && s.z === 0);
  assert.deepEqual(cleanEqCenter, { y: 64, z: 0, xMin: -11, xMax: 11 });
  assert.equal(Math.min(...clean.map((s) => s.y)), 64 - 12);
  assert.equal(Math.max(...clean.map((s) => s.y)), 64 + 4);
});

test("computeCraterSlices edge jitter is deterministic and perturbs the shell", () => {
  const center = { x: 4, y: 70, z: -9 };
  const runA = computeCraterSlices(center, CONFIG.CRATER, { min: -64, max: 319 });
  const runB = computeCraterSlices(center, CONFIG.CRATER, { min: -64, max: 319 });
  const unjittered = computeCraterSlices(
    center,
    { ...CONFIG.CRATER, jitterAmplitude: 0 },
    { min: -64, max: 319 },
  );

  assert.deepEqual(runA, runB, "jittered output must be deterministic");
  assert.notDeepEqual(runA, unjittered, "jitterAmplitude > 0 must alter crater edges");
});

test("computeCraterSlices caps upper Y at +4 above center and orders strips top-down", () => {
  const center = { x: 0, y: 80, z: 0 };
  const strips = computeCraterSlices(center, CONFIG.CRATER, { min: -64, max: 319 });

  const maxY = Math.max(...strips.map((s) => s.y));
  const minY = Math.min(...strips.map((s) => s.y));
  assert.ok(maxY <= center.y + 4, `maxY ${maxY} exceeded upperHeightCap (+4)`);
  assert.equal(maxY, center.y + 4, "should reach +4 cap when headroom exists");
  assert.ok(minY >= center.y - CONFIG.CRATER.depthY);

  for (let i = 1; i < strips.length; i += 1) {
    assert.ok(
      strips[i - 1].y >= strips[i].y,
      `strips not ordered top-down at index ${i}: ${strips[i - 1].y} -> ${strips[i].y}`,
    );
  }
});

test("computeCraterSlices clamps cleanly to world heightRange bounds", () => {
  const lowStrips = computeCraterSlices(
    { x: 0, y: -60, z: 0 },
    CONFIG.CRATER,
    { min: -64, max: 319 },
  );
  assert.ok(lowStrips.length > 0);
  assert.ok(Math.min(...lowStrips.map((s) => s.y)) >= -64);

  const highStrips = computeCraterSlices(
    { x: 0, y: 318, z: 0 },
    CONFIG.CRATER,
    { min: -64, max: 319 },
  );
  assert.ok(highStrips.length > 0);
  assert.ok(Math.max(...highStrips.map((s) => s.y)) <= 319);

  const inverted = computeCraterSlices(
    { x: 0, y: 64, z: 0 },
    CONFIG.CRATER,
    { min: 100, max: 50 },
  );
  assert.deepEqual(inverted, []);
});

test("isExcludedBlockType excludes all configured unbreakables and fluids and allows terrain", () => {
  const requiredExcluded = [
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
    "minecraft:water",
    "minecraft:flowing_water",
    "minecraft:lava",
    "minecraft:flowing_lava",
    "minecraft:bubble_column",
  ];

  const excludedSet = new Set(CONFIG.CRATER.excludeBlockTypes);
  for (const id of requiredExcluded) {
    assert.equal(isExcludedBlockType(id), true, `default list should exclude ${id}`);
    assert.equal(
      isExcludedBlockType(id, excludedSet),
      true,
      `Set mode should exclude ${id}`,
    );
  }

  for (const id of [
    "minecraft:stone",
    "minecraft:dirt",
    "minecraft:grass_block",
    "minecraft:deepslate",
    "minecraft:oak_planks",
  ]) {
    assert.equal(isExcludedBlockType(id), false, `default list should allow ${id}`);
    assert.equal(isExcludedBlockType(id, excludedSet), false, `Set mode should allow ${id}`);
  }
});

test("createCraterQueue runs 6 stacked detonations strictly sequentially and recovers from throws", async () => {
  const events = [];
  const errors = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const resolvers = [];

  const queue = createCraterQueue(
    (job, done) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start:${job.id}`);

      if (job.mode === "sync-throw") {
        inFlight -= 1;
        throw new Error(`boom:${job.id}`);
      }

      if (job.mode === "async-reject") {
        return Promise.reject(new Error(`reject:${job.id}`)).finally(() => {
          inFlight -= 1;
        });
      }

      resolvers.push(() => {
        events.push(`end:${job.id}`);
        inFlight -= 1;
        done();
      });
    },
    (err, job) => {
      errors.push(`${job.id}:${err.message}`);
    },
  );

  queue.enqueue({ id: 1, mode: "callback" });
  queue.enqueue({ id: 2, mode: "sync-throw" });
  queue.enqueue({ id: 3, mode: "callback" });
  queue.enqueue({ id: 4, mode: "async-reject" });
  queue.enqueue({ id: 5, mode: "callback" });
  queue.enqueue({ id: 6, mode: "callback" });

  assert.equal(queue.isRunning(), true);
  assert.equal(queue.size(), 5);

  while (resolvers.length > 0) {
    const finishNext = resolvers.shift();
    finishNext();
    // Allow microtasks from async-reject job 4 to drain before continuing.
    await new Promise((r) => setImmediate(r));
  }

  assert.equal(maxInFlight, 1, "jobs must never overlap");
  assert.equal(queue.isRunning(), false);
  assert.equal(queue.size(), 0);
  assert.deepEqual(events, [
    "start:1",
    "end:1",
    "start:2",
    "start:3",
    "end:3",
    "start:4",
    "start:5",
    "end:5",
    "start:6",
    "end:6",
  ]);
  assert.deepEqual(errors, ["2:boom:2", "4:reject:4"]);
});

test("enqueueCrater schedules sequential strip-wise fillBlocks jobs with ignoreChunkBoundErrors", () => {
  system.jobs.length = 0;
  const fillCalls = [];
  const mockDimension = {
    heightRange: { min: -64, max: 320 },
    fillBlocks(volume, block, options) {
      fillCalls.push({ volume, block, options });
      return {};
    },
  };

  enqueueCrater(mockDimension, { x: 0, y: 64, z: 0 });
  enqueueCrater(mockDimension, { x: 40, y: 64, z: 40 });

  // Second crater must wait until first finishes.
  assert.equal(system.jobs.length, 1);

  const firstJob = system.jobs[0];
  let stepCount = 0;
  while (!firstJob.next().done) {
    stepCount += 1;
  }
  assert.ok(stepCount > 0, "generator should yield across ticks");
  assert.ok(fillCalls.length > 0);
  assert.equal(fillCalls[0].block, "minecraft:air");
  assert.equal(fillCalls[0].options.ignoreChunkBoundErrors, true);
  assert.equal(
    fillCalls[0].volume.from.y,
    fillCalls[0].volume.to.y,
    "each fillBlocks call must be 1 block thick in Y",
  );
  assert.equal(
    fillCalls[0].volume.from.z,
    fillCalls[0].volume.to.z,
    "each fillBlocks call must be a single Z row strip",
  );
  assert.deepEqual(
    fillCalls[0].options.blockFilter.excludeTypes,
    [...CONFIG.CRATER.excludeBlockTypes],
  );

  // Completing first job automatically enqueues the second.
  assert.equal(system.jobs.length, 2);
  while (!system.jobs[1].next().done) {
    // Drain second job cleanly so module-level queue is idle.
  }
});

test("crater pacing yields across ~1.5-2.0s (30-40 ticks) and completes before returnBlinkTick", () => {
  for (const center of [
    { x: 0, y: 64, z: 0 },
    { x: 10, y: 70, z: -20 },
  ]) {
    system.jobs.length = 0;
    const mockDimension = {
      heightRange: { min: -64, max: 320 },
      fillBlocks() {
        return {};
      },
    };

    enqueueCrater(mockDimension, center);
    assert.equal(system.jobs.length, 1);

    const job = system.jobs[0];
    let yields = 0;
    while (!job.next().done) {
      yields += 1;
    }

    assert.ok(
      yields >= 30 && yields <= 40,
      `expected 30-40 tick crater pacing (~1.5-2.0s), got ${yields} yields at ${JSON.stringify(center)}`,
    );
    assert.ok(
      Math.abs(yields - CONFIG.CRATER.sliceTicksTarget) <= 3,
      `yield count (${yields}) drifted from sliceTicksTarget (${CONFIG.CRATER.sliceTicksTarget})`,
    );
    assert.ok(
      yields < CONFIG.CUTSCENE.returnBlinkTick,
      `crater pacing (${yields}t) should finish before returnBlinkTick (${CONFIG.CUTSCENE.returnBlinkTick}t)`,
    );
  }
});
