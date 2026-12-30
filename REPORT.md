# Crep v2 — Build & Verification Report

**Branch:** `feat/crep-v2` (from `b20b5d7`, local, not pushed)  
**Target Platform:** Minecraft Bedrock `1.26.70` retail (`@minecraft/server` `2.12.0`, stable — zero experimental/beta flags)  
**Pack Layout:** `behavior_packs/crep_bp/` + `resource_packs/crep_rp/` (zero third-party dependencies, `.obb` files, or dev/test files inside either pack; root `sound.ogg` kept untouched outside packs)

---

## Verification Gate Summary

| Gate | Command | Exit | Status | Notes |
| --- | --- | --- | --- | --- |
| **1. JSON Schema & Cross-File Audit** | `npm run validate:schemas` | `0` | **PASS** | `499` schemas loaded from `@minecraft/bedrock-schemas@1.26.70` (added `rp/sounds`); `15` documented in-memory shims (**0 new**). `17/17` pack JSON files pass (incl. `sound_definitions.json` -> `rp/sounds/index.schema.json`); `18/18` cross-file audits pass (`13` v1 + `5` v2). |
| **2. Script Type-Check & Lint** | `npm run typecheck` / `npm run lint` | `0` / `0` | **PASS** | `tsc --noEmit` (`typescript@5.9.3`, `checkJs: true`, `strict: true`): **0 errors** (with ambient `scripts-dev/bedrock-console.d.ts` included in `tsconfig.json`; see note below). `eslint` (`eslint@9.39.5`, `eslint-plugin-minecraft-linting@2.0.13`): **0 errors, 0 warnings**. |
| **3. Core Unit Tests** | `npm test` | `0` | **PASS** | `21/21` pass, `0` fail (`254.0 ms`, `node:test` with inline `@minecraft/server` + `EasingType` mock): row-strip ellipsoid bounds & `+4` upper cap, 18 unbreakable/fluid exclusions, 30–40 tick crater pacing, sequential FIFO queue + error recovery, single-owner cutscene tracker/timeout/respawn/disconnect idempotency, v2 timing & return-blink peak-darkness invariant, hero camera math/distance (`≤ 52`) & default sightline, `spawnNukeEffects` custom audio + idempotent despawn, blast damage falloff/knockback/immunity. |
| **4.1 Creator Tools Validation** | `npm run validate:mct` | `4` | **PASS (intentional/Marketplace-only suite errors)** | `MINENGINEVER`, `PACKSIZE` (`1,465,322` B / `32` files / `18` folders), and `TEXTURE` all pass; **0 warnings, 0 recommendations**. `errors: 19` = `3` `testFail` summaries + `16` items (`1` `STRICT` `minecraft:creeper` override + `7` `CADDONIREQ` + `8` `CADDONREQ`). Only **1 genuinely new v2 item**: `CADDONREQ` loose `nuke_blast.ogg` in `sounds/crep` (the `CADDONIREQ` item on `animation.crep.nuke_cloud.eruption` is the unchanged v1 identifier already at `HEAD`, so v1 `REPORT.md` had undercounted `14` vs `15` / `17` vs `18`). Not required for side-loaded `.mcaddon`. |
| **4.2 Model Renders (`nuke_cloud`, `baby_creeper`)** | `npm run render:cloud` / `mct render model` | `0` | **PASS** | `mct render model --no-gpu --no-vanilla` (clay views use `--appearance clay`) succeeded cleanly. Rendered `out/nuke_cloud_preview.png` (`348,570` B), `out/nuke_cloud_clay.png` (`75,915` B), `out/nuke_cloud_all_views.png` (`250,859` B), `out/baby_creeper_preview.png` (`58,763` B; visually unchanged, zero regression), plus `out/nuke_cloud_atlas_debug.png` (`124,774` B; RGB + inverted-alpha atlas visualization). |
| **4.3 Add-On Packaging** | `npm run export` (`scripts-dev/export-addon.mjs`) | `0` | **PASS** | Valid `.mcaddon` ZIP (`197,651` B, `52` entries: `12` BP files + `20` RP files + dirs; `zipfile.testzip()` OK). `patched_mct_manifest_bug=True`: `@minecraft/server` stays semver string `"2.12.0"` in both repo and archive. Bundles `crep_rp_rp/sounds/crep/nuke_blast.ogg` (`24,918` B, SHA-256 matches RP & root `sound.ogg`) and `crep_rp_rp/sounds/sound_definitions.json` (`378` B); **0** forbidden entries, **0** `.obb` files anywhere. |

---

## Crep v2 Asset & Gameplay Summary

### 3D Model (`resource_packs/crep_rp/models/entity/nuke_cloud.geo.json`, `148,339` B)
- Single entity (`crep:nuke_cloud`, `geometry.crep.nuke_cloud`, `format_version: "1.12.0"`, 1 draw call for low-end mobile FPS).
- **76 cubes / 912 triangles** (upgraded from v1's 30 cubes / 360 triangles).
- **9 bones** (`root` + 8 dedicated anatomy bones): `fireball_core` (5), `ground_skirt` (14: 8 outer + 6 inner collar), `stem_lower` (8: 2 glowing core + 6 ash ribs), `stem_upper` (8: 2 glowing vein + 6 ash ribs), `wilson_ring` (10: pale condensation collar), `cap_underbelly` (8: 2 throat + 6 curled ember undercut), `cap_outer` (13: 9 billowing torso lobes + 4 rim lips), `cap_crown` (10: 6 shoulders + 3 domes + 1 apex plume).
- **Frustum culling bounds:** `visible_bounds_width: 180`, `visible_bounds_height: 180`, `visible_bounds_offset: [0, 55, 0]`.
- **UV hygiene:** 4 px safe inset inside 64×64 atlas cells, **0 UV cell violations** (`455` distinct face UV definitions), varied rotations and crops across adjacent lobes.
- **Dimensions (16 geo units = 1 block):**
  - **Rest pose:** height `58.77` blk (`minY = -1.70`, span `60.48` blk); `cap_outer` `47.12 × 47.17` (`diamR = 49.15`); `ground_skirt` `29.2 × 26.7` (`diamR = 30.2`); `wilson_ring` `32.4 × 31.1` (`diamR = 33.0`, `Y[24.9, 27.5]`).
  - **Animated full bloom:**
    - `t = 3.20s`: H `62.32`, cap `48.69` W (`52.59` diamR), skirt `30.65` W (`32.05` diamR), wilson `36.29` diamR.
    - `t = 3.65s` (`cloudDespawnTick = 73`): H `63.35`, cap `49.95` W (`53.78` diamR), skirt `31.36` W (`32.69` diamR), wilson `36.96` diamR.
    - `t = 4.00s` (`endTick = 80`): H `63.75`, cap `50.23` W (`54.06` diamR), skirt `31.66` W (`32.96` diamR), wilson `37.28` diamR.

### Procedural Texture (`resource_packs/crep_rp/textures/entity/nuke_cloud.tga`, `262,162` B)
- Generated via `scripts-dev/generate-assets.mjs`: **`256 × 256` uncompressed type-2 32-bit BGRA TGA**, bottom-left origin (`desc = 0x08`), structured as a **4×4 grid of 16 distinct 64×64 procedural tiles** (warped FBM & ridge noise).
- **Inverted `entity_emissive` alpha polarity** (verified against vanilla `v1.26.70.3` `spider.tga`/`enderman.tga`/`blaze.tga`):
  - **Row 0 (Plasma):** `alpha = 3` full emissive core (`plasmaVein` `3–29`, avg `11.6`).
  - **Row 1 (Embers & Backlit Underbelly):** `alpha = 70–118` (hotter cracks lower alpha, cooled crust higher).
  - **Row 2 (Smoke Crown/Stem/Storm):** `alpha = 255` matte world-lit charcoal/ash billows with bounce-lit undersides.
  - **Row 3 (Ground Dust & Wilson Ring):** `alpha = 255` matte dusty tan-grey surge and pale-white condensation mist.
- **Note on `mct render model` preview:** `mct` treats `.tga` alpha as straight transparency rather than Bedrock's `entity_emissive` shader, so `out/nuke_cloud_preview.png` displays the opaque matte skirt, smoke crown, and pale `wilson_ring`, while `out/nuke_cloud_clay.png` and `out/nuke_cloud_all_views.png` show the full 76-cube silhouette and `out/nuke_cloud_atlas_debug.png` shows RGB + inverted-alpha zones side by side.
- All 5 pre-existing PNGs (`baby_creeper.png`, `nuke_shockwave.png`, `nuke_rim_smoke.png`, and both `pack_icon.png` files) remain byte-identical to `HEAD`.

### Animation & Particles
- **`resource_packs/crep_rp/animations/nuke_cloud.animation.json` (`10,103` B, `format_version: "1.8.0"`):** `animation.crep.nuke_cloud.eruption`, `loop: "hold_on_last_frame"`, `animation_length: 4.0`, **`118` `catmullrom` keyframes** (`4` plain_vec on `root`).
  - **4 beats:** Ignition (`0.0–0.4s`), Ascent & Shock (`0.4–1.3s`, `wilson_ring` snaps wide ~`0.4–0.78s`), Billow & Roll (`1.3–3.2s`, counter-rotating `cap_outer` `+18°` vs `cap_crown` `-15°`), Looming Finish (`3.2–4.0s`, slow rise & expansion past `cloudDespawnTick = 3.65s`).
  - Scale keyframes strictly rise `1.3s–4.0s` (uniform cubic Catmull-Rom has a negligible `0.0019` / ~`0.17%` undershoot on `fireball_core` right at `t = 1.35s` after its `0.4s → 1.3s` `1.34 → 1.14` cool-down; all outer silhouette dimensions monotonically grow through `4.00s`).
- **Particles (`num_particles: 1` unchanged for mobile FPS):**
  - `resource_packs/crep_rp/particles/nuke_rim_smoke.particle.json` (`1,982` B): `max_lifetime: 3.9`s (was `2.0`s), `initial_speed: 1.0–2.1`, drag `1.05`, size `4.2 → 9.8`.
  - `resource_packs/crep_rp/particles/nuke_shockwave.particle.json` (`1,468` B): `max_lifetime: 2.4`s (was `1.4`s), size `2.4 → 28.4`.

### Cutscene Timing, Hero Camera Framing & Crater Pacing
- **Timeline (`4.0s` / `80` ticks @ 20 TPS, `config.js`):**
  - `showStartTick`: `3` (`0.15s`, inside `initialFlash` peak `[t1, t5]`).
  - `initialFlash`: `fadeInTime: 0.05`, `holdTime: 0.2`, `fadeOutTime: 0.55` (clears `t16` / `0.80s`).
  - `cameraEaseSeconds`: `3.2` (`64` ticks; `t4 → t68`, `EasingType.OutCubic`).
  - `shake`: `duration: 3.35`, `intensity: 0.65`, `stackedIntensity: 0.85`, `stackedDuration: 0.8`.
  - `returnBlinkTick`: `68` (`3.40s`); `returnBlink`: `fadeInTime: 0.15`, `holdTime: 0.25`, `fadeOutTime: 0.2` → peak darkness **`[t71, t76]`** (`3.55–3.80s`), clears `t80` (`4.00s`).
  - `cloudDespawnTick`: **`73`** (`3.65s`, strictly inside peak darkness `[71, 76]`, `2t`/`3t` margins).
  - `restoreTick`: **`74`** (`3.70s`, strictly inside peak darkness `[71, 76]`, `3t`/`2t` margins, 1t after cloud despawn).
  - `endTick`: **`80`** (`4.00s`, blast damage runs as return blink clears; audio tail decays naturally through `6.64s`).
  - `safetyTimeoutTicks`: `140` (`7.00s`).
- **Hero camera math (`config.js` + `cutscene.js`):**
  - Height `cameraUpDist: 14` (was `26`), distance `cameraBackDist: 40 → 46` (`cameraPullBackExtra: 6`), upward look-at `cameraLookYOffsetStart: 22 → cameraLookYOffsetEnd: 30`.
  - 3D Euclidean distance from center: **`42.38 → 48.08` blocks** (`≤ 52`, safe on 4-chunk mobile render distance).
  - Upward camera pitch: **`+11.31° → +19.18°`** looking up into the 63+ block towering crown.
- **Crater pacing (`config.js`; `craterJob.js` untouched):**
  - `sliceTicksTarget: 36` (`1.80s`), `stripsPerYield: 18` (~35–36 yields over ~637–660 row strips). Exact row-strip ellipsoid geometry, `+4` upper Y cap, and 18 unbreakable/fluid exclusions preserved.

### Custom Audio (`resource_packs/crep_rp/sounds/**`)
- **Source:** repo-root `sound.ogg` (`24,918` B, kept untouched outside packs). Zero `.obb` files existed anywhere in the repo or packs.
- **Pack asset:** `resource_packs/crep_rp/sounds/crep/nuke_blast.ogg` (lossless `cp -p` copy, byte-identical, `sha256: 97caa8939dd51085bd0a78573c217691df809acc81d29915b7f5c88376da4202`).
- **Format & duration:** Ogg Vorbis v0, **mono (1 ch)**, **`11,025 Hz`**, **`29,000 bps` nominal** (`30.04 kbps` avg container), `9` Ogg pages (CRC32 valid), `73,152` samples = **`6.635102 s` (`132.702` ticks @ 20 TPS)**. Native mono 11,025 Hz kept without lossy re-encoding.
- **Envelope sync:** `0.00–0.24s` leading ramp (`-20 dBFS` @ `0.253s`), `0.25–1.75s` peak roar (global peak `+0.55 dBFS` @ `0.412s`), `1.75–4.00s` heavy rumble, `4.00–6.64s` tail decay past the `4.0s` cutaway.
- **Registration (`resource_packs/crep_rp/sounds/sound_definitions.json`, `378` B, `format_version: "1.14.0"`):**
  - Event ID: `crep.nuke_blast`, sound ref `"sounds/crep/nuke_blast"` (no `.ogg`), `category: "block"`, `min_distance: 48`, `max_distance: 160` (unattenuated across the `42.38–48.08` block aerial cutaway), `volume: 1.0`, `stream: false`, `load_on_low_memory: false`, `is3D: true`.
- **Script wiring (`config.js` + `nukeVisuals.js`):** Single `boomPrimary` trigger plays `crep.nuke_blast` (`volume: 1.0`, `pitch: 1.0` to avoid clipping the `+0.55 dBFS` peak), replacing placeholder vanilla `random.explode` + `ambient.weather.thunder`; `random.fuse` retained for priming.

---

## Tooling & Validation Updates

### `scripts-dev/validate-schemas.mjs` (17/17 Schemas, 18/18 Audits, 15 Existing Shims)
- Added `"rp/sounds"` to `SCHEMA_DIRS` (`499` schemas total) and routed `resource_packs/crep_rp/sounds/sound_definitions.json` to upstream `rp/sounds/index.schema.json`. **0 new shims required.**
- **5 new v2 cross-file audits added** (all 13 v1 audits retained intact):
  1. `sound_definitions.json` paths resolve to real `.ogg`/`.fsb` files inside `resource_packs/crep_rp/` (non-empty `sounds`, no extension, no path traversal).
  2. Zero stray `.obb` files inside `behavior_packs/` or `resource_packs/`.
  3. Custom `crep.*` sound event IDs referenced in `behavior_packs/crep_bp/scripts/` (comments stripped, non-empty required) are defined in `sound_definitions.json`.
  4. `nuke_cloud.animation.json` animated bone names exist in `nuke_cloud.geo.json`.
  5. `nuke_cloud.geo.json` `visible_bounds_width` and `visible_bounds_height` are `>= 160`.
- **15 upstream `@minecraft/bedrock-schemas@1.26.70` in-memory shims retained** (`node_modules/` untouched):
  - Missing `common/expression.schema.json` (27 upstream `$ref` targets)
  - `bp/entities/entity_minecraft_behavior_tempt.schema.json`: `items.anyOf` missing `string[]`
  - `bp/entities/entity_minecraft_explode.schema.json`: `fuse_length` typed `integer` (vanilla uses `1.5`)
  - `bp/entities/entity_minecraft_navigation_walk.schema.json`: `using_door_annotation` typed `string` (vanilla uses `true`)
  - `bp/entities/entity_minecraft_timer.schema.json`: tightened `time` to required `{ min, max }` object (retail `1.26.70` strict)
  - `rp/models/description.schema.json`: `visible_bounds_offset` typed `string[]` -> `number[3]`
  - `rp/models/{down,east,north,south,up,west}.schema.json`: `uv`/`uv_size` typed `string[]` -> `number[2]`
  - `rp/models/index.schema.json`: bone/cube vector arrays typed `string[]` -> `number[]`
  - `rp/fogs/fog_settings.schema.json`: `description.identifier` typed `boolean` -> `string`
  - `rp/texts/languages.schema.json`: typed `object` -> `string[]`
  - Manifests validated against local retail `format_version: 2` schema (upstream ships stub / v3 string-version schemas).

### TypeScript Ambient Typing Fix (`scripts-dev/bedrock-console.d.ts`)
- Root `npm install` pruned 17 extraneous `@types/node` and `undici-types` entries from `package-lock.json` (`package.json` untouched), surfacing 10 `TS2584: Cannot find name 'console'` errors under `lib: ["ES2022"]`.
- Added minimal ambient declaration `scripts-dev/bedrock-console.d.ts` (`console.{log,warn,error}`) and included it in `tsconfig.json`, keeping `package.json` and both packs clean without DOM/Node type bleed.

### Historical v1 Fixes Preserved Intact
- **`mct export` manifest mutation workaround:** `scripts-dev/export-addon.mjs` stages a temp copy and restores `@minecraft/server` to semver string `"2.12.0"` (working around `@minecraft/creator-tools@0.23.1` `setModuleVersion` rewriting it to `[2, 12, 0]`).
- **`creeper.json` & `baby_creeper.json` hardening:** `format_version: "1.26.70"`, `breed_items: ["minecraft:gunpowder"]`, `tempt` goal, array `interact`, `blend_attributes: false` / `inherit_tamed: false` on `minecraft:offspring`, base `minecraft:movement: { value: 0.25 }`, no `minecraft:explode` / `minecraft:behavior.swell` on `baby_creeper`, `minecraft:timer.time: { min: 1.5, max: 1.5 }`.
- **Self-contained `baby_creeper` RP:** `geometry.crep.baby_creeper` (`64×32` 6-cube model), vanilla `"creeper"` material, `scripts.initialize`, inherited `[1, 26, 70]` engine version.
- **Single-owner cutscene safety:** `cutscene.js` exclusively owns per-player restore, `safetyTimeoutTicks` (`140`), respawn reset, and disconnect cleanup; `coordinator.js` preserves the sequential FIFO crater queue and never tears down player cutscenes.
- **EULA / BDS guardrail:** **no Minecraft EULA was accepted** and **no Bedrock Dedicated Server was launched**.

---

## Key Output Artifacts

- **Packaged Add-On:** `out/dist/-Crep-bedrock-add-on.mcaddon` (`197,651` bytes, `52` entries)
- **Model & Texture Previews:**
  - `out/nuke_cloud_preview.png` (`348,570` B; textured three-quarter — matte skirt, crown & pale `wilson_ring`)
  - `out/nuke_cloud_clay.png` (`75,915` B; clay three-quarter — full 76-cube organic silhouette)
  - `out/nuke_cloud_all_views.png` (`250,859` B; 4-view clay turnaround)
  - `out/baby_creeper_preview.png` (`58,763` B; textured three-quarter — zero regression)
  - `out/nuke_cloud_atlas_debug.png` (`124,774` B; `256×256` RGB + inverted-alpha emissive polarity visualization)
- **Creator Tools Report:** `out/mct-validate/-crep-bedrock-add-on.{mcr.json,csv,report.html}` (`16,653` B / `4,078` B / `19,464` B)

---

## Manual Asset Polish (Optional Outside Scaffolding)

- Refine `resource_packs/crep_rp/models/entity/nuke_cloud.geo.json` and `textures/entity/nuke_cloud.tga` in Blockbench (keep low alpha = emissive, high alpha = matte if retaining `entity_emissive`).
- Optionally normalize/soft-limit `sound.ogg` (currently `+0.55 dBFS` peak with 45 clipped float samples) if louder master headroom is desired on mobile speakers.
- Customize `resource_packs/crep_rp/textures/entity/baby_creeper.png` tint if desired.

---

## Live Phone / Bedrock 1.26.70 Smoke-Test Checklist

The following require live client testing and could not be executed headlessly:
- [ ] Two vanilla creepers fed gunpowder breed into **Crep** (`crep:baby_creeper`, `0.55x` tinted scale, natural leg/head animations, zero Content Log errors).
- [ ] Single Crep pauses/slows (`movement: 0.08`), pulses/flashes with `random.fuse`, then triggers the **`~4.0s` aerial cutaway** (`initialFlash` cover, `crep:blast_fog` warm tint, towering `63+` blk billowing cloud with smooth `catmullrom` motion, glowing plasma/ember `entity_emissive` core & backlit underbelly, crisp pale `wilson_ring`, flat shockwave ring, 8 rim smoke puffs, smooth `~1.8s` ellipsoid crater leaving water/lava & unbreakables intact, heavy **60 max HP** post-animation damage/knockback).
- [ ] Custom **`crep.nuke_blast`** audio plays cleanly at `volume: 1.0` without distortion/clipping across the `42–48` blk aerial cutaway, synced with the flash/eruption peak (~`0.41s`), with its rumble tail decaying naturally past the `4.0s` cutaway through `6.64s`.
- [ ] Low hero camera framing (`14` up, `40 → 46` back, upward pitch `+11.3° → +19.2°`) looks up into the full mushroom cloud with **zero frustum/entity culling pop-out** on 4–6 chunk mobile render distance.
- [ ] Return blink (`t68–t80`) cleanly hides cloud despawn (`t73`) and camera/fog/input restore (`t74`); dying/respawning or disconnecting mid-cutscene immediately restores camera, fog, and inputs.
- [ ] 5+ Creps detonated together queue crater carving sequentially without overlapping jobs or crashing, and stack shake cleanly without chain-locking the camera.
- [ ] Underground/roofed detonation skips aerial pull and runs local flash + shake + cloud + crater.
- [ ] `mobGriefing = false` skips crater carving while keeping visuals, custom audio, and damage.
- [ ] Real-device FPS, frame-time, and audio loudness check on target low-end phone hardware.
