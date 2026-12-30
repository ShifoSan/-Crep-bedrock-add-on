import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import addFormats from "ajv-formats";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SCHEMAS_ROOT = path.join(
  REPO_ROOT,
  "node_modules",
  "@minecraft",
  "bedrock-schemas",
  "schemas",
);
const SCHEMA_URI_BASE = "https://bedrock-schemas.local/";

const SCHEMA_DIRS = [
  "common",
  "bp/entities",
  "bp/animations",
  "rp/entity",
  "rp/models",
  "rp/render_controllers",
  "rp/particles",
  "rp/fogs",
  "rp/sounds",
  "rp/texts",
];

const BP_DIR = path.join(REPO_ROOT, "behavior_packs", "crep_bp");
const RP_DIR = path.join(REPO_ROOT, "resource_packs", "crep_rp");

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VERSION_TUPLE_SCHEMA = {
  type: "array",
  items: { type: "integer", minimum: 0 },
  minItems: 3,
  maxItems: 3,
};

/**
 * Local draft-07 schema for Bedrock retail format_version 2 manifests.
 * Note: @minecraft/bedrock-schemas@1.26.70 ships a stub bp/manifest schema
 * and a v3-style rp/manifest schema expecting string versions rather than
 * [major, minor, patch] integer tuples required by format_version 2.
 */
const MANIFEST_V2_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: `${SCHEMA_URI_BASE}local/manifest_v2.schema.json`,
  type: "object",
  required: ["format_version", "header", "modules"],
  properties: {
    format_version: { const: 2 },
    header: {
      type: "object",
      required: ["name", "description", "uuid", "version", "min_engine_version"],
      properties: {
        name: { type: "string", minLength: 1 },
        description: { type: "string" },
        uuid: { type: "string", pattern: UUID_REGEX.source },
        version: VERSION_TUPLE_SCHEMA,
        min_engine_version: VERSION_TUPLE_SCHEMA,
      },
    },
    modules: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["type", "uuid", "version"],
        properties: {
          type: {
            type: "string",
            enum: ["data", "resources", "script", "client_data", "world_template"],
          },
          description: { type: "string" },
          uuid: { type: "string", pattern: UUID_REGEX.source },
          version: VERSION_TUPLE_SCHEMA,
          language: { type: "string" },
          entry: { type: "string" },
        },
        if: { properties: { type: { const: "script" } } },
        then: { required: ["language", "entry"] },
      },
    },
    dependencies: {
      type: "array",
      items: {
        type: "object",
        required: ["version"],
        oneOf: [
          {
            required: ["uuid"],
            properties: {
              uuid: { type: "string", pattern: UUID_REGEX.source },
              version: VERSION_TUPLE_SCHEMA,
            },
          },
          {
            required: ["module_name"],
            properties: {
              module_name: { type: "string", minLength: 1 },
              version: { type: "string", minLength: 1 },
            },
          },
        ],
      },
    },
    metadata: { type: "object" },
    capabilities: { type: "array", items: { type: "string" } },
  },
};

function toPosix(p) {
  return p.split(path.sep).join("/");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function walkAllFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkAllFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

function walkJsonFiles(dir) {
  return walkAllFiles(dir).filter((full) => full.endsWith(".json"));
}

/**
 * Loads Mojang draft-07 schemas directly via fs (package exports hide ./schemas/*).
 * Rewrites each schema's $id to a deterministic URI so relative $ref links resolve cleanly.
 */
function createAjvValidator() {
  if (!fs.existsSync(SCHEMAS_ROOT)) {
    throw new Error(
      `Missing ${SCHEMAS_ROOT}. Run npm install at the repository root first.`,
    );
  }

  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats(ajv);

  const appliedShims = [];

  // Shim for 27 dangling ../../common/expression.schema.json refs in @minecraft/bedrock-schemas@1.26.70.
  ajv.addSchema({
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: `${SCHEMA_URI_BASE}common/expression.schema.json`,
    type: ["string", "number", "integer", "boolean", "object"],
  });
  appliedShims.push(
    "common/expression.schema.json (missing file referenced by 27 upstream $ref links)",
  );

  ajv.addSchema(MANIFEST_V2_SCHEMA);

  const patchUpstreamSchema = (relKey, schema) => {
    if (relKey === "bp/entities/entity_minecraft_navigation_walk.schema.json") {
      // Upstream mistakenly types using_door_annotation as "string" despite sample "blaze: true".
      schema.properties.using_door_annotation.type = "boolean";
      appliedShims.push(`${relKey}: using_door_annotation string -> boolean`);
    } else if (relKey === "bp/entities/entity_minecraft_explode.schema.json") {
      // Upstream mistakenly types fuse_length as integer despite vanilla creeper using 1.5.
      schema.properties.fuse_length.oneOf = [
        { type: "number" },
        { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
        {
          type: "object",
          properties: {
            min: { type: "number" },
            max: { type: "number" },
          },
        },
      ];
      appliedShims.push(`${relKey}: fuse_length integer -> number`);
    } else if (relKey === "bp/entities/entity_minecraft_behavior_tempt.schema.json") {
      // Upstream omits string[] in items.anyOf despite vanilla samples using ["wheat"], ["slime_ball"], etc.
      const anyOf = schema.properties?.items?.anyOf;
      if (Array.isArray(anyOf)) {
        anyOf.push({ type: "array", items: { type: "string" } });
      }
      appliedShims.push(`${relKey}: items.anyOf add string[]`);
    } else if (relKey === "bp/entities/entity_minecraft_timer.schema.json") {
      // Retail Bedrock 1.26.70 strictly rejects scalar/array timer.time ("expected an object").
      schema.properties.time = {
        type: "object",
        required: ["min", "max"],
        additionalProperties: false,
        properties: {
          min: { type: "number" },
          max: { type: "number" },
        },
      };
      appliedShims.push(`${relKey}: time require { min, max } object (1.26.70 strict)`);
    } else if (relKey === "rp/fogs/fog_settings.schema.json") {
      // Upstream mistakenly types description.identifier as "boolean" despite sample "'custom:my_fog'".
      schema.properties.description.properties.identifier.type = "string";
      appliedShims.push(`${relKey}: description.identifier boolean -> string`);
    } else if (relKey === "rp/texts/languages.schema.json") {
      // Upstream describes languages.json as an array of locale codes but generated object { "0": ... }.
      schema.type = "array";
      schema.items = { type: "string", minLength: 2 };
      schema.minItems = 1;
      delete schema.properties;
      appliedShims.push(`${relKey}: object -> string[]`);
    } else if (relKey === "rp/models/description.schema.json") {
      schema.properties.visible_bounds_offset.items = { type: "number" };
      schema.properties.visible_bounds_offset.minItems = 3;
      schema.properties.visible_bounds_offset.maxItems = 3;
      appliedShims.push(`${relKey}: visible_bounds_offset string[] -> number[3]`);
    } else if (relKey === "rp/models/index.schema.json") {
      const geoItem =
        schema.properties["minecraft:geometry"].anyOf[0].items.properties;
      const bone = geoItem.bones.anyOf[0].items.properties;
      const cube = bone.cubes.anyOf[0].items.properties;
      for (const field of [bone.pivot, bone.rotation, cube.origin, cube.size, cube.pivot, cube.rotation]) {
        if (field?.items) {
          field.items = { type: "number" };
          field.minItems = 3;
          field.maxItems = 3;
        }
      }
      if (cube.uv?.anyOf?.[1]?.items) {
        cube.uv.anyOf[1].items = { type: "number" };
        cube.uv.anyOf[1].minItems = 2;
        cube.uv.anyOf[1].maxItems = 2;
      }
      appliedShims.push(`${relKey}: bone/cube vector arrays string[] -> number[]`);
    } else if (
      /^rp\/models\/(north|south|east|west|up|down)\.schema\.json$/.test(relKey)
    ) {
      for (const key of ["uv", "uv_size"]) {
        if (schema.properties?.[key]?.items) {
          schema.properties[key].items = { type: "number" };
          schema.properties[key].minItems = 2;
          schema.properties[key].maxItems = 2;
        }
      }
      appliedShims.push(`${relKey}: uv/uv_size string[] -> number[2]`);
    }
  };

  let loadedCount = 0;
  for (const relDir of SCHEMA_DIRS) {
    const absDir = path.join(SCHEMAS_ROOT, relDir);
    if (!fs.existsSync(absDir)) continue;
    for (const file of fs.readdirSync(absDir).sort()) {
      if (!file.endsWith(".schema.json")) continue;
      const absPath = path.join(absDir, file);
      const schema = readJson(absPath);
      const relKey = `${relDir}/${file}`;
      patchUpstreamSchema(relKey, schema);
      const uri = `${SCHEMA_URI_BASE}${relKey}`;
      schema.$id = uri;
      ajv.addSchema(schema, uri);
      loadedCount += 1;
    }
  }

  return { ajv, loadedCount, appliedShims };
}

/**
 * Maps a repository-relative JSON path to its schema URI.
 */
function resolveSchemaForFile(relPath) {
  if (
    relPath === "behavior_packs/crep_bp/manifest.json" ||
    relPath === "resource_packs/crep_rp/manifest.json"
  ) {
    return {
      uri: `${SCHEMA_URI_BASE}local/manifest_v2.schema.json`,
      label: "manifest_v2 (local retail v2 schema)",
    };
  }
  if (/^behavior_packs\/crep_bp\/entities\/[^/]+\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}bp/entities/index.schema.json`,
      label: "bp/entities/index.schema.json",
    };
  }
  if (/^behavior_packs\/crep_bp\/animations\/[^/]+\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}bp/animations/index.schema.json`,
      label: "bp/animations/index.schema.json",
    };
  }
  if (/^resource_packs\/crep_rp\/entity\/[^/]+\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}rp/entity/index.schema.json`,
      label: "rp/entity/index.schema.json",
    };
  }
  if (/^resource_packs\/crep_rp\/models\/entity\/[^/]+\.geo\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}rp/models/index.schema.json`,
      label: "rp/models/index.schema.json",
    };
  }
  if (/^resource_packs\/crep_rp\/animations\/[^/]+\.animation\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}bp/animations/index.schema.json`,
      label: "bp/animations/index.schema.json",
    };
  }
  if (/^resource_packs\/crep_rp\/render_controllers\/[^/]+\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}rp/render_controllers/index.schema.json`,
      label: "rp/render_controllers/index.schema.json",
    };
  }
  if (/^resource_packs\/crep_rp\/particles\/[^/]+\.particle\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}rp/particles/index.schema.json`,
      label: "rp/particles/index.schema.json",
    };
  }
  if (/^resource_packs\/crep_rp\/fogs\/[^/]+\.json$/.test(relPath)) {
    return {
      uri: `${SCHEMA_URI_BASE}rp/fogs/index.schema.json`,
      label: "rp/fogs/index.schema.json",
    };
  }
  if (relPath === "resource_packs/crep_rp/sounds/sound_definitions.json") {
    return {
      uri: `${SCHEMA_URI_BASE}rp/sounds/index.schema.json`,
      label: "rp/sounds/index.schema.json",
    };
  }
  if (relPath === "resource_packs/crep_rp/texts/languages.json") {
    return {
      uri: `${SCHEMA_URI_BASE}rp/texts/languages.schema.json`,
      label: "rp/texts/languages.schema.json",
    };
  }
  return null;
}

function formatAjvErrors(errors) {
  if (!errors || errors.length === 0) return "Unknown schema error";
  return errors
    .map((err) => {
      const loc = err.instancePath || "/";
      return `    - ${loc}: ${err.message} (${JSON.stringify(err.params)})`;
    })
    .join("\n");
}

function sameVersion(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    actual.every((v, i) => v === expected[i])
  );
}

function hasBreedItem(breedItems, itemName) {
  if (!Array.isArray(breedItems)) return false;
  return breedItems.some((entry) => {
    if (typeof entry === "string") {
      return entry === itemName || entry === `minecraft:${itemName}`;
    }
    if (entry && typeof entry === "object" && typeof entry.item === "string") {
      return entry.item === itemName || entry.item === `minecraft:${itemName}`;
    }
    return false;
  });
}

function runCrossFileAudits() {
  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok, detail });
  };

  const bpManifestPath = path.join(BP_DIR, "manifest.json");
  const rpManifestPath = path.join(RP_DIR, "manifest.json");
  const babyPath = path.join(BP_DIR, "entities", "baby_creeper.json");
  const creeperPath = path.join(BP_DIR, "entities", "creeper.json");

  for (const [label, filePath] of [
    ["BP manifest exists", bpManifestPath],
    ["RP manifest exists", rpManifestPath],
    ["baby_creeper.json exists", babyPath],
    ["creeper.json exists", creeperPath],
  ]) {
    if (!fs.existsSync(filePath)) {
      check(label, false, `Missing ${toPosix(path.relative(REPO_ROOT, filePath))}`);
    }
  }
  if (results.some((r) => !r.ok)) return results;

  const bpManifest = readJson(bpManifestPath);
  const rpManifest = readJson(rpManifestPath);
  const baby = readJson(babyPath);
  const creeper = readJson(creeperPath);

  const bpDataMod = bpManifest.modules?.find((m) => m.type === "data");
  const bpScriptMod = bpManifest.modules?.find((m) => m.type === "script");
  const rpResMod = rpManifest.modules?.find((m) => m.type === "resources");

  const uuidEntries = [
    ["BP header", bpManifest.header?.uuid],
    ["BP data module", bpDataMod?.uuid],
    ["BP script module", bpScriptMod?.uuid],
    ["RP header", rpManifest.header?.uuid],
    ["RP resources module", rpResMod?.uuid],
  ];
  const invalidUuids = uuidEntries.filter(
    ([, value]) => typeof value !== "string" || !UUID_REGEX.test(value),
  );
  const normalizedUuids = uuidEntries.map(([, value]) =>
    typeof value === "string" ? value.toLowerCase() : String(value),
  );
  const uniqueCount = new Set(normalizedUuids).size;
  check(
    "Distinct valid UUIDs across all 5 manifest slots",
    invalidUuids.length === 0 && uniqueCount === uuidEntries.length,
    invalidUuids.length > 0
      ? `Invalid UUIDs: ${invalidUuids.map(([k, v]) => `${k}=${v}`).join(", ")}`
      : `Expected 5 distinct UUIDs, found ${uniqueCount}: ${uuidEntries
          .map(([k, v]) => `${k}=${v}`)
          .join(", ")}`,
  );

  const rpDep = bpManifest.dependencies?.find(
    (d) =>
      typeof d.uuid === "string" &&
      d.uuid.toLowerCase() === rpManifest.header?.uuid?.toLowerCase(),
  );
  check(
    "BP depends on RP header UUID [1, 0, 0]",
    Boolean(rpDep && sameVersion(rpDep.version, [1, 0, 0])),
    rpDep
      ? `Found RP dep version=${JSON.stringify(rpDep.version)}`
      : `Missing dependency on RP header UUID ${rpManifest.header?.uuid}`,
  );

  const serverDep = bpManifest.dependencies?.find(
    (d) => d.module_name === "@minecraft/server",
  );
  check(
    'BP depends on @minecraft/server "2.12.0"',
    Boolean(serverDep && serverDep.version === "2.12.0"),
    serverDep
      ? `Found @minecraft/server version=${JSON.stringify(serverDep.version)}`
      : "Missing @minecraft/server dependency",
  );

  check(
    "Both manifests use format_version 2 and min_engine_version [1, 26, 70]",
    bpManifest.format_version === 2 &&
      rpManifest.format_version === 2 &&
      sameVersion(bpManifest.header?.min_engine_version, [1, 26, 70]) &&
      sameVersion(rpManifest.header?.min_engine_version, [1, 26, 70]),
    `BP=(fv=${bpManifest.format_version}, mev=${JSON.stringify(
      bpManifest.header?.min_engine_version,
    )}), RP=(fv=${rpManifest.format_version}, mev=${JSON.stringify(
      rpManifest.header?.min_engine_version,
    )})`,
  );

  const scriptEntryPath = bpScriptMod?.entry
    ? path.join(BP_DIR, bpScriptMod.entry)
    : null;
  check(
    "BP script module points to existing scripts/main.js",
    Boolean(
      bpScriptMod &&
        bpScriptMod.language === "javascript" &&
        bpScriptMod.entry === "scripts/main.js" &&
        scriptEntryPath &&
        fs.existsSync(scriptEntryPath),
    ),
    `language=${JSON.stringify(bpScriptMod?.language)}, entry=${JSON.stringify(
      bpScriptMod?.entry,
    )}`,
  );

  const babyEntity = baby["minecraft:entity"] ?? {};
  const babyForbidden = [];
  const checkContainer = (label, obj) => {
    if (!obj || typeof obj !== "object") return;
    if ("minecraft:explode" in obj) {
      babyForbidden.push(`${label}.minecraft:explode`);
    }
    if ("minecraft:behavior.swell" in obj) {
      babyForbidden.push(`${label}.minecraft:behavior.swell`);
    }
  };
  checkContainer("components", babyEntity.components);
  for (const [groupName, groupBody] of Object.entries(
    babyEntity.component_groups ?? {},
  )) {
    checkContainer(`component_groups.${groupName}`, groupBody);
  }
  check(
    "baby_creeper.json has NO minecraft:explode and NO minecraft:behavior.swell",
    babyForbidden.length === 0,
    `Forbidden components found: ${babyForbidden.join(", ")}`,
  );

  const creeperComponents = creeper["minecraft:entity"]?.components ?? {};
  const breedable = creeperComponents["minecraft:breedable"];
  const offspring = creeperComponents["minecraft:offspring"];
  const breedGoal = creeperComponents["minecraft:behavior.breed"];
  const temptGoal = creeperComponents["minecraft:behavior.tempt"];
  const interact = creeperComponents["minecraft:interact"];
  const creeperFvParts = String(creeper.format_version ?? "")
    .split(".")
    .map((n) => Number.parseInt(n, 10));
  const creeperFvOk =
    creeperFvParts.length >= 2 &&
    (creeperFvParts[0] > 1 ||
      (creeperFvParts[0] === 1 && creeperFvParts[1] >= 26));
  check(
    "creeper.json uses format_version >= 1.26.0 with base breed goal",
    Boolean(creeperFvOk && breedGoal),
    `format_version=${JSON.stringify(creeper.format_version)}, breedGoal=${JSON.stringify(breedGoal)}`,
  );
  check(
    "creeper.json has minecraft:breedable (require_tame: false, minecraft:gunpowder)",
    Boolean(
      breedable &&
        breedable.require_tame === false &&
        Array.isArray(breedable.breed_items) &&
        breedable.breed_items.includes("minecraft:gunpowder"),
    ),
    `Found breedable=${JSON.stringify(breedable)}`,
  );
  check(
    "creeper.json has minecraft:behavior.tempt for minecraft:gunpowder and array minecraft:interact",
    Boolean(
      temptGoal &&
        Array.isArray(temptGoal.items) &&
        temptGoal.items.includes("minecraft:gunpowder") &&
        Array.isArray(interact?.interactions),
    ),
    `Found tempt=${JSON.stringify(temptGoal)}, interactionsIsArray=${Array.isArray(interact?.interactions)}`,
  );
  check(
    'creeper.json has minecraft:offspring (offspring_pairs["minecraft:creeper"] === "crep:baby_creeper")',
    Boolean(
      offspring &&
        offspring.offspring_pairs?.["minecraft:creeper"] === "crep:baby_creeper",
    ),
    `Found offspring=${JSON.stringify(offspring)}`,
  );

  const babyMovement = babyEntity.components?.["minecraft:movement"];
  check(
    "baby_creeper.json defines base minecraft:movement",
    Boolean(babyMovement && typeof babyMovement.value === "number"),
    `Found base minecraft:movement=${JSON.stringify(babyMovement)}`,
  );

  const rangeViolations = [];
  for (const entPath of walkJsonFiles(path.join(BP_DIR, "entities"))) {
    const rel = toPosix(path.relative(REPO_ROOT, entPath));
    const ent = readJson(entPath)?.["minecraft:entity"] ?? {};
    const containers = [
      ["components", ent.components ?? {}],
      ...Object.entries(ent.component_groups ?? {}).map(([g, body]) => [
        `component_groups.${g}`,
        body ?? {},
      ]),
    ];
    for (const [label, map] of containers) {
      const timer = map["minecraft:timer"];
      if (timer && "time" in timer) {
        const t = timer.time;
        const ok =
          t &&
          typeof t === "object" &&
          !Array.isArray(t) &&
          typeof t.min === "number" &&
          typeof t.max === "number" &&
          Number.isFinite(t.min) &&
          Number.isFinite(t.max);
        if (!ok) {
          rangeViolations.push(`${rel}:${label}.minecraft:timer.time=${JSON.stringify(t)}`);
        }
      }
      const look = map["minecraft:behavior.look_at_player"];
      if (look && "look_time" in look) {
        const lt = look.look_time;
        const ok =
          lt &&
          typeof lt === "object" &&
          !Array.isArray(lt) &&
          typeof lt.min === "number" &&
          typeof lt.max === "number" &&
          Number.isFinite(lt.min) &&
          Number.isFinite(lt.max);
        if (!ok) {
          rangeViolations.push(
            `${rel}:${label}.minecraft:behavior.look_at_player.look_time=${JSON.stringify(lt)}`,
          );
        }
      }
    }
  }
  check(
    "All BP entity minecraft:timer.time and look_time fields use strict 1.26.70 { min, max } objects",
    rangeViolations.length === 0,
    `Violations: ${rangeViolations.join(", ")}`,
  );

  const babyClientPath = path.join(RP_DIR, "entity", "baby_creeper.entity.json");
  const babyGeoPath = path.join(RP_DIR, "models", "entity", "baby_creeper.geo.json");
  const babyClient = fs.existsSync(babyClientPath) ? readJson(babyClientPath) : null;
  const babyGeo = fs.existsSync(babyGeoPath) ? readJson(babyGeoPath) : null;
  const babyDesc = babyClient?.["minecraft:client_entity"]?.description;
  const babyGeoId = babyGeo?.["minecraft:geometry"]?.[0]?.description?.identifier;
  check(
    "baby_creeper.entity.json uses self-contained geometry, creeper material, and scripts.initialize",
    Boolean(
      babyDesc &&
        babyDesc.geometry?.default === "geometry.crep.baby_creeper" &&
        babyGeoId === "geometry.crep.baby_creeper" &&
        babyDesc.materials?.default === "creeper" &&
        Array.isArray(babyDesc.scripts?.initialize) &&
        babyDesc.scripts.initialize.length > 0 &&
        !("min_engine_version" in babyDesc),
    ),
    `Found desc=${JSON.stringify({
      geometry: babyDesc?.geometry,
      geoId: babyGeoId,
      materials: babyDesc?.materials,
      hasInitialize: Array.isArray(babyDesc?.scripts?.initialize),
      min_engine_version: babyDesc?.min_engine_version,
    })}`,
  );

  // --- Audio & Asset Audits ---
  const soundDefsPath = path.join(RP_DIR, "sounds", "sound_definitions.json");
  let soundDefsMap = null;
  const soundViolations = [];
  if (!fs.existsSync(soundDefsPath)) {
    soundViolations.push("Missing resource_packs/crep_rp/sounds/sound_definitions.json");
  } else {
    try {
      const soundDefs = readJson(soundDefsPath);
      const defs = soundDefs?.sound_definitions;
      if (!defs || typeof defs !== "object" || Array.isArray(defs) || Object.keys(defs).length === 0) {
        soundViolations.push("sound_definitions must be a non-empty object");
      } else {
        soundDefsMap = defs;
        const rpRootResolved = path.resolve(RP_DIR);
        for (const [eventId, def] of Object.entries(defs)) {
          if (!Array.isArray(def?.sounds) || def.sounds.length === 0) {
            soundViolations.push(`${eventId}: sounds must be a non-empty array`);
            continue;
          }
          for (const entry of def.sounds) {
            const soundName = typeof entry === "string" ? entry : entry?.name;
            if (typeof soundName !== "string" || soundName.length === 0) {
              soundViolations.push(`${eventId}: sound entry missing valid string name`);
              continue;
            }
            if (/\.(ogg|fsb|obb)$/i.test(soundName)) {
              soundViolations.push(`${eventId}: "${soundName}" must omit file extension`);
              continue;
            }
            if (
              soundName.startsWith("/") ||
              soundName.includes("\\") ||
              soundName.split("/").includes("..")
            ) {
              soundViolations.push(`${eventId}: invalid relative sound path "${soundName}"`);
              continue;
            }
            const oggPath = path.resolve(rpRootResolved, `${soundName}.ogg`);
            const fsbPath = path.resolve(rpRootResolved, `${soundName}.fsb`);
            const inRp =
              oggPath.startsWith(rpRootResolved + path.sep) &&
              fsbPath.startsWith(rpRootResolved + path.sep);
            const hasOgg =
              inRp && fs.existsSync(oggPath) && fs.statSync(oggPath).isFile();
            const hasFsb =
              inRp && fs.existsSync(fsbPath) && fs.statSync(fsbPath).isFile();
            if (!hasOgg && !hasFsb) {
              soundViolations.push(
                `${eventId}: "${soundName}" missing matching .ogg/.fsb inside resource_packs/crep_rp/`,
              );
            }
          }
        }
      }
    } catch (err) {
      soundViolations.push(`Invalid JSON in sound_definitions.json: ${err.message}`);
    }
  }
  check(
    "sound_definitions.json paths resolve to real .ogg/.fsb files inside RP",
    soundViolations.length === 0,
    soundViolations.join("; "),
  );

  const obbFiles = [
    ...walkAllFiles(path.join(REPO_ROOT, "behavior_packs")),
    ...walkAllFiles(path.join(REPO_ROOT, "resource_packs")),
  ]
    .filter((filePath) => filePath.toLowerCase().endsWith(".obb"))
    .map((filePath) => toPosix(path.relative(REPO_ROOT, filePath)));
  check(
    "Zero stray .obb files inside behavior_packs/ or resource_packs/",
    obbFiles.length === 0,
    `Found .obb files: ${obbFiles.join(", ")}`,
  );

  const scriptFiles = walkAllFiles(path.join(BP_DIR, "scripts")).filter((filePath) =>
    filePath.endsWith(".js"),
  );
  const referencedSoundIds = new Map();
  const stripCommentsKeepStrings =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  const quotedLiteralRegex =
    /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|`([^`\\]*(?:\\.[^`\\]*)*)`/g;
  for (const scriptPath of scriptFiles) {
    const rel = toPosix(path.relative(REPO_ROOT, scriptPath));
    const source = fs.readFileSync(scriptPath, "utf8");
    const stripped = source.replace(stripCommentsKeepStrings, (_m, str) =>
      str !== undefined ? str : "",
    );
    quotedLiteralRegex.lastIndex = 0;
    let match;
    while ((match = quotedLiteralRegex.exec(stripped)) !== null) {
      const value = match[1] ?? match[2] ?? match[3];
      if (/^crep\.[a-z0-9_.-]+$/i.test(value)) {
        const refs = referencedSoundIds.get(value) ?? [];
        refs.push(rel);
        referencedSoundIds.set(value, refs);
      }
    }
  }
  const missingSoundIds = [];
  if (referencedSoundIds.size === 0) {
    missingSoundIds.push("No crep.* sound event IDs referenced in behavior_packs/crep_bp/scripts/");
  } else if (!soundDefsMap) {
    missingSoundIds.push("Cannot verify referenced crep.* IDs because sound_definitions.json is invalid/missing");
  } else {
    for (const [soundId, refs] of referencedSoundIds.entries()) {
      if (!Object.prototype.hasOwnProperty.call(soundDefsMap, soundId)) {
        missingSoundIds.push(`${soundId} (referenced in ${[...new Set(refs)].join(", ")})`);
      }
    }
  }
  check(
    "Custom crep.* sound event IDs referenced in BP scripts are defined in sound_definitions.json",
    missingSoundIds.length === 0,
    `Missing/undefined: ${missingSoundIds.join("; ")}`,
  );

  // --- Model & Animation Sanity Audits ---
  const nukeGeoPath = path.join(RP_DIR, "models", "entity", "nuke_cloud.geo.json");
  const nukeAnimPath = path.join(RP_DIR, "animations", "nuke_cloud.animation.json");
  let nukeGeo = null;
  let nukeAnim = null;
  const boneViolations = [];
  try {
    nukeGeo = readJson(nukeGeoPath);
  } catch (err) {
    boneViolations.push(`Failed reading nuke_cloud.geo.json: ${err.message}`);
  }
  try {
    nukeAnim = readJson(nukeAnimPath);
  } catch (err) {
    boneViolations.push(`Failed reading nuke_cloud.animation.json: ${err.message}`);
  }
  if (nukeGeo && nukeAnim) {
    const geoBones = new Set(
      (nukeGeo?.["minecraft:geometry"]?.[0]?.bones ?? [])
        .map((bone) => bone?.name)
        .filter((name) => typeof name === "string"),
    );
    let animatedBoneRefs = 0;
    for (const [animName, animBody] of Object.entries(nukeAnim?.animations ?? {})) {
      for (const boneName of Object.keys(animBody?.bones ?? {})) {
        animatedBoneRefs += 1;
        if (!geoBones.has(boneName)) {
          boneViolations.push(`${animName} references missing bone "${boneName}"`);
        }
      }
    }
    if (animatedBoneRefs === 0) {
      boneViolations.push("nuke_cloud.animation.json defines zero animated bone tracks");
    }
  }
  check(
    "nuke_cloud.animation.json animated bone names exist in nuke_cloud.geo.json",
    boneViolations.length === 0,
    boneViolations.join("; "),
  );

  const nukeDesc = nukeGeo?.["minecraft:geometry"]?.[0]?.description;
  const boundsW = nukeDesc?.visible_bounds_width;
  const boundsH = nukeDesc?.visible_bounds_height;
  check(
    "nuke_cloud.geo.json visible_bounds_width and visible_bounds_height are >= 160",
    typeof boundsW === "number" &&
      Number.isFinite(boundsW) &&
      boundsW >= 160 &&
      typeof boundsH === "number" &&
      Number.isFinite(boundsH) &&
      boundsH >= 160,
    `Found visible_bounds_width=${JSON.stringify(boundsW)}, visible_bounds_height=${JSON.stringify(boundsH)}`,
  );

  return results;
}

function main() {
  const { ajv, loadedCount, appliedShims } = createAjvValidator();
  console.log(
    `Loaded ${loadedCount} schemas from @minecraft/bedrock-schemas/schemas/.`,
  );
  console.log(
    "Note: BP/RP manifest.json validated against local retail format_version 2 schema (upstream package ships stub/v3 string-version manifest schemas).",
  );
  console.log(
    `Upstream @minecraft/bedrock-schemas@1.26.70 in-memory shims (${appliedShims.length}):`,
  );
  for (const shim of appliedShims) {
    console.log(`  * ${shim}`);
  }
  console.log("");

  const jsonFiles = [...walkJsonFiles(BP_DIR), ...walkJsonFiles(RP_DIR)];
  if (jsonFiles.length === 0) {
    console.error("FAIL: No JSON files found in behavior_packs/crep_bp or resource_packs/crep_rp.");
    process.exit(1);
  }

  let failed = 0;
  let passed = 0;
  const compiledCache = new Map();

  console.log("=== JSON Schema Validation ===");
  for (const absPath of jsonFiles) {
    const relPath = toPosix(path.relative(REPO_ROOT, absPath));
    const target = resolveSchemaForFile(relPath);
    if (!target) {
      console.log(`FAIL  ${relPath} (no schema mapping defined)`);
      failed += 1;
      continue;
    }

    let data;
    try {
      data = readJson(absPath);
    } catch (err) {
      console.log(`FAIL  ${relPath} (invalid strict JSON: ${err.message})`);
      failed += 1;
      continue;
    }

    let validate = compiledCache.get(target.uri);
    if (!validate) {
      validate = ajv.getSchema(target.uri);
      if (!validate) {
        console.log(`FAIL  ${relPath} (schema not loaded: ${target.uri})`);
        failed += 1;
        continue;
      }
      compiledCache.set(target.uri, validate);
    }

    const ok = validate(data);
    if (ok) {
      console.log(`PASS  ${relPath} [${target.label}]`);
      passed += 1;
    } else {
      console.log(`FAIL  ${relPath} [${target.label}]`);
      console.log(formatAjvErrors(validate.errors));
      failed += 1;
    }
  }

  console.log("\n=== Cross-File Manifest, Entity, Audio & Model Audits ===");
  const audits = runCrossFileAudits();
  let auditPassed = 0;
  let auditFailed = 0;
  for (const audit of audits) {
    if (audit.ok) {
      console.log(`PASS  ${audit.name}`);
      auditPassed += 1;
    } else {
      console.log(`FAIL  ${audit.name}`);
      console.log(`    - ${audit.detail}`);
      auditFailed += 1;
    }
  }

  console.log(
    `\nSummary: Schemas ${passed} passed / ${failed} failed | Audits ${auditPassed} passed / ${auditFailed} failed`,
  );

  if (failed > 0 || auditFailed > 0) {
    process.exit(1);
  }
}

main();
