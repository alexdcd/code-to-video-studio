import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { renderProject } from "./lib/render-pipeline.mjs";
import { resolveProjectPath, resolveProjectsRoot } from "./lib/project-paths.mjs";
import { projectDigest } from "./lib/pose-evidence.mjs";
import { PYTHON } from "./lib/python.mjs";
import { readSceneTimes, checkTimes } from "./lib/scene-times.mjs";
// La sonda de movimiento y la medición del render son opcionales: sin el módulo, check y render funcionan como siempre.
const gate = await import("./lib/motion-probe.mjs").catch(() => null);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hyperframesEntry = path.join(ROOT, "node_modules", "hyperframes", "bin", "hyperframes.mjs");

// Sonda de movimiento (pantalla vacía y tramos quietos) antes del render; `--sin-movimiento` la omite.
// Se guarda como `motionProbe`: `motion` es la sección de HyperFrames, con sus propios fallos.
function motion(dir, duration, report, quiet) {
  const result = gate.runProbe(dir, { hyperframesEntry, duration });
  if (!quiet) console.log(`\nMovimiento\n${result.lines.map(line => `  ${line}`).join("\n")}`);
  report.motionProbe = { ok: result.ok, samples: result.samples ?? 0, stepSeconds: result.stepSeconds ?? null, empty: result.empty ?? [], static: result.static ?? [], accepted: result.accepted ?? 0 };
  if (result.ok === false) report.ok = false;
  return result.ok;
}

async function check(dir, rest) {
  const sources = rest.every(arg => arg === "--json") ? await projectDigest(dir) : null;
  const skipMotion = !gate || rest.includes("--sin-movimiento");
  rest = rest.filter(arg => arg !== "--sin-movimiento");
  const has = flag => rest.some(arg => arg === flag || arg.startsWith(`${flag}=`));
  const extra = [];
  let duration = null;
  if (!has("--timeout")) extra.push("--timeout", "90000");
  const defaultTimes = !has("--at") && !has("--samples");
  if (defaultTimes || !skipMotion) {
    try {
      const timeline = readSceneTimes(dir);
      duration = timeline.duration;
      const times = defaultTimes ? checkTimes(timeline.scenes) : [];
      if (times.length) extra.push("--at", times.join(","));
    } catch { /* Keep HyperFrames' default sampling when timeline inspection fails. */ }
  }
  if (!has("--frame-check")) extra.push("--frame-check");
  const json = rest.includes("--json");
  const renders = path.join(dir, "renders");
  fs.mkdirSync(renders, { recursive: true });
  if (fs.lstatSync(renders).isSymbolicLink()) throw new Error("renders must not be a symlink.");
  const temporary = fs.mkdtempSync(path.join(renders, ".check-"));
  const reportPath = path.join(temporary, "check.json");
  try {
    const fd = fs.openSync(reportPath, "wx");
    let result;
    try {
      result = spawnSync(process.execPath, [hyperframesEntry, "check", ...extra, ...rest, ...(json ? [] : ["--json"])], {
        cwd: dir, stdio: ["inherit", fd, "inherit"], shell: false,
      });
    } finally { fs.closeSync(fd); }
    const output = fs.readFileSync(reportPath, "utf8");
    if (result.error) console.error(result.error.message);
    let report;
    try { report = JSON.parse(output); } catch {
      process.stdout.write(output); // Preserve the last valid report.
      return result.status ?? 1;
    }
    const saved = path.join(renders, "check.json");
    fs.renameSync(reportPath, saved);
    if (!json) {
      console.log(`◆  Checking ${path.basename(dir)}`);
      const summary = spawnSync(PYTHON, ["-X", "utf8", path.join(ROOT, "scripts/lib/check_summary.py"), saved], { stdio: "inherit", shell: false });
      if (summary.error) console.error(summary.error.message);
      if (summary.status !== 0) return result.status || 1;
    }
    const probed = !skipMotion && duration ? motion(dir, duration, report, json) : null;
    const exit = probed === false ? result.status || 1 : result.status ?? 1;
    if (json) process.stdout.write(report.motionProbe ? `${JSON.stringify(report, null, 2)}\n` : output);
    // Solo un check completo (sin opciones y con la sonda medida) y sin fallos puede servirle después a review.
    if (exit === 0 && sources && (!gate || probed !== null)) report.studio = { sources };
    if (report.motionProbe || report.studio) fs.writeFileSync(saved, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    return exit;
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}

function checkVerdict(dir) {
  try {
    const report = JSON.parse(fs.readFileSync(path.join(dir, "renders", "check.json"), "utf8"));
    return report.ok === false || report.success === false ? "failed" : "passed";
  } catch { return "missing"; }
}

// Veredicto medido del MP4 recién renderizado, en pocas líneas: lo que hay que resolver ANTES de enseñarlo.
function renderVerdict(dir, done) {
  if (!gate || !done.redes) return;
  const qa = spawnSync(PYTHON, ["-X", "utf8", path.join(ROOT, "scripts/lib/qa-video.py"), done.redes, "--json"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  let report;
  try { report = JSON.parse(qa.stdout); } catch { return; }
  const lines = gate.renderVerdictLines(report);
  console.log(`\nMedición de ${done.version} (antes de enseñarlo)\n${lines.map(line => `  ${line}`).join("\n")}`);
  console.log(`  Siguiente: pnpm run review ${path.basename(dir)} y rellena la decisión de REVIEW.md; una versión sin revisar no se entrega.`);
}

try {
  const [action, ...args] = process.argv.slice(2);
  if (args[0] === "--") args.shift();
  const [project, ...rest] = args;
  if (!action || !project) {
    let available = "";
    try {
      const root = resolveProjectsRoot(ROOT);
      const names = fs.readdirSync(root).filter(name => fs.existsSync(path.join(root, name, "index.html"))).sort();
      if (names.length) available = `\nProjects: ${names.join(" ")}`;
    } catch { /* The usage line is enough when the projects root cannot be read. */ }
    throw new Error(`Usage: pnpm run <check|render|dev> <project> [...args]${available}`);
  }
  const dir = resolveProjectPath(project, { studioRoot: ROOT });
  if (!fs.existsSync(hyperframesEntry)) throw new Error("HyperFrames not installed. Run pnpm install.");
  if (action === "check") process.exitCode = await check(dir, rest);
  else if (action === "render") {
    const note = rest.length && !rest[0].startsWith("-") ? rest.shift() : "";
    const forced = rest.includes("--forzar");
    const args = rest.filter(arg => arg !== "--forzar");
    const before = checkVerdict(dir);
    if (before === "failed" && !forced) {
      throw new Error("renders/check.json tiene fallos: corrígelos y repite pnpm run check antes de gastar un render (--forzar lo salta).");
    }
    if (before === "missing") console.error("⚠ No hay renders/check.json: ejecuta pnpm run check antes del render para no descubrir los fallos en el MP4.");
    const done = renderProject({ projectDir: dir, hyperframesBin: [process.execPath, hyperframesEntry], hyperframesArgs: args, note });
    process.exitCode = done.status;
    if (done.status === 0) renderVerdict(dir, done);
  } else {
    const result = spawnSync(process.execPath, [hyperframesEntry, action === "dev" ? "preview" : action, ...rest], { cwd: dir, stdio: "inherit", shell: false });
    if (result.error) console.error(result.error.message);
    process.exitCode = result.status ?? 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
