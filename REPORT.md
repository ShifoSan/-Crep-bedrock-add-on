# Crep v1 — Build & Verification Report

**Branch:** `feat/crep-v1` (local, not pushed)  
**Target Platform:** Minecraft Bedrock `1.26.70` retail (`@minecraft/server` `2.12.0`, stable — zero experimental/beta flags)  
**Pack Layout:** `behavior_packs/crep_bp/` + `resource_packs/crep_rp/` (zero third-party dependencies or dev/test files inside either pack)

---

## Verification Gate Summary

| Gate | Command | Exit | Status | Notes |
| --- | --- | --- | --- | --- |
| **1. JSON Schema & Manifest Audit** | `npm run validate:schemas` | `0` | **PASS** | `16/16` pack JSON files pass against `@minecraft/bedrock-schemas@1.26.70` (with 15 documented in-memory shims for upstream schema bugs/laxity); `13/13` cross-file manifest/entity audits pass. |
| **2. Script Type-Check & Lint** | `npm run typecheck` / `npm run lint` | `0` / `0` | **PASS** | `tsc --noEmit` (`typescript@5.9.3`, `checkJs: true`, `strict: true`): **0 errors**. `eslint` (`eslint@9.39.5`, `eslint-plugin-minecraft-linting@2.0.13`): **0 errors, 0 warnings**. |
| **3. Core Unit Tests** | `npm test` | `0` | **PASS** | `17/17` pass, `0` fail (`node:test` with inline `@minecraft/server` mock hook): row-strip ellipsoid bounds & `+4` upper cap, unbreakable/fluid exclusions, sequential FIFO queue + error recovery, single-owner cutscene tracker/timeout/respawn/disconnect idempotency, blast damage falloff/knockback/immunity. |
| **4.1 Creator Tools Validation** | `npm run validate:mct` | `4` | **PASS (with intentional/Marketplace-only suite errors)** | Picked up both packs cleanly; `MINENGINEVER`, `PACKSIZE`, `TEXTURE` pass; **0 warnings**. The 14 `addon`-suite error items (`errors: 17` incl. 3 `testFail` summaries) are: 1 intentional `minecraft:creeper` override (`STRICT100`) and 13 Marketplace Cooperative Add-On naming/folder rules (`CADDONIREQ`/`CADDONREQ`, e.g., `crep_blast.json` loose in `fogs/`, `textures/entity/` folder name, `pack_scope: "world"`, RP→BP dep). Not required for side-loaded `.mcaddon`. |
| **4.2 Model Renders (`nuke_cloud`, `baby_creeper`)** | `npm run render:cloud` / `mct render model` | `0` | **PASS** | `mct render model --no-gpu --no-vanilla` succeeded directly. Rendered `out/nuke_cloud_preview.png` (`379,552` B), `out/nuke_cloud_clay.png` (`56,242` B), `out/nuke_cloud_all_views.png` (`158,332` B), and self-contained `out/baby_creeper_preview.png` (`58,763` B; visually verified UV layout, face, speckles, chest core). |
| **4.3 Add-On Packaging** | `npm run export` (`scripts-dev/export-addon.mjs`) | `0` | **PASS** | Valid `.mcaddon` ZIP (`testzip()` OK, 48 entries: 12 BP files + 18 RP files + dirs). Runs `mct export addon` in a temp staging copy and patches around `@minecraft/creator-tools@0.23.1`'s `setModuleVersion` bug so `@minecraft/server` stays semver string `"2.12.0"` in both repo and archive; **0** forbidden dev/root files bundled. |

### Note on Model Preview Rendering (`.tga` Emissive Alpha Polarity)
Verified directly against actual vanilla `.tga` textures in `Mojang/bedrock-samples` (`v1.26.70.3`): Bedrock's `entity_emissive` material uses **inverted alpha polarity** (`alpha=3` full emissive on `spider.tga`/`enderman.tga` eyes, `alpha=90` partial emissive on `blaze.tga`, `alpha=255` matte world-lit body). `resource_packs/crep_rp/textures/entity/nuke_cloud.tga` follows that exact polarity (`alpha=3` incandescent core, `alpha=90` orange-red embers, `alpha=255` matte dust skirt & dark smoke crown). Because `mct render model` treats `.tga` alpha as straight transparency rather than Bedrock's emissive shader, `out/nuke_cloud_preview.png` displays only the opaque matte dust skirt and smoke crown, while `out/nuke_cloud_clay.png` and `out/nuke_cloud_all_views.png` show the full 30-cube mushroom silhouette.

### Upstream `@minecraft/bedrock-schemas@1.26.70` Shims Logged by Gate 1
(Applied in memory inside `scripts-dev/validate-schemas.mjs` only; `node_modules/` untouched.)
- Missing `common/expression.schema.json` (27 upstream `$ref` targets)
- `bp/entities/entity_minecraft_behavior_tempt.schema.json`: `items.anyOf` missing `string[]` (vanilla `cow`/`chicken`/`frog` use string arrays)
- `bp/entities/entity_minecraft_explode.schema.json`: `fuse_length` typed `integer` (vanilla `creeper.json` uses `1.5`)
- `bp/entities/entity_minecraft_navigation_walk.schema.json`: `using_door_annotation` typed `string` (vanilla uses `true`)
- `bp/entities/entity_minecraft_timer.schema.json`: tightened `time` to required `{ min, max }` object (retail Bedrock `1.26.70` rejects scalar/array `timer.time` with `expected an object`)
- `rp/models/description.schema.json`: `visible_bounds_offset` typed `string[]` (numbers required)
- `rp/models/{down,east,north,south,up,west}.schema.json`: `uv`/`uv_size` typed `string[]`
- `rp/models/index.schema.json`: bone/cube vector arrays typed `string[]`
- `rp/fogs/fog_settings.schema.json`: `description.identifier` typed `boolean`
- `rp/texts/languages.json` schema: typed `object` instead of `string[]`
- Manifests validated with strict retail `format_version: 2` schema (upstream ships stub / v3 string-version schemas)

### Bugfix Patch — Creeper Gunpowder Feeding & `mct` Manifest Mutation
- **Critical `mct export` bug caught & fixed:** `@minecraft/creator-tools@0.23.1` (`TaskWorker.mjs` `setModuleVersion`) rewrote `behavior_packs/crep_bp/manifest.json`'s `@minecraft/server` dependency from `"2.12.0"` to `[2, 12, 0]` in place during export. Restored `"2.12.0"` and added `scripts-dev/export-addon.mjs` (staging copy + ZIP manifest restore + string assertion).
- **`creeper.json` audit & hardening vs retail `v1.26.70.3` `cow.json`/`chicken.json`/`frog.json`/`hoglin.json`:** Kept `format_version: "1.26.70"` and base-component placement; updated `breed_items` to explicit `["minecraft:gunpowder"]`; added `minecraft:behavior.tempt` (`priority: 3`, `speed_multiplier: 1.25`, `items: ["minecraft:gunpowder"]`) as an instant in-game override check; added `experience_reward.on_bred`; normalized numeric filter enums (`subject: 1, operator: 0`) to `"other"`/`"=="`; converted `minecraft:interact.interactions` to an array with `subject: "self"` and `play_sounds: ["ignite"]`.

### Bugfix Patch — Crep (`crep:baby_creeper`) Offspring Spawn & Render Hardening
- **`behavior_packs/crep_bp/entities/creeper.json`:** Added `"blend_attributes": false, "inherit_tamed": false` under `minecraft:offspring` so adult creeper attributes (`health: 20`, `movement: 0.2`) are not blended into custom offspring (`crep:baby_creeper`).
- **`behavior_packs/crep_bp/entities/baby_creeper.json`:** Added base `"minecraft:movement": { "value": 0.25 }` directly in `components` (matching vanilla mobs before `minecraft:entity_born` adds `crep:normal`).
- **`resource_packs/crep_rp/models/entity/baby_creeper.geo.json` (new):** Self-contained `1.12.0` 6-cube creeper model (`geometry.crep.baby_creeper`, `64×32` UVs matching vanilla `creeper.geo.json`), eliminating the external `geometry.creeper.v1.8` link (`mct` `UNLINK` recommendation cleared).
- **`resource_packs/crep_rp/entity/baby_creeper.entity.json`:** Removed `"min_engine_version": "1.8.0"` (inherits `[1, 26, 70]` like `nuke_cloud.entity.json`), switched `materials.default` to vanilla `"creeper"`, pointed `geometry.default` to `"geometry.crep.baby_creeper"`, added `scripts.initialize` for `leg_rot`/`is_priming`/`prime_pulse`/`flash`, and matched vanilla `Math.Round` casing.
- **`scripts-dev/validate-schemas.mjs`:** Added 2 cross-file audits covering base `minecraft:movement` and self-contained RP geometry/material/initialization.

### Bugfix Patch — Bedrock `1.26.70` Content Log Parse Error (`minecraft:timer.time`)
- **Root cause confirmed in Android Content Log screenshot:** `crep:baby_creeper` failed to load from JSON with `-> component_groups -> crep:priming -> minecraft:timer -> time: expected an object`, leaving the entity unregistered so creeper breeding could not spawn it.
- **`behavior_packs/crep_bp/entities/baby_creeper.json`:** Changed `component_groups["crep:priming"]["minecraft:timer"].time` from `1.5` to `{ "min": 1.5, "max": 1.5 }` (matches `Mojang/bedrock-samples` `main` `piglin.json` at `format_version: "1.26.70"`).
- **`scripts-dev/validate-schemas.mjs`:** Tightened `entity_minecraft_timer.schema.json` in memory to require `{ min, max }` objects (preventing regression) and added a cross-file audit checking `minecraft:timer.time` and `look_time` across all BP entity files.
- **`creeper.json` double-check:** Verified all fields (`attack.damage: 3` scalar allowed per 26.70 changelog, `look_time: { min: 1, max: 2 }`, `breedable`, `offspring`, `tempt`, `interact`, `explode.fuse_length: 1.5`, `pushable_by_block`/`pushable_by_entity`, `damage_sensor`); zero errors in Content Log.

### Intentional Non-Blocking `mct` Warnings / Recommendations (Supplemental Suites)
- `main` suite: 5 `PRJINT` flags for dev-only root files (`.gitignore`, `scripts-dev/`, `tests/`), 2 `JSONF` warnings on `using_door_annotation` (bool matching retail vanilla `v1.26.70.3`), 1 `STRICT` warning on intentional `minecraft:creeper` override, and 3 `FORMATVER` minor-version recommendations (`1.10.0` / `1.16.100`, matching retail vanilla `creeper.entity.json` and fog schemas). (`UNLINK` recommendation for `geometry.creeper.v1.8` is now resolved.)
- EULA guardrail: **no Minecraft EULA was accepted** and **no Bedrock Dedicated Server was launched**.

---

## Key Output Artifacts

- **Packaged Add-On:** `out/dist/-Crep-bedrock-add-on.mcaddon` (`86,365` bytes, `48` entries)
- **Model Previews:**
  - `out/baby_creeper_preview.png` (textured three-quarter; `geometry.crep.baby_creeper` + `baby_creeper.png`)
  - `out/nuke_cloud_preview.png` (textured three-quarter; matte dust skirt + smoke crown)
  - `out/nuke_cloud_clay.png` (clay three-quarter; full 30-cube mushroom silhouette)
  - `out/nuke_cloud_all_views.png` (4-view clay turnaround)
- **Creator Tools Report:** `out/mct-validate/-crep-bedrock-add-on.{mcr.json,csv,report.html}`

---

## Revisions Verified in Code

1. **`entity_emissive` `.tga` polarity:** Verified against vanilla `v1.26.70.3` pixels (`alpha=3` core, `alpha=90` embers, `alpha=255` matte skirt & crown; bottom-left `desc=0x08` BGRA).
2. **`computeCraterSlices` geometry:** Emits 1-block-thick horizontal row strips `{ y, z, xMin, xMax }` (true ellipsoid, not boxes), top-down, upper Y capped at `+4` above center, `stripsPerYield: 30` (~22 ticks).
3. **Fade-cover timing:** Initial flash `holdTime: 0.18s`; return blink starts at tick `35` (`fadeIn: 0.12s`, `hold: 0.18s`); camera/fog/input restore and `nuke_cloud` despawn happen at **tick `39`** (peak darkness); blast damage runs at **tick `44`**.
4. **Mobile-safe camera pullback:** `36` blocks back, `26` up, `+5` pullback extra (max `48.55` blocks ≤ `50`).
5. **`baby_creeper` cleanup:** No `minecraft:explode`, no `minecraft:behavior.swell`; relies on `target_nearby_sensor` + `crep:priming` (`movement: 0.08`, `1.5s` timer) + synced `crep:is_priming`; RP wires vanilla `variable.leg_rot`, `animation.common.look_at_target`, and `animation.creeper.legs`.
6. **Single-owner cutscene teardown:** `cutscene.js` exclusively owns per-player restore, safety timeout (`80` ticks), respawn reset, and disconnect cleanup; `coordinator.js` never tears down player cutscenes.

---

## Manual Asset Polish (Optional Outside Scaffolding)

- Refine `resource_packs/crep_rp/models/entity/nuke_cloud.geo.json` and `textures/entity/nuke_cloud.tga` in Blockbench (keep low alpha = emissive, high alpha = matte if retaining `entity_emissive`).
- Customize `resource_packs/crep_rp/textures/entity/baby_creeper.png` tint if desired.
- Replace layered pitched vanilla boom audio (`random.explode` + `ambient.weather.thunder`) with a custom `.ogg` via `sound_definitions.json` if custom Foley is wanted.

---

## Live Phone / Bedrock 1.26.70 Smoke-Test Checklist

The following require live client testing and could not be executed headlessly:
- [ ] Two vanilla creepers fed gunpowder breed into **Crep** (`crep:baby_creeper`, `0.55x` tinted scale, natural leg/head animations).
- [ ] Single Crep pauses/slows (`movement: 0.08`), pulses/flashes with `random.fuse`, triggers ~2.2s aerial cutaway with crisp flash cover, `crep:blast_fog` warm tint, emissive `nuke_cloud` glow, flat shockwave ring, 8 rim smoke puffs, clean ~22×12 crater (water/lava & unbreakables intact), and heavy **60 max HP** post-animation damage/knockback.
- [ ] Aerial camera feel & zero frustum culling / entity culling pop-out on 4–6 chunk mobile render distance.
- [ ] Player lands back safely with movement & camera fully unlocked; dying/respawning mid-cutscene immediately restores camera, fog, and inputs.
- [ ] 5+ Creps detonated together queue crater carving sequentially without overlapping jobs or crashing, and stack shake cleanly without chain-locking the camera.
- [ ] Underground/roofed detonation skips aerial pull and runs local flash + shake + cloud + crater.
- [ ] `mobGriefing = false` skips crater carving while keeping visuals and damage.
- [ ] Real-device FPS and frame-time check on target low-end phone hardware.
