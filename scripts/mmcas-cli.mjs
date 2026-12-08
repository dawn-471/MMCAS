#!/usr/bin/env node
/**
 * mmcas CLI — bootstrap installer for the MMCAS universal package.
 *
 *   npm install -g mmcas
 *   npm install -g git+https://github.com/dawn-471/MMCAS.git
 *   mmcas install            # download latest universal zip and extract it
 *   mmcas doctor|trial       # run the installed launcher
 *
 * The universal package ships its own Node/PortableGit; this CLI only
 * fetches the published zip and hands over to MMCAS-Install.bat.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = "dawn-471/MMCAS";
const CLI_VERSION = "2.0.0";
const LAUNCHERS = { install: "MMCAS-Install.bat", doctor: "MMCAS-doctor.bat", trial: "MMCAS-Trial.bat", agent: "MMCAS-Agent.bat" };

function fail(message) {
  console.error(`mmcas: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { out[key] = next; i++; } else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

function proxyOf(opts) {
  return opts.proxy || process.env.HTTPS_PROXY || process.env.https_proxy || "";
}

function curlText(url, opts) {
  const args = ["-fsSL", "--max-time", "120"];
  const proxy = proxyOf(opts);
  if (proxy) args.push("-x", proxy);
  args.push("-H", "Accept: application/vnd.github+json", url);
  const r = spawnSync("curl.exe", args, { encoding: "utf8", windowsHide: true, timeout: 130000 });
  if (r.error || r.status !== 0) fail(`request failed: ${url} (${(r.stderr || r.error?.message || r.status || "").toString().trim()})`);
  return r.stdout;
}

function curlToFile(url, file, opts) {
  const args = ["-fsSL", "--max-time", "1800", "-o", file];
  const proxy = proxyOf(opts);
  if (proxy) args.push("-x", proxy);
  args.push(url);
  const r = spawnSync("curl.exe", args, { encoding: "utf8", windowsHide: true, timeout: 1810000 });
  if (r.error || r.status !== 0) fail(`download failed: ${url} (${(r.stderr || r.error?.message || r.status || "").toString().trim()})`);
  if (!existsSync(file) || statSync(file).size < 1024 * 1024) fail(`downloaded file looks truncated: ${file}`);
}

function resolveDir(opts) {
  if (opts.dir) return path.resolve(String(opts.dir));
  if (process.env.MMCAS_HOME) return path.resolve(process.env.MMCAS_HOME);
  const cwdBat = path.join(process.cwd(), LAUNCHERS.install);
  if (existsSync(cwdBat)) return process.cwd();
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "mmcas", "app");
}

function releaseInfo(opts) {
  const tag = opts.version ? String(opts.version) : "";
  const url = tag ? `https://api.github.com/repos/${REPO}/releases/tags/${tag}` : `https://api.github.com/repos/${REPO}/releases/latest`;
  const body = curlText(url, opts);
  let json;
  try { json = JSON.parse(body); } catch { fail(`cannot parse release JSON from ${url}`); }
  const version = String(json.tag_name || "").replace(/^v/, "");
  const asset = (json.assets || []).find((a) => /^MMCAS-.*-universal\.zip$/.test(a.name));
  if (!asset) fail(`release ${json.tag_name || tag} has no MMCAS-*-universal.zip asset`);
  return { version, tag: json.tag_name, assetName: asset.name, url: asset.browser_download_url, size: asset.size };
}

function extract(zip, dir) {
  const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  if (!existsSync(tar)) fail("tar.exe not found (Windows 10 1803+ required)");
  mkdirSync(dir, { recursive: true });
  const r = spawnSync(tar, ["-xf", zip, "-C", dir], { encoding: "utf8", windowsHide: true, timeout: 900000 });
  if (r.error || r.status !== 0) fail(`extract failed: ${(r.stderr || r.error?.message || "").toString().trim()}`);
}

function runLauncher(name, opts) {
  const dir = resolveDir(opts);
  const bat = LAUNCHERS[name];
  if (!existsSync(path.join(dir, bat))) {
    fail(`${bat} not found under ${dir}; run "mmcas install" first`);
  }
  const r = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", bat], {
    cwd: dir, stdio: "inherit", windowsHide: false,
  });
  process.exit(r.status == null ? 1 : r.status);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cmd = opts._[0] || "help";

  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    const dir = resolveDir(opts);
    const installed = existsSync(path.join(dir, LAUNCHERS.install));
    console.log(`mmcas-cli ${CLI_VERSION}`);
    console.log(`install dir: ${dir}${installed ? "" : " (not installed yet)"}`);
    return;
  }
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(`mmcas ${CLI_VERSION} — MMCAS universal installer CLI

Usage:
  mmcas install [--version v2.0.0] [--dir <path>] [--proxy <url>]
  mmcas upgrade [--version ...] [--dir ...]
  mmcas doctor|trial|agent [--dir <path>]
  mmcas version

Notes:
  install downloads MMCAS-<version>-universal.zip from GitHub Releases,
  extracts it, and prints the launcher to run. Git install:
    npm install -g git+https://github.com/${REPO}.git`);
    return;
  }
  if (cmd === "install" || cmd === "upgrade") {
    const dir = resolveDir(opts);
    const info = releaseInfo(opts);
    const zip = path.join(os.tmpdir(), `mmcas-${info.version}-universal.zip`);
    console.log(`mmcas ${info.version} (${info.assetName}, ${(info.size / 1048576).toFixed(1)} MB)`);
    console.log(`from ${info.url}`);
    if (opts["dry-run"]) { console.log(`would extract to ${dir}`); return; }
    console.log(`downloading -> ${zip}`);
    curlToFile(info.url, zip, opts);
    console.log(`extracting -> ${dir}`);
    extract(zip, dir);
    try { unlinkSync(zip); } catch {}
    console.log(`\nDone. Next: cd "${dir}" && ${LAUNCHERS.install}`);
    return;
  }
  if (LAUNCHERS[cmd]) return runLauncher(cmd, opts);
  fail(`unknown command "${cmd}" (try: mmcas help)`);
}

main();
