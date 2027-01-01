#!/usr/bin/env node
/**
 * setup-flbash.js — install / repair fl-bash for Windows 7 and point Pi at it.
 *
 * fl-bash is LarryE135/fl-bash (MIT). The release binary imports
 * GetSystemTimePreciseAsFileTime (a Win8+ API), so on Windows 7 it fails with
 * 0xC0000139. This script:
 *   1. verifies flash-sh.exe exists (download it from the releases page if not),
 *   2. renames that import to GetSystemTimeAsFileTime (PE import-table patch,
 *      reversible via patches.json),
 *   3. drops the two Win7 stub DLLs next to it (api-ms-win-core-synch-l1-2-0.dll,
 *      bcryptprimitives.dll),
 *   4. writes "shellPath" into Pi's settings.json.
 *
 * Usage:
 *   node scripts/setup-flbash.js [--dir <install dir>] [--settings <settings.json>] [--no-settings]
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const args = process.argv.slice(2);
function arg(name, dflt) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
}
const noSettings = args.includes("--no-settings");
const agentDir = process.env.PI_CODING_AGENT_DIR || path.join(process.env.USERPROFILE || process.env.HOME || ".", ".pi", "agent");
const installDir = arg("--dir", path.resolve(agentDir, "..", "bin", "fl-bash"));
const settingsPath = arg("--settings", path.join(agentDir, "settings.json"));
const exe = path.join(installDir, "flash-sh.exe");

function log(...a) { console.log("[fl-bash]", ...a); }

if (!fs.existsSync(installDir)) fs.mkdirSync(installDir, { recursive: true });

if (!fs.existsSync(exe)) {
  log(`missing ${exe}`);
  log("download the Windows build from https://github.com/LarryE135/fl-bash/releases");
  log(`then save it as ${exe} and re-run this script (or pass --exe <file> to copy it)`);
  const src = arg("--exe");
  if (src && fs.existsSync(src)) {
    fs.copyFileSync(src, exe);
    log("copied", src, "->", exe);
  } else {
    process.exit(1);
  }
}

// 1) PE import patch (no-op if already patched)
const patcher = path.join(__dirname, "patch-import.js");
try {
  const out = execFileSync(process.execPath, [patcher, exe, "GetSystemTimePreciseAsFileTime", "GetSystemTimeAsFileTime", "--dll", "kernel32.dll"], { encoding: "utf8" });
  log(out.trim().split("\n").pop());
} catch (e) {
  log("patch step:", (e.stdout || e.message || "").toString().trim().slice(0, 200));
}

// 2) stub DLLs (base64 in stubs/)
for (const f of fs.readdirSync(path.join(__dirname, "..", "stubs"))) {
  if (!f.endsWith(".b64")) continue;
  const target = path.join(installDir, f.replace(/\.b64$/, ""));
  const buf = Buffer.from(fs.readFileSync(path.join(__dirname, "..", "stubs", f), "utf8"), "base64");
  fs.writeFileSync(target, buf);
  log("stub", path.basename(target), buf.length, "bytes");
}

// 3) settings.json shellPath
if (!noSettings) {
  try {
    const j = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    if (j.shellPath !== exe) {
      const bak = settingsPath + ".bak-flbash";
      fs.writeFileSync(bak, fs.readFileSync(settingsPath));
      j.shellPath = exe;
      fs.writeFileSync(settingsPath, JSON.stringify(j, null, 2) + "\n");
      log("shellPath set to", exe, "(backup:", bak + ")");
    } else {
      log("shellPath already", exe);
    }
  } catch (e) {
    log("could not update settings.json:", e.message);
  }
}

log("done");
