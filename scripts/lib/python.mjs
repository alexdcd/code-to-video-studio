// Un solo sitio para elegir el intérprete de Python y lanzar las mediciones de scripts/lib.
// (audio:* y sfx:catalog buscan además un entorno con numpy: ver scripts/audio-tools.mjs y scripts/sfx-catalog.mjs.)
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PYTHON = process.env.PYTHON?.trim() || (process.platform === "win32" ? "python" : "python3");

// Ejecuta scripts/lib/<name> con los argumentos del comando, desde la carpeta de quien llama, y sale con su mismo código.
export function runLibScript(name, args = process.argv.slice(2)) {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), name);
  const result = spawnSync(PYTHON, ["-X", "utf8", script, ...args], {
    stdio: "inherit",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (result.error) console.error(`Could not start Python (${PYTHON}): ${result.error.message}`);
  process.exitCode = result.status ?? 1;
}
