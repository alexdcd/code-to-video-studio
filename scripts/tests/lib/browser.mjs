// Chrome headless de HyperFrames para las pruebas del kit, sin pasar por `pnpm exec` (que falla si el lockfile de pnpm está roto).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const requireHyperframes = createRequire(require.resolve("hyperframes/package.json"));
export const puppeteer = requireHyperframes("puppeteer-core");

export function rutaChrome() {
  const bin = path.resolve("node_modules/.bin/hyperframes");
  return execFileSync(bin, ["browser", "path"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop();
}
// Desde Chrome 159, sin GPU (CI) no hay WebGL por software si no se pide con --enable-unsafe-swiftshader.
export async function abrir() {
  return puppeteer.launch({ executablePath: rutaChrome(), headless: true, args: ["--no-sandbox", "--enable-unsafe-swiftshader"] });
}
