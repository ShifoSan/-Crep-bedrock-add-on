import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

const mockServerSource = `
export const EntityDamageCause = {
  entityExplosion: "entityExplosion",
  blockExplosion: "blockExplosion",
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
  applyBlastDamage,
  calculateBlastFalloff,
  computeKnockbackVector,
  isDamageImmune,
} = await import("../behavior_packs/crep_bp/scripts/world/blastDamage.js");

test("calculateBlastFalloff peaks at 60 at distance 0, scales linearly to 0 at 22, and is 0 outside 22", () => {
  const center = calculateBlastFalloff(0, CONFIG.DAMAGE);
  assert.equal(center.damage, 60);
  assert.equal(center.horizontalKnockback, CONFIG.DAMAGE.knockbackHorizontalMax);
  assert.equal(center.verticalKnockback, CONFIG.DAMAGE.knockbackVerticalMax);

  const half = calculateBlastFalloff(11, CONFIG.DAMAGE);
  assert.equal(half.damage, 30);
  assert.ok(Math.abs(half.horizontalKnockback - CONFIG.DAMAGE.knockbackHorizontalMax * 0.5) < 1e-9);
  assert.ok(Math.abs(half.verticalKnockback - CONFIG.DAMAGE.knockbackVerticalMax * 0.5) < 1e-9);

  const edge = calculateBlastFalloff(22, CONFIG.DAMAGE);
  assert.deepEqual(edge, { damage: 0, horizontalKnockback: 0, verticalKnockback: 0 });

  const outside = calculateBlastFalloff(22.01, CONFIG.DAMAGE);
  assert.deepEqual(outside, { damage: 0, horizontalKnockback: 0, verticalKnockback: 0 });

  const negative = calculateBlastFalloff(-3, CONFIG.DAMAGE);
  assert.equal(negative.damage, 60);

  const nan = calculateBlastFalloff(Number.NaN, CONFIG.DAMAGE);
  assert.deepEqual(nan, { damage: 0, horizontalKnockback: 0, verticalKnockback: 0 });
});

test("computeKnockbackVector handles zero distance without NaN and scales outward", () => {
  const zero = computeKnockbackVector({ x: 12, z: -5 }, { x: 12, z: -5 }, 3.4);
  assert.ok(Number.isFinite(zero.x) && Number.isFinite(zero.z));
  assert.deepEqual(zero, { x: 3.4, z: 0 });

  const diag = computeKnockbackVector({ x: 0, z: 0 }, { x: 3, z: 4 }, 2.5);
  assert.ok(Math.abs(diag.x - 1.5) < 1e-9);
  assert.ok(Math.abs(diag.z - 2.0) < 1e-9);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - 2.5) < 1e-9);

  const noForce = computeKnockbackVector({ x: 0, z: 0 }, { x: 5, z: 0 }, 0);
  assert.deepEqual(noForce, { x: 0, z: 0 });
});

test("isDamageImmune skips Creative, Spectator, dropped items, and invalid entities while allowing Survival, Adventure, mobs, and Creps", () => {
  assert.equal(isDamageImmune(null), true);
  assert.equal(isDamageImmune({ isValid: false, typeId: "minecraft:zombie" }), true);
  assert.equal(isDamageImmune({ isValid: true, typeId: "minecraft:item" }), true);
  assert.equal(isDamageImmune({ isValid: true, typeId: "minecraft:xp_orb" }), true);
  assert.equal(isDamageImmune({ isValid: true, typeId: "crep:nuke_cloud" }), true);

  assert.equal(
    isDamageImmune({
      isValid: true,
      typeId: "minecraft:player",
      getGameMode: () => "Creative",
    }),
    true,
  );
  assert.equal(
    isDamageImmune({
      isValid: true,
      typeId: "minecraft:player",
      getGameMode: () => "Spectator",
    }),
    true,
  );

  assert.equal(
    isDamageImmune({
      isValid: true,
      typeId: "minecraft:player",
      getGameMode: () => "Survival",
    }),
    false,
  );
  assert.equal(
    isDamageImmune({
      isValid: true,
      typeId: "minecraft:player",
      getGameMode: () => "Adventure",
    }),
    false,
  );
  assert.equal(isDamageImmune({ isValid: true, typeId: "minecraft:zombie" }), false);
  assert.equal(isDamageImmune({ isValid: true, typeId: "crep:baby_creeper" }), false);
  assert.equal(isDamageImmune({ isValid: true, typeId: "minecraft:creeper" }), false);
});

test("applyBlastDamage applies entityExplosion damage and VectorXZ+vertical knockback in a single pass", () => {
  const hits = [];
  const makeEntity = (typeId, location, mode) => ({
    isValid: true,
    typeId,
    location,
    getGameMode: mode ? () => mode : undefined,
    applyDamage(amount, options) {
      hits.push({ op: "damage", typeId, amount, options });
      return true;
    },
    applyKnockback(horiz, vertical) {
      hits.push({ op: "knockback", typeId, horiz, vertical });
    },
  });

  const entities = [
    makeEntity("minecraft:player", { x: 0, y: 64, z: 0 }, "Survival"),
    makeEntity("minecraft:player", { x: 2, y: 64, z: 0 }, "Creative"),
    makeEntity("minecraft:item", { x: 1, y: 64, z: 0 }),
    makeEntity("crep:baby_creeper", { x: 11, y: 64, z: 0 }),
    makeEntity("minecraft:zombie", { x: 25, y: 64, z: 0 }),
  ];

  let queryCount = 0;
  const mockDimension = {
    getEntities(options) {
      queryCount += 1;
      assert.equal(options.maxDistance, 22);
      return entities;
    },
  };

  applyBlastDamage(mockDimension, { x: 0, y: 64, z: 0 });

  assert.equal(queryCount, 1, "should query entities in a single pass");
  assert.deepEqual(
    hits.map((h) => `${h.op}:${h.typeId}`),
    [
      "damage:minecraft:player",
      "knockback:minecraft:player",
      "damage:crep:baby_creeper",
      "knockback:crep:baby_creeper",
    ],
  );
  assert.equal(hits[0].amount, 60);
  assert.equal(hits[0].options.cause, "entityExplosion");
  assert.ok(Number.isFinite(hits[1].horiz.x) && Number.isFinite(hits[1].horiz.z));
  assert.ok(hits[1].vertical > 0, "vertical knockback should push upward");
  assert.equal(hits[2].amount, 30);
  assert.ok(hits[3].horiz.x > 0);
  assert.ok(hits[3].vertical > 0);
});
