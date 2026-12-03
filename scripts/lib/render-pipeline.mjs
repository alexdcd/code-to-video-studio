import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appendLedger, checkLedger } from "../render-version-ledger.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function statIfPresent(file) {
  try {
    return lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function ensureRenderDirectory(projectDir) {
  const projectRoot = realpathSync(projectDir);
  if (!statIfPresent(path.join(projectRoot, "index.html"))?.isFile()) {
    throw new Error(`No encuentro index.html en ${projectRoot}`);
  }

  const renders = path.resolve(projectRoot, "renders");
  if (!statIfPresent(renders)) mkdirSync(renders, { recursive: true });
  const rendersStat = statIfPresent(renders);
  if (!rendersStat?.isDirectory() || rendersStat.isSymbolicLink()) {
    throw new Error("No se puede renderizar: renders/ no puede ser un symlink.");
  }
  const canonicalRenders = realpathSync(renders);
  if (canonicalRenders !== renders) {
    throw new Error("No se puede renderizar: renders/ debe permanecer dentro del proyecto.");
  }
  return { projectRoot, renders: canonicalRenders };
}

// Mayor número de versión ya usado: por los archivos de renders/ y por el registro VERSIONES.txt. El registro cuenta
// aunque el mp4 se haya borrado (para ahorrar disco o limpiar): si no, el siguiente render reutilizaría un número
// ya publicado o citado en notas (pasó en starship-captura-nave: tras borrar v01–v05, el nuevo render volvió a ser v01).
export function highestVersion(renders) {
  let highest = 0;
  const take = (text, pattern) => {
    for (const match of text.matchAll(pattern)) highest = Math.max(highest, Number(match[1]));
  };
  for (const name of readdirSync(renders)) take(name, /-v(\d{2,})(?:-redes)?\.mp4$/g);
  const ledger = path.join(renders, "VERSIONES.txt");
  if (existsSync(ledger)) take(readFileSync(ledger, "utf8"), /^v(\d{2,})\b/gm);
  return highest;
}

export function reserveVersion(renders, projectName) {
  for (let number = highestVersion(renders) + 1; ; number += 1) {
    const version = `v${String(number).padStart(2, "0")}`;
    const master = path.join(renders, `${projectName}-${version}.mp4`);
    const redes = path.join(renders, `${projectName}-${version}-redes.mp4`);
    let occupied = false;

    for (const output of [master, redes]) {
      const stat = statIfPresent(output);
      if (stat?.isSymbolicLink()) {
        throw new Error(`No se puede renderizar: una ruta de salida ya es un symlink (${path.basename(output)}).`);
      }
      if (stat) occupied = true;
    }
    if (occupied) continue;

    const lock = path.join(renders, `.render-${version}.lock`);
    let lockFd;
    try {
      lockFd = openSync(lock, "wx", 0o600);
    } catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }

    try {
      const opened = fstatSync(lockFd);
      const current = lstatSync(lock);
      if (!opened.isFile() || opened.nlink !== 1 || current.isSymbolicLink()
        || opened.dev !== current.dev || opened.ino !== current.ino) {
        throw new Error("No se puede reservar la versión del render de forma segura.");
      }
      if (statIfPresent(master) || statIfPresent(redes)) {
        closeSync(lockFd);
        lockFd = undefined;
        unlinkSync(lock);
        continue;
      }
      return { version, master, redes, lock, lockFd };
    } catch (error) {
      if (lockFd !== undefined) closeSync(lockFd);
      try { unlinkSync(lock); } catch (unlinkError) { if (unlinkError.code !== "ENOENT") throw unlinkError; }
      throw error;
    }
  }
}

function run(command, args, cwd) {
  const [executable, ...prefixArgs] = Array.isArray(command) ? command : [command];
  const result = spawnSync(executable, [...prefixArgs, ...args], { cwd, stdio: "inherit", shell: false });
  if (result.error) throw new Error(`No se pudo ejecutar ${command}: ${result.error.message}`);
  return result.status ?? 1;
}

function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function normalizedNote(note) {
  return String(note || "(sin nota)").replace(/[\r\n]+/g, " ").trim() || "(sin nota)";
}

function collectProjectHtmlFiles(projectRoot) {
  const files = [];
  const indexStat = statIfPresent(path.join(projectRoot, "index.html"));
  if (indexStat && !indexStat.isSymbolicLink() && indexStat.isFile()) {
    files.push(path.join(projectRoot, "index.html"));
  }
  const compDir = path.join(projectRoot, "compositions");
  const compStat = statIfPresent(compDir);
  if (!compStat || compStat.isSymbolicLink() || !compStat.isDirectory()) return files;
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const st = statIfPresent(full);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) visit(full);
      else if (st.isFile() && /\.html?$/i.test(entry.name)) files.push(full);
    }
  };
  visit(compDir);
  return files;
}

/**
 * Summarize local `<audio src="...">` tracks referenced by a project's HTML files
 * with short SHA-256 fingerprints so `VERSIONES.txt` records which take produced each `vNN`.
 */
export function summarizeAudioTracks(projectDir) {
  let canonicalRoot;
  try {
    canonicalRoot = realpathSync(projectDir);
  } catch {
    return "";
  }
  const seen = new Map();
  const rootPrefix = `${canonicalRoot}${path.sep}`;
  for (const htmlPath of collectProjectHtmlFiles(canonicalRoot)) {
    let html;
    try {
      html = readFileSync(htmlPath, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    } catch {
      continue;
    }
    for (const [, tagAttrs] of html.matchAll(/<audio\b([^>]*)>/gi)) {
      const srcMatch = tagAttrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      const rawSrc = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? "").trim();
      if (!rawSrc || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(rawSrc)) continue;
      const cleanSrc = rawSrc.replace(/[?#].*$/, "");
      if (!cleanSrc) continue;
      const candidate = path.resolve(canonicalRoot, cleanSrc);
      if (!candidate.startsWith(rootPrefix)) continue;
      try {
        const stat = lstatSync(candidate);
        if (stat.isSymbolicLink() || !stat.isFile()) continue;
        const real = realpathSync(candidate);
        if (!real.startsWith(rootPrefix)) continue;
        const rel = path.relative(canonicalRoot, real).split(path.sep).join("/");
        if (seen.has(rel)) continue;
        const hash = createHash("sha256").update(readFileSync(real)).digest("hex").slice(0, 7);
        seen.set(rel, { rel, base: path.basename(rel), hash });
      } catch {
        // Unreadable or missing audio files should never block a render or ledger write.
      }
    }
  }
  if (!seen.size) return "";
  const baseCounts = new Map();
  for (const item of seen.values()) baseCounts.set(item.base, (baseCounts.get(item.base) ?? 0) + 1);
  return [...seen.values()]
    .map((item) => {
      const label = (baseCounts.get(item.base) ?? 0) > 1 ? item.rel : item.base;
      return `${label.replace(/[\r\n\t]+/g, " ")}@${item.hash}`;
    })
    .join(", ");
}

export function renderProject({ projectDir, hyperframesBin, hyperframesArgs = [], note = "", redesCrf = process.env.REDES_CRF || "22" }) {
  if (!/^(?:18|19|20|21|22|23|24)$/.test(String(redesCrf))) {
    throw new Error("REDES_CRF debe ser un entero entre 18 y 24.");
  }
  if (hyperframesArgs.some((arg) => arg === "--output" || arg.startsWith("--output=") || arg === "-o" || arg.startsWith("-o="))) {
    throw new Error("No se puede cambiar --output en un render numerado.");
  }

  const { projectRoot, renders } = ensureRenderDirectory(projectDir);
  const ledger = path.join(renders, "VERSIONES.txt");
  checkLedger(ledger, projectRoot);
  const reservation = reserveVersion(renders, path.basename(projectRoot));

  try {
    const ffmpegCheck = spawnSync("ffmpeg", ["-version"], { stdio: "ignore", shell: false });
    if (ffmpegCheck.error || ffmpegCheck.status !== 0) {
      throw new Error("Falta ffmpeg o no se puede ejecutar.");
    }
    if (!hyperframesBin || (Array.isArray(hyperframesBin)
      ? !hyperframesBin.length || hyperframesBin.some(value => typeof value !== "string") || !path.isAbsolute(hyperframesBin[0])
      : !path.isAbsolute(hyperframesBin))) {
      throw new Error("No se encontró el ejecutable de HyperFrames.");
    }

    const masterStatus = run(hyperframesBin, [
      "render", "--output", path.join("renders", path.basename(reservation.master)),
      "--browser-timeout", "120", ...hyperframesArgs,
    ], projectRoot);
    if (masterStatus !== 0) return { status: masterStatus, ...reservation };

    const redesStatus = run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-n", "-i", reservation.master,
      // Do not inherit source/project titles, comments, creators or chapters in social exports.
      "-map_metadata", "-1", "-map_chapters", "-1",
      "-c:v", "libx264", "-preset", "slow", "-crf", String(redesCrf),
      "-maxrate", "16M", "-bufsize", "32M", "-pix_fmt", "yuv420p", "-profile:v", "high",
      "-movflags", "+faststart", "-c:a", "aac", "-b:a", "192k", reservation.redes,
    ], projectRoot);
    if (redesStatus !== 0) return { status: redesStatus, ...reservation };

    const audioSummary = summarizeAudioTracks(projectRoot);
    const audioPart = audioSummary ? ` · audio: ${audioSummary}` : "";
    appendLedger(ledger, projectRoot, `${reservation.version} · ${localDate()} · ${normalizedNote(note)} · redes CRF ${redesCrf}${audioPart}`);
    console.log(`→ ${path.relative(projectRoot, reservation.master)}`);
    console.log(`→ ${path.relative(projectRoot, reservation.redes)}`);
    return { status: 0, ...reservation };
  } finally {
    closeSync(reservation.lockFd);
    try { unlinkSync(reservation.lock); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

function main() {
  const [projectDir = ".", note = "", separator, ...hyperframesArgs] = process.argv.slice(2);
  if (separator !== "--") {
    console.error("Uso: render-pipeline.mjs <proyecto> [nota] -- [opciones de HyperFrames]");
    process.exitCode = 2;
    return;
  }
  const hyperframesBin = [process.execPath, path.join(ROOT, "node_modules", "hyperframes", "bin", "hyperframes.mjs")];
  try {
    const result = renderProject({ projectDir, note, hyperframesBin, hyperframesArgs });
    process.exitCode = result.status;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
