import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(REPO_ROOT, "out", "dist");
const OUTPUT_FILE = path.join(OUT_DIR, "-Crep-bedrock-add-on.mcaddon");
const BP_MANIFEST = path.join(REPO_ROOT, "behavior_packs", "crep_bp", "manifest.json");
const MCT_BIN = path.join(
  REPO_ROOT,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "mct.cmd" : "mct",
);

function assertScriptDepIsString(manifestObj, label) {
  const dep = (manifestObj.dependencies ?? []).find(
    (d) => d.module_name === "@minecraft/server",
  );
  if (!dep || typeof dep.version !== "string") {
    throw new Error(
      `${label}: expected @minecraft/server dependency version to be a semver string, got ${JSON.stringify(dep?.version)}`,
    );
  }
}

function main() {
  const bpManifestRaw = fs.readFileSync(BP_MANIFEST, "utf8");
  const bpManifestObj = JSON.parse(bpManifestRaw);
  assertScriptDepIsString(bpManifestObj, "repo behavior_packs/crep_bp/manifest.json");

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "crep-export-stage-"));
  const stageOutDir = path.join(stageDir, "out");
  const stageProjDir = path.join(stageDir, "-Crep-bedrock-add-on");

  try {
    fs.mkdirSync(stageOutDir, { recursive: true });
    fs.cpSync(
      path.join(REPO_ROOT, "behavior_packs"),
      path.join(stageProjDir, "behavior_packs"),
      { recursive: true },
    );
    fs.cpSync(
      path.join(REPO_ROOT, "resource_packs"),
      path.join(stageProjDir, "resource_packs"),
      { recursive: true },
    );

    // Run mct export addon on a staging copy because @minecraft/creator-tools@0.23.1
    // (TaskWorker setModuleVersion) mutates @minecraft/server "2.12.0" -> [2, 12, 0] in place.
    execFileSync(
      MCT_BIN,
      ["export", "addon", "-i", stageProjDir, "-o", stageOutDir, "--format", "mcaddon"],
      { cwd: REPO_ROOT, stdio: "inherit" },
    );

    const exported = fs
      .readdirSync(stageOutDir)
      .filter((f) => f.endsWith(".mcaddon"));
    if (exported.length !== 1) {
      throw new Error(`Expected exactly 1 .mcaddon in ${stageOutDir}, got: ${exported.join(", ")}`);
    }

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const rawZip = path.join(stageOutDir, exported[0]);

    // Restore exact repo behavior_packs/crep_bp/manifest.json inside the archive if mct rewrote it,
    // and assert zero forbidden dev/root entries and valid string @minecraft/server version.
    execFileSync(
      "python3",
      [
        "-c",
        `
import sys, zipfile, json
src_zip, dst_zip, bp_manifest_path = sys.argv[1], sys.argv[2], sys.argv[3]
bp_manifest_bytes = open(bp_manifest_path, "rb").read()
forbidden = ("node_modules/", "tests/", "scripts-dev/", ".git/", "package.json", "tsconfig.json", "eslint.config.mjs", "REPORT.md", ".gitignore")
patched = False
with zipfile.ZipFile(src_zip, "r") as zin, zipfile.ZipFile(dst_zip, "w", compression=zipfile.ZIP_DEFLATED) as zout:
    for info in zin.infolist():
        if any(f in info.filename for f in forbidden):
            raise SystemExit(f"Forbidden file in exported archive: {info.filename}")
        data = zin.read(info.filename)
        if info.filename.endswith("crep_bp_bp/manifest.json") or info.filename == "crep_bp/manifest.json":
            parsed = json.loads(data.decode("utf-8"))
            dep = next((d for d in parsed.get("dependencies", []) if d.get("module_name") == "@minecraft/server"), None)
            if dep and not isinstance(dep.get("version"), str):
                data = bp_manifest_bytes
                patched = True
        zout.writestr(info, data)
with zipfile.ZipFile(dst_zip, "r") as zchk:
    bad = zchk.testzip()
    if bad:
        raise SystemExit(f"Corrupt ZIP entry: {bad}")
    bp_entries = [n for n in zchk.namelist() if n.endswith("manifest.json") and "rp" not in n.lower()]
    if not bp_entries:
        raise SystemExit("Missing BP manifest.json in exported archive")
    m = json.loads(zchk.read(bp_entries[0]).decode("utf-8"))
    dep = next((d for d in m.get("dependencies", []) if d.get("module_name") == "@minecraft/server"), None)
    if not dep or not isinstance(dep.get("version"), str):
        raise SystemExit(f"Invalid @minecraft/server version in exported BP manifest: {dep}")
print(f"Verified {dst_zip} (patched_mct_manifest_bug={patched}, @minecraft/server={dep['version']!r})")
`,
        rawZip,
        OUTPUT_FILE,
        BP_MANIFEST,
      ],
      { stdio: "inherit" },
    );

    const repoAfter = JSON.parse(fs.readFileSync(BP_MANIFEST, "utf8"));
    assertScriptDepIsString(repoAfter, "repo behavior_packs/crep_bp/manifest.json (post-export)");
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

main();
