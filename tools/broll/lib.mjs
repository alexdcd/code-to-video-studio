import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveProjectPath } from "../../scripts/lib/project-paths.mjs";

const MODULE_PATH = fileURLToPath(import.meta.url);

export const STUDIO_ROOT = path.resolve(path.dirname(MODULE_PATH), "../..");
export const DEFAULT_LIBRARY_ROOT = path.join(os.homedir(), ".code-to-video-studio", "broll");

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const CATEGORIES = Object.freeze([
  "hardware",
  "datacenter",
  "energy",
  "factory",
  "architecture",
  "science",
  "people",
  "city",
  "abstract",
  "ui-3d",
]);

export const CAMERA_MOTIONS = Object.freeze([
  "static",
  "slow-push",
  "pan",
  "aerial",
  "handheld",
  "montage",
  "3d-render",
]);

export const LIGHTINGS = Object.freeze(["dark", "bright", "neutral", "neon", "warm"]);
export const ORIENTATIONS = Object.freeze(["landscape", "portrait", "square"]);
const KINDS = Object.freeze(["video", "image"]);
const IMAGE_EXTS = Object.freeze([".jpg", ".png", ".webp"]);
export const LICENSE_TIERS = Object.freeze(["own", "cc0", "cc-by", "pexels", "press-kit", "editorial-marca"]);
export const SOURCE_PLATFORMS = Object.freeze([
  "own",
  "press-kit",
  "youtube-official",
  "wikimedia",
  "nasa",
  "pexels",
  "other",
]);
export const CREDIT_REQUIRED_TIERS = new Set(["cc-by", "press-kit", "editorial-marca"]);

export const DEFAULT_USE_NOTES = Object.freeze({
  own: "Grabación o render propio del Studio; reutilizable en proyectos locales.",
  cc0: "Recurso bajo CC0 o dominio público; verificar origen antes de una eventual promoción al kit.",
  "cc-by": "Acreditar obligatoriamente en pantalla y descripción conforme a la licencia CC BY.",
  pexels:
    "Licencia Pexels (uso comercial/editorial permitido sin atribución obligatoria; no redistribuir en el kit ni como stock ni sugerir respaldo de marcas visibles).",
  "press-kit":
    "Material oficial de sala de prensa/media kit; usar en contexto informativo/editorial con crédito de fuente; no redistribuir en el kit ni como stock genérico.",
  "editorial-marca":
    "Extracto breve y mudo para contexto informativo/análisis; acreditar en pantalla y descripción; no redistribuir en el kit ni usar como stock comercial genérico.",
});

const ALLOWED_PRESETS = new Set([
  "ultrafast",
  "superfast",
  "veryfast",
  "faster",
  "fast",
  "medium",
  "slow",
  "slower",
  "veryslow",
]);

const DEFAULT_SAMPLE_FRACTIONS = [0.05, 0.23, 0.41, 0.59, 0.77, 0.94];

export class BrollError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = "BrollError";
  }
}

/* ------------------------------------------------------------------ Rutas, seguridad y E/S atómica */

export function statIfExists(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export function assertNoSymlink(targetPath, label = targetPath) {
  const st = statIfExists(targetPath);
  if (st?.isSymbolicLink()) {
    throw new BrollError(`No se permiten enlaces simbólicos en ${label}: ${targetPath}`);
  }
  return st;
}

export function assertNoSymlinkChain(baseDir, relPath) {
  assertNoSymlink(baseDir, "la carpeta base");
  const normalized = String(relPath).replaceAll("\\", "/");
  const parts = normalized.split("/").filter(Boolean);
  let cursor = baseDir;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    assertNoSymlink(cursor, part);
  }
}

function realpathWithMissingTail(candidate) {
  let current = path.resolve(candidate);
  const missing = [];
  while (true) {
    try {
      return path.resolve(fs.realpathSync(current), ...missing);
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

function isPathInside(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function safeLibraryPath(libraryRoot, relPath, allowedExts = null) {
  if (typeof relPath !== "string" || !relPath.trim()) {
    throw new BrollError("La ruta del recurso debe ser una cadena relativa no vacía.");
  }
  const clean = relPath.replaceAll("\\", "/");
  if (clean.startsWith("/") || /^[A-Za-z]:\//.test(clean)) {
    throw new BrollError(`No se admiten rutas absolutas en el catálogo: ${relPath}`);
  }
  const parts = clean.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) {
    throw new BrollError(`Ruta relativa inválida en el catálogo: ${relPath}`);
  }
  if (allowedExts && !allowedExts.includes(path.posix.extname(clean).toLowerCase())) {
    throw new BrollError(`Extensión no admitida para ${relPath} (esperado: ${allowedExts.join(", ")})`);
  }

  assertNoSymlinkChain(libraryRoot, clean);

  const canonicalRoot = realpathWithMissingTail(libraryRoot);
  const target = path.resolve(libraryRoot, ...parts);
  const canonicalTarget = realpathWithMissingTail(target);
  if (!isPathInside(canonicalRoot, canonicalTarget) || canonicalTarget === canonicalRoot) {
    throw new BrollError(`La ruta escapa de la biblioteca: ${relPath}`);
  }
  return target;
}

export function sha256File(filePath) {
  assertNoSymlink(filePath, "archivo a verificar");
  const fd = fs.openSync(filePath, "r");
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new BrollError(`No es un archivo regular: ${filePath}`);
    const hash = createHash("sha256");
    const buf = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null);
      if (read === 0) break;
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

export function resolveLibraryRoot(rootOverride) {
  const raw = rootOverride || process.env.BROLL_ROOT || DEFAULT_LIBRARY_ROOT;
  return path.resolve(raw);
}

export function withCatalogLock(libraryRoot, fn) {
  assertNoSymlink(libraryRoot, "raíz de la biblioteca");
  fs.mkdirSync(libraryRoot, { recursive: true });
  const lockPath = path.join(libraryRoot, ".catalogo.lock");
  assertNoSymlink(lockPath, "bloqueo de catálogo");
  try {
    fs.mkdirSync(lockPath);
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new BrollError("Hay otro registro en curso en el catálogo (.catalogo.lock); vuelve a intentarlo.");
    }
    throw error;
  }
  try {
    return fn();
  } finally {
    try {
      fs.rmdirSync(lockPath);
    } catch {
      /* noop */
    }
  }
}

export function readCatalog(libraryRoot) {
  assertNoSymlink(libraryRoot, "raíz de la biblioteca");
  const catalogPath = path.join(libraryRoot, "catalogo.json");
  assertNoSymlink(catalogPath, "catalogo.json");
  if (!fs.existsSync(catalogPath)) {
    return { version: 1, clips: [] };
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  } catch (error) {
    throw new BrollError(`No se pudo leer catalogo.json: ${error.message}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || data.version !== 1 || !Array.isArray(data.clips)) {
    throw new BrollError(`Formato inválido en catalogo.json: ${catalogPath}`);
  }
  return data;
}

export function writeCatalogAtomic(libraryRoot, catalog) {
  assertNoSymlink(libraryRoot, "raíz de la biblioteca");
  const catalogPath = path.join(libraryRoot, "catalogo.json");
  assertNoSymlink(catalogPath, "catalogo.json");
  const tmpName = `.catalogo.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const tmpPath = path.join(libraryRoot, tmpName);
  const payload = `${JSON.stringify(catalog, null, 2)}\n`;
  let fd;
  try {
    fd = fs.openSync(tmpPath, "wx", 0o644);
    fs.writeFileSync(fd, payload, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, catalogPath);
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* noop */
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      /* noop */
    }
  }
}

/* ------------------------------------------------------------------ Clonado CoW (APFS / reflink) + fallback */

function verifyClonedTarget(srcStat, dst) {
  const dstStat = statIfExists(dst);
  if (!dstStat || dstStat.isSymbolicLink() || !dstStat.isFile()) {
    throw new Error("El destino clonado no es un archivo regular válido.");
  }
  if (dstStat.nlink !== 1) {
    throw new Error(`El destino clonado tiene nlink=${dstStat.nlink} (se prohiben hard links).`);
  }
  if (dstStat.ino === srcStat.ino && dstStat.dev === srcStat.dev) {
    throw new Error("El destino comparte inodo con el origen.");
  }
  if (dstStat.size !== srcStat.size) {
    throw new Error("El tamaño clonado no coincide con el origen.");
  }
  return dstStat;
}

/**
 * Clona `src` en `dst` con copy-on-write estricto (APFS `cp -c -n` en macOS,
 * `COPYFILE_FICLONE_FORCE` en Linux) y solo cae a copia normal si CoW falla.
 * Nunca sobrescribe un destino existente ni crea symlinks/hard links.
 */
export function cloneOrCopyExclusive(src, dst, options = {}) {
  const srcStat = assertNoSymlink(src, "origen");
  if (!srcStat || !srcStat.isFile()) {
    throw new BrollError(`El archivo origen no existe o no es un archivo regular: ${src}`);
  }
  if (statIfExists(dst) !== null) {
    throw new BrollError(`El archivo destino ya existe: ${dst}`);
  }

  const platform = options.platform ?? process.platform;
  const cloneImpl = options.cloneImpl;

  let fallbackReason = null;
  try {
    if (typeof cloneImpl === "function") {
      cloneImpl(src, dst);
    } else if (platform === "darwin") {
      // Nota: Node fs.copyFileSync con COPYFILE_FICLONE_FORCE devuelve ENOSYS en macOS;
      // `/bin/cp -c -n` invoca clonefile(2) real de APFS sin sobrescribir.
      const res = spawnSync("/bin/cp", ["-c", "-n", "--", src, dst], {
        encoding: "utf8",
        shell: false,
      });
      if (res.error) throw res.error;
      if (res.status !== 0) {
        throw new Error((res.stderr || "").trim() || `cp -c salió con código ${res.status}`);
      }
    } else if (platform === "linux") {
      fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE_FORCE);
    } else {
      throw new Error(`Clonado CoW no soportado en plataforma ${platform}`);
    }
    const dstStat = verifyClonedTarget(srcStat, dst);
    return { mode: "cloned", extra_bytes: 0, size_bytes: dstStat.size };
  } catch (error) {
    fallbackReason = error?.message || String(error);
    // Si el clon falló tras crear algo inesperado o por carrera, no pisar destino ajeno.
    const afterStat = statIfExists(dst);
    if (afterStat !== null) {
      throw new BrollError(`Destino ya existe tras intento de clonado: ${dst}`);
    }
  }

  try {
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new BrollError(`El archivo destino ya existe: ${dst}`);
    }
    throw error;
  }
  const dstStat = fs.lstatSync(dst);
  return {
    mode: "copied",
    extra_bytes: dstStat.size,
    size_bytes: dstStat.size,
    fallback_reason: fallbackReason,
  };
}

/* ------------------------------------------------------------------ Tiempos, ffprobe, corte y hoja de contacto */

export function parseTimestamp(raw) {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) throw new BrollError(`Marca de tiempo inválida: ${raw}`);
    return Number(raw.toFixed(3));
  }
  const text = String(raw ?? "").trim();
  if (!text) throw new BrollError("Marca de tiempo vacía.");
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const val = Number(text);
    if (!Number.isFinite(val) || val < 0) throw new BrollError(`Marca de tiempo inválida: ${raw}`);
    return Number(val.toFixed(3));
  }
  const parts = text.split(":");
  if (parts.length !== 2 && parts.length !== 3) {
    throw new BrollError(`Formato de tiempo inválido (${raw}); usa SS, MM:SS o HH:MM:SS.`);
  }
  for (let i = 0; i < parts.length; i++) {
    const re = i === parts.length - 1 ? /^\d{1,2}(?:\.\d+)?$/ : /^\d+$/;
    if (!re.test(parts[i])) throw new BrollError(`Tiempo inválido: ${raw}`);
  }
  const nums = parts.map(Number);
  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) throw new BrollError(`Segundos fuera de rango en ${raw}`);
    return Number((m * 60 + s).toFixed(3));
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) throw new BrollError(`Minutos/segundos fuera de rango en ${raw}`);
  return Number((h * 3600 + m * 60 + s).toFixed(3));
}

export function formatTimestamp(seconds) {
  const sTotal = Math.max(0, Number(seconds));
  const rounded = Number(sTotal.toFixed(3));
  const hh = Math.floor(rounded / 3600);
  const rem = rounded - hh * 3600;
  const mm = Math.floor(rem / 60);
  const ss = Number((rem - mm * 60).toFixed(3));
  const ssInt = Math.floor(ss);
  const frac = Math.round((ss - ssInt) * 1000);
  const ssStr = String(ssInt).padStart(2, "0") + (frac ? `.${String(frac).padStart(3, "0").replace(/0+$/, "")}` : "");
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${ssStr}`;
}

export function parseSegments(spec) {
  const list = Array.isArray(spec)
    ? spec.map((x) => String(x).trim()).filter(Boolean)
    : String(spec ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
  if (!list.length) {
    throw new BrollError("Debes indicar al menos un tramo (ej. 00:02-00:13,00:40-00:52).");
  }
  return list.map((item) => {
    const halves = item.split("-");
    if (halves.length !== 2) {
      throw new BrollError(`Tramo inválido (${item}); formato esperado INICIO-FIN.`);
    }
    const start = parseTimestamp(halves[0]);
    const end = parseTimestamp(halves[1]);
    if (start >= end) {
      throw new BrollError(`Tramo invertido o vacío (${item}): inicio debe ser menor que fin.`);
    }
    return {
      start,
      end,
      duration: Number((end - start).toFixed(3)),
      normalized: `${formatTimestamp(start)}-${formatTimestamp(end)}`,
    };
  });
}

function parseFrameRate(raw) {
  if (typeof raw !== "string" || !raw.includes("/")) return null;
  const [nStr, dStr] = raw.split("/");
  const n = Number(nStr);
  const d = Number(dStr);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0 || n <= 0) return null;
  return n / d;
}

export function probeVideo(filePath, { allowAudio = false } = {}) {
  const st = assertNoSymlink(filePath, "clip de vídeo");
  if (!st || !st.isFile()) {
    throw new BrollError(`El archivo de vídeo no existe: ${filePath}`);
  }
  const canonical = fs.realpathSync(filePath);
  const res = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-show_entries",
      "format=duration,format_name:stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate",
      "-of",
      "json",
      canonical,
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  if (res.error) {
    if (res.error.code === "ENOENT") {
      throw new BrollError("ffprobe no encontrado en PATH; instala FFmpeg para validar clips.");
    }
    throw new BrollError(`No se pudo ejecutar ffprobe: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new BrollError(`ffprobe rechazó ${filePath}: ${(res.stderr || "").trim()}`);
  }

  let data;
  try {
    data = JSON.parse(res.stdout);
  } catch (error) {
    throw new BrollError(`Salida JSON inválida de ffprobe para ${filePath}: ${error.message}`);
  }

  const formatNames = String(data?.format?.format_name || "")
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!formatNames.some((n) => ["mp4", "mov", "m4a", "3gp", "3g2", "mj2"].includes(n))) {
    throw new BrollError(`Contenedor no admitido (${formatNames.join(",")}); se requiere MP4: ${filePath}`);
  }

  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const video = streams.find((s) => s.codec_type === "video");
  if (!video) {
    throw new BrollError(`El archivo no contiene pista de vídeo: ${filePath}`);
  }
  const hasAudio = streams.some((s) => s.codec_type === "audio");
  if (!allowAudio && hasAudio) {
    throw new BrollError(
      `El clip contiene pista de audio (${filePath}); normalízalo sin audio con \`pnpm run broll cut\` o \`-an\`.`,
    );
  }

  if (!allowAudio) {
    if (video.codec_name !== "h264") {
      throw new BrollError(`Códec no admitido (${video.codec_name}); se requiere h264: ${filePath}`);
    }
    if (video.pix_fmt !== "yuv420p") {
      throw new BrollError(`Formato de píxel no admitido (${video.pix_fmt}); se requiere yuv420p: ${filePath}`);
    }
  }

  const width = Number(video.width);
  const height = Number(video.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width % 2 || height % 2) {
    throw new BrollError(`Dimensiones de vídeo inválidas (${video.width}x${video.height}): ${filePath}`);
  }

  const durationRaw = Number(data?.format?.duration);
  if (!Number.isFinite(durationRaw) || durationRaw <= 0) {
    throw new BrollError(`Duración inválida en ${filePath}: ${data?.format?.duration}`);
  }
  if (!allowAudio && durationRaw > 600) {
    throw new BrollError(`Duración excesiva (${durationRaw.toFixed(1)} s > 600 s) para un clip B-roll: ${filePath}`);
  }

  const rFps = parseFrameRate(video.r_frame_rate);
  const avgFps = parseFrameRate(video.avg_frame_rate);
  const chosenFps =
    rFps && rFps >= 1 && rFps <= 120 ? rFps : avgFps && avgFps >= 1 && avgFps <= 120 ? avgFps : null;
  if (!chosenFps) {
    throw new BrollError(`FPS inválidos en ${filePath} (r=${video.r_frame_rate}, avg=${video.avg_frame_rate}).`);
  }

  const orientation = width > height ? "landscape" : height > width ? "portrait" : "square";

  return {
    width,
    height,
    orientation,
    fps: Number(chosenFps.toFixed(3)),
    duration: Number(durationRaw.toFixed(3)),
    codec: String(video.codec_name || ""),
    pix_fmt: String(video.pix_fmt || ""),
    has_audio: hasAudio,
  };
}

export function probeImage(filePath) {
  const st = assertNoSymlink(filePath, "imagen");
  if (!st || !st.isFile()) throw new BrollError(`El archivo de imagen no existe: ${filePath}`);
  const res = spawnSync("ffprobe", ["-v", "error", "-protocol_whitelist", "file", "-show_entries",
    "stream=codec_type,codec_name,width,height", "-of", "json", fs.realpathSync(filePath)], { encoding: "utf8", timeout: 30000 });
  if (res.error) throw new BrollError(res.error.code === "ENOENT"
    ? "ffprobe no encontrado en PATH; instala FFmpeg para validar imágenes."
    : `No se pudo ejecutar ffprobe: ${res.error.message}`);
  if (res.status !== 0) throw new BrollError(`ffprobe rechazó ${filePath}: ${(res.stderr || "").trim()}`);
  let data;
  try { data = JSON.parse(res.stdout); } catch (error) { throw new BrollError(`Salida JSON inválida de ffprobe para ${filePath}: ${error.message}`); }
  const streams = Array.isArray(data?.streams) ? data.streams : [], image = streams[0];
  if (streams.length !== 1 || image?.codec_type !== "video" || !["mjpeg", "png", "webp"].includes(image.codec_name)) throw new BrollError(`Se requiere una sola imagen JPEG, PNG o WebP: ${filePath}`);
  const width = Number(image.width), height = Number(image.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new BrollError(`Dimensiones de imagen inválidas (${image.width}x${image.height}): ${filePath}`);
  return { width, height, orientation: width > height ? "landscape" : height > width ? "portrait" : "square" };
}

export function cutVideo({
  input,
  out,
  segments = null,
  crop = null,
  size = "1920x1080",
  fps = 30,
  crf = 18,
  preset = "medium",
  force = false,
}) {
  const inPath = path.resolve(String(input || ""));
  const outPath = path.resolve(String(out || ""));
  if (!outPath.toLowerCase().endsWith(".mp4")) {
    throw new BrollError(`La salida debe terminar en .mp4: ${out}`);
  }
  const inStat = assertNoSymlink(inPath, "vídeo de entrada");
  if (!inStat || !inStat.isFile()) {
    throw new BrollError(`No existe el archivo de entrada: ${input}`);
  }
  const outStat = assertNoSymlink(outPath, "archivo de salida");
  if (outStat && !force) {
    throw new BrollError(`El archivo de salida ya existe (usa --force para sobrescribir): ${out}`);
  }
  if (outStat && !outStat.isFile()) {
    throw new BrollError(`El destino existe y no es un archivo regular: ${out}`);
  }

  const sizeMatch = /^(\d+)x(\d+)$/.exec(String(size));
  if (!sizeMatch) throw new BrollError(`Tamaño inválido (${size}); usa ANCHOxALTO (ej. 1920x1080).`);
  const targetW = Number(sizeMatch[1]);
  const targetH = Number(sizeMatch[2]);
  if (targetW < 16 || targetH < 16 || targetW % 2 !== 0 || targetH % 2 !== 0) {
    throw new BrollError(`Las dimensiones deben ser pares y >= 16: ${size}`);
  }

  const fpsNum = Number(fps);
  if (!Number.isFinite(fpsNum) || fpsNum < 1 || fpsNum > 120) {
    throw new BrollError(`FPS inválidos (${fps}); usa un valor entre 1 y 120.`);
  }
  const crfNum = Number(crf);
  if (!Number.isInteger(crfNum) || crfNum < 14 || crfNum > 28) {
    throw new BrollError(`CRF inválido (${crf}); usa un entero entre 14 y 28.`);
  }
  if (!ALLOWED_PRESETS.has(preset)) {
    throw new BrollError(`Preset libx264 inválido: ${preset}`);
  }

  let vf;
  if (crop) {
    const cropStr = String(crop).trim();
    if (!/^\d+:\d+:\d+:\d+$/.test(cropStr)) {
      throw new BrollError(`Crop inválido (${crop}); usa W:H:X:Y (ej. 1568:882:176:0).`);
    }
    const [cw, ch] = cropStr.split(":").map(Number);
    if (cw < 2 || ch < 2) throw new BrollError(`Dimensiones de crop inválidas: ${crop}`);
    vf = `crop=${cropStr},scale=${targetW}:${targetH}:flags=lanczos,fps=${fpsNum},format=yuv420p`;
  } else {
    vf = `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${targetW}:${targetH},fps=${fpsNum},format=yuv420p`;
  }

  const rawProbe = probeVideo(inPath, { allowAudio: true });
  const parsed = segments ? parseSegments(segments) : null;
  if (parsed) {
    for (const seg of parsed) {
      if (seg.start >= rawProbe.duration) {
        throw new BrollError(
          `El tramo ${seg.normalized} empieza fuera de la duración del vídeo (${rawProbe.duration} s).`,
        );
      }
      if (seg.end > rawProbe.duration + 0.1) {
        throw new BrollError(
          `El tramo ${seg.normalized} excede la duración del vídeo (${rawProbe.duration} s).`,
        );
      }
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  assertNoSymlink(path.dirname(outPath), "carpeta de salida");

  const tmpOut = path.join(path.dirname(outPath), `.broll-cut-${process.pid}-${randomBytes(4).toString("hex")}.mp4`);
  const args = ["-hide_banner", "-loglevel", "error", "-y"];
  if (parsed && parsed.length > 0) {
    const filters = [];
    const labels = [];
    parsed.forEach((seg, idx) => {
      args.push("-ss", String(seg.start), "-t", String(seg.duration), "-i", inPath);
      filters.push(`[${idx}:v]${vf},setpts=PTS-STARTPTS[v${idx}]`);
      labels.push(`[v${idx}]`);
    });
    filters.push(`${labels.join("")}concat=n=${parsed.length}:v=1:a=0[v]`);
    args.push("-filter_complex", filters.join(";"), "-map", "[v]");
  } else {
    args.push("-i", inPath, "-filter_complex", `[0:v]${vf},setpts=PTS-STARTPTS[v]`, "-map", "[v]");
  }

  args.push(
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-c:v",
    "libx264",
    "-preset",
    preset,
    "-crf",
    String(crfNum),
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    tmpOut,
  );

  try {
    const res = spawnSync("ffmpeg", args, { encoding: "utf8", timeout: 300000 });
    if (res.error) {
      if (res.error.code === "ENOENT") throw new BrollError("ffmpeg no encontrado en PATH.");
      throw new BrollError(`No se pudo ejecutar ffmpeg: ${res.error.message}`);
    }
    if (res.status !== 0) {
      throw new BrollError(`ffmpeg falló al cortar/normalizar: ${(res.stderr || "").trim()}`);
    }
    fs.renameSync(tmpOut, outPath);
  } finally {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      /* noop */
    }
  }

  const outProbe = probeVideo(outPath);
  return {
    out: outPath,
    probe: outProbe,
    cut_segments: parsed ? parsed.map((s) => s.normalized) : [`00:00:00-${formatTimestamp(outProbe.duration)}`],
    filters_applied: vf,
  };
}

function formatDrawtextTime(seconds) {
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${mm}\\:${ss}`;
}

export function isValidJpegFile(filePath) {
  const st = statIfExists(filePath);
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size < 4) return false;
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.allocUnsafe(3);
    const n = fs.readSync(fd, head, 0, 3, 0);
    return n === 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  } finally {
    fs.closeSync(fd);
  }
}

export function generateContactSheet(videoPath, outJpgPath, duration) {
  assertNoSymlink(videoPath, "clip para hoja de contacto");
  assertNoSymlink(outJpgPath, "hoja de contacto");
  fs.mkdirSync(path.dirname(outJpgPath), { recursive: true });
  const dur = Number(duration);
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new BrollError(`Duración inválida para hoja de contacto: ${duration}`);
  }

  const runSheet = (withText) => {
    const tmpOut = path.join(
      path.dirname(outJpgPath),
      `.sheet-${process.pid}-${randomBytes(4).toString("hex")}.jpg`,
    );
    const args = ["-hide_banner", "-loglevel", "error", "-y"];
    const filters = [];
    const labels = [];
    DEFAULT_SAMPLE_FRACTIONS.forEach((f, idx) => {
      const t = Math.max(0, Math.min(Math.max(0, dur - 0.08), dur * f));
      args.push("-ss", t.toFixed(3), "-i", videoPath);
      const draw = withText
        ? `,drawtext=text='${formatDrawtextTime(t)}':x=10:y=10:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=5`
        : "";
      filters.push(`[${idx}:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=480:-2:flags=lanczos${draw}[f${idx}]`);
      labels.push(`[f${idx}]`);
    });
    filters.push(
      `${labels.join("")}concat=n=${DEFAULT_SAMPLE_FRACTIONS.length}:v=1:a=0,tile=3x2:padding=6:margin=6:color=0x111111,format=yuvj420p[out]`,
    );
    args.push("-filter_complex", filters.join(";"), "-map", "[out]", "-frames:v", "1", "-q:v", "3", tmpOut);
    try {
      const res = spawnSync("ffmpeg", args, { encoding: "utf8", timeout: 60000 });
      if (res.error) {
        if (res.error.code === "ENOENT") throw new BrollError("ffmpeg no encontrado en PATH.");
        throw new BrollError(`No se pudo ejecutar ffmpeg: ${res.error.message}`);
      }
      if (res.status !== 0) {
        return { ok: false, stderr: (res.stderr || "").trim() };
      }
      fs.renameSync(tmpOut, outJpgPath);
      return { ok: true, stderr: "" };
    } finally {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
        /* noop */
      }
    }
  };

  let attempt = runSheet(true);
  if (!attempt.ok && /drawtext|fontconfig|font|No such filter/i.test(attempt.stderr)) {
    attempt = runSheet(false);
  }
  if (!attempt.ok) {
    throw new BrollError(`No se pudo generar la hoja de contacto de ${videoPath}: ${attempt.stderr}`);
  }
  if (!isValidJpegFile(outJpgPath)) {
    throw new BrollError(`La hoja de contacto generada no es un JPEG válido: ${outJpgPath}`);
  }
  return outJpgPath;
}

/* ------------------------------------------------------------------ Validación de esquema */

function isValidIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateClipEntry(item, libraryRoot = null) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    throw new BrollError("Cada entrada de clip debe ser un objeto JSON.");
  }
  const id = item.id;
  if (typeof id !== "string" || !SLUG_RE.test(id)) {
    throw new BrollError(`ID inválido (${String(id)}): usa slug minúsculo con guiones.`);
  }
  const fail = (msg) => new BrollError(`${id}: ${msg}`);

  const kind = item.kind ?? "video";
  if (!KINDS.includes(kind)) throw fail(`kind inválido (${kind}); admitidos: ${KINDS.join(", ")}`);
  if (typeof item.title !== "string" || !item.title.trim()) throw fail("falta title");
  if (kind === "video") {
    if (item.file !== `clips/${id}.mp4`) throw fail(`file debe ser clips/${id}.mp4`);
    if (item.sheet !== `hojas/${id}.jpg`) throw fail(`sheet debe ser hojas/${id}.jpg`);
  } else {
    const ext = typeof item.file === "string" ? path.posix.extname(item.file).toLowerCase() : "";
    if (!IMAGE_EXTS.includes(ext) || item.file !== `imagenes/${id}${ext}`) {
      throw fail(`file debe ser imagenes/${id}.jpg, .png o .webp`);
    }
    if (item.sheet !== null) throw fail("sheet debe ser null para imágenes");
  }
  if (typeof item.sha256 !== "string" || !SHA256_RE.test(item.sha256)) throw fail("sha256 inválido");

  if (item.company !== null && item.company !== undefined) {
    if (typeof item.company !== "string" || !SLUG_RE.test(item.company)) {
      throw fail("company debe ser null o un slug minúsculo con guiones");
    }
  }
  if (!CATEGORIES.includes(item.category)) {
    throw fail(`category inválida (${item.category}); admitidas: ${CATEGORIES.join(", ")}`);
  }
  if (!Array.isArray(item.tags) || !item.tags.length || !item.tags.every((t) => typeof t === "string" && t.trim())) {
    throw fail("tags debe ser una lista no vacía de textos");
  }
  if (typeof item.visual_summary !== "string" || !item.visual_summary.trim()) {
    throw fail("falta visual_summary");
  }
  if (kind === "video" && !CAMERA_MOTIONS.includes(item.camera_motion)) {
    throw fail(`camera_motion inválido (${item.camera_motion}); admitidos: ${CAMERA_MOTIONS.join(", ")}`);
  }
  if (kind === "image" && item.camera_motion !== null) throw fail("camera_motion debe ser null para imágenes");
  if (!LIGHTINGS.includes(item.lighting)) {
    throw fail(`lighting inválido (${item.lighting}); admitidos: ${LIGHTINGS.join(", ")}`);
  }

  for (const dim of ["width", "height"]) {
    const valid = kind === "video"
      ? Number.isInteger(item[dim]) && item[dim] >= 2 && item[dim] % 2 === 0
      : Number.isInteger(item[dim]) && item[dim] >= 1;
    if (!valid) {
      throw fail(kind === "video" ? `${dim} debe ser entero par >= 2` : `${dim} debe ser entero >= 1`);
    }
  }
  if (!ORIENTATIONS.includes(item.orientation)) {
    throw fail(`orientation inválida (${item.orientation})`);
  }
  const expectedOrientation =
    item.width > item.height ? "landscape" : item.height > item.width ? "portrait" : "square";
  if (item.orientation !== expectedOrientation) {
    throw fail(`orientation (${item.orientation}) no coincide con ${item.width}x${item.height}`);
  }
  if (kind === "video") {
    if (typeof item.fps !== "number" || !Number.isFinite(item.fps) || item.fps < 1 || item.fps > 120) {
      throw fail("fps inválido");
    }
    if (typeof item.duration !== "number" || !Number.isFinite(item.duration) || item.duration <= 0 || item.duration > 600) {
      throw fail("duration inválida (0–600 s)");
    }
    if (item.codec !== "h264") throw fail(`codec debe ser h264 (recibido: ${item.codec})`);
    if (item.has_audio !== false) throw fail("has_audio debe ser false (los clips B-roll deben ser mudos)");
  } else if (["fps", "duration", "codec", "has_audio", "usable_range"].some((key) => item[key] !== null)) {
    throw fail("fps, duration, codec, has_audio y usable_range deben ser null para imágenes");
  }

  if (kind === "video" && item.usable_range !== null && item.usable_range !== undefined) {
    if (
      !Array.isArray(item.usable_range) ||
      item.usable_range.length !== 2 ||
      typeof item.usable_range[0] !== "number" ||
      typeof item.usable_range[1] !== "number" ||
      !Number.isFinite(item.usable_range[0]) ||
      !Number.isFinite(item.usable_range[1]) ||
      item.usable_range[0] < 0 ||
      item.usable_range[0] >= item.usable_range[1] ||
      item.usable_range[1] > item.duration + 0.05
    ) {
      throw fail("usable_range debe ser null o [t_start, t_end] dentro de la duración del clip");
    }
  }

  if (typeof item.has_faces !== "boolean") throw fail("has_faces debe ser boolean");
  if (typeof item.has_text_overlays !== "boolean") throw fail("has_text_overlays debe ser boolean");
  if (typeof item.quality_notes !== "string") throw fail("quality_notes debe ser string");

  if (!LICENSE_TIERS.includes(item.license_tier)) {
    throw fail(`license_tier inválido (${item.license_tier}); admitidos: ${LICENSE_TIERS.join(", ")}`);
  }
  if (!SOURCE_PLATFORMS.includes(item.source_platform)) {
    throw fail(`source_platform inválido (${item.source_platform}); admitidos: ${SOURCE_PLATFORMS.join(", ")}`);
  }

  const requiresCredit = CREDIT_REQUIRED_TIERS.has(item.license_tier);
  if (requiresCredit || item.source_platform !== "own") {
    if (!isValidHttpUrl(item.source_url)) {
      throw fail("source_url debe ser una URL http(s) válida");
    }
  } else if (typeof item.source_url !== "string" || (item.source_url && !isValidHttpUrl(item.source_url))) {
    throw fail("source_url debe ser cadena vacía o URL http(s) válida");
  }

  if (typeof item.source_title !== "string" || !item.source_title.trim()) {
    throw fail("falta source_title");
  }
  if (!isValidIsoDate(item.captured_at)) {
    throw fail(`captured_at inválido (${item.captured_at}); usa YYYY-MM-DD`);
  }
  if (
    kind === "video"
      ? !Array.isArray(item.cut_segments) || !item.cut_segments.every((s) => typeof s === "string" && s.trim())
      : !Array.isArray(item.cut_segments) || item.cut_segments.length
  ) {
    throw new BrollError(
      kind === "video" ? `${id}: cut_segments debe ser una lista de tramos no vacíos` : `${id}: cut_segments debe ser [] para imágenes`,
    );
  }
  if (typeof item.filters_applied !== "string") throw fail("filters_applied debe ser string");
  if (item.prompt !== undefined && typeof item.prompt !== "string") throw fail("prompt debe ser string");

  if (requiresCredit) {
    if (typeof item.screen_credit !== "string" || !item.screen_credit.trim()) {
      throw fail(`license_tier '${item.license_tier}' requiere screen_credit`);
    }
    if (typeof item.description_credit !== "string" || !item.description_credit.trim()) {
      throw fail(`license_tier '${item.license_tier}' requiere description_credit`);
    }
  } else {
    if (typeof item.screen_credit !== "string") throw fail("screen_credit debe ser string");
    if (typeof item.description_credit !== "string") throw fail("description_credit debe ser string");
  }
  if (typeof item.allowed_use_notes !== "string" || !item.allowed_use_notes.trim()) {
    throw fail("falta allowed_use_notes");
  }

  if (libraryRoot) {
    safeLibraryPath(libraryRoot, item.file, kind === "video" ? [".mp4"] : IMAGE_EXTS);
    if (kind === "video") safeLibraryPath(libraryRoot, item.sheet, [".jpg"]);
  }
  return id;
}

/* ------------------------------------------------------------------ Operaciones de biblioteca */

const LIBRARY_README = `# Biblioteca local de B-roll (\`~/.code-to-video-studio/broll/\`)

Esta carpeta almacena la biblioteca **local** de clips B-roll normalizados y reutilizables del Studio (ignorada por Git; nunca promocionar clips corporativos o de terceros a \`kit/\` ni a sincronización pública).

- \`catalogo.json\` — Índice \`version: 1\` con metadatos técnicos, visuales y de licencia.
- \`clips/<id>.mp4\` — Clips normalizados listos para HyperFrames (H.264 \`yuv420p\`, \`+faststart\`, sin audio).
- \`hojas/<id>.jpg\` — Hojas de contacto (6 fotogramas con marca de tiempo) para inspección visual rápida.
- \`fuentes/\` — Descargas en bruto temporales (se borran tras verificar el clip cortado).

- imagenes/<id>.(jpg|png|webp) — imágenes ráster registradas en el mismo catálogo.

## Uso rápido

\`\`\`bash
pnpm run broll list --query "datacenter" --json
pnpm run broll info <id>
pnpm run broll stage --project proyectos/<nombre> <id...>
pnpm run broll check
\`\`\`

Guía completa de obtención, inspección visual, normalización y créditos: [\`docs/broll.md\`](../../docs/broll.md).
`;

export function initLibrary(libraryRoot = resolveLibraryRoot(), { forceReadme = false } = {}) {
  assertNoSymlink(libraryRoot, "raíz de la biblioteca");
  for (const sub of ["clips", "hojas", "fuentes", "imagenes"]) {
    const dir = path.join(libraryRoot, sub);
    assertNoSymlink(dir, sub);
    fs.mkdirSync(dir, { recursive: true });
  }
  const catalogPath = path.join(libraryRoot, "catalogo.json");
  assertNoSymlink(catalogPath, "catalogo.json");
  let createdCatalog = false;
  if (!fs.existsSync(catalogPath)) {
    writeCatalogAtomic(libraryRoot, { version: 1, clips: [] });
    createdCatalog = true;
  } else {
    readCatalog(libraryRoot);
  }

  const readmePath = path.join(libraryRoot, "README.md");
  assertNoSymlink(readmePath, "README.md");
  let wroteReadme = false;
  if (!fs.existsSync(readmePath) || forceReadme) {
    fs.writeFileSync(readmePath, LIBRARY_README, "utf8");
    wroteReadme = true;
  }
  return { root: libraryRoot, createdCatalog, wroteReadme };
}

function normalizeListField(value) {
  if (Array.isArray(value)) return value.map((s) => String(s).trim()).filter(Boolean);
  if (typeof value === "string") return value.split(",").map((s) => s.trim()).filter(Boolean);
  return [];
}

function parseBoolOption(value, defaultValue = false) {
  if (typeof value === "boolean") return value;
  if (value === undefined || value === null) return defaultValue;
  const s = String(value).trim().toLowerCase();
  if (["true", "1", "si", "sí", "yes"].includes(s)) return true;
  if (["false", "0", "no"].includes(s)) return false;
  throw new BrollError(`Valor booleano inválido: ${value}`);
}

export function addClip(
  libraryRoot,
  sourceFile,
  rawMeta,
  { move = false, cloneImpl = null, writeCatalogImpl = writeCatalogAtomic } = {},
) {
  const root = path.resolve(libraryRoot);
  const srcPath = path.resolve(String(sourceFile || ""));
  const sourceExt = path.extname(srcPath).toLowerCase();
  const kind = sourceExt === ".mp4" ? "video" : IMAGE_EXTS.includes(sourceExt) || sourceExt === ".jpeg" ? "image" : null;
  if (!kind) throw new BrollError(`Se admiten .mp4, .jpg, .jpeg, .png y .webp: ${sourceFile}`);
  const srcStat = assertNoSymlink(srcPath, kind === "image" ? "imagen origen" : "clip origen");
  if (!srcStat || !srcStat.isFile()) {
    throw new BrollError(`El archivo origen no existe o no es un archivo regular: ${sourceFile}`);
  }

  const id = String(rawMeta?.id ?? "").trim();
  if (!SLUG_RE.test(id)) {
    throw new BrollError(`ID inválido (${id}); usa slug minúsculo con guiones.`);
  }

  const cutSegments = normalizeListField(rawMeta?.cut_segments);
  const usableValue = rawMeta?.usable_range;
  if (
    kind === "image" &&
    (String(rawMeta?.camera_motion ?? "").trim() ||
      (Array.isArray(usableValue) ? usableValue.length : usableValue != null && !["", "null"].includes(String(usableValue).trim())) ||
      cutSegments.length)
  ) {
    throw new BrollError("camera_motion, usable_range y cut_segments no aplican a imágenes.");
  }
  const probe = kind === "video" ? probeVideo(srcPath) : probeImage(srcPath);
  const sha256 = sha256File(srcPath);

  const licenseTier = String(rawMeta?.license_tier ?? rawMeta?.license ?? "").trim();
  const capturedAt = String(rawMeta?.captured_at ?? new Date().toISOString().slice(0, 10)).trim();
  const tags = normalizeListField(rawMeta?.tags);
  const effectiveSegments = kind === "video"
    ? cutSegments.length ? cutSegments : [`00:00:00-${formatTimestamp(probe.duration)}`]
    : [];
  const companyRaw = rawMeta?.company;
  const company =
    companyRaw === null || companyRaw === undefined || String(companyRaw).trim() === "" || companyRaw === "null"
      ? null
      : String(companyRaw).trim().toLowerCase();

  let usableRange = rawMeta?.usable_range ?? null;
  if (typeof usableRange === "string") {
    const cleanRange = usableRange.trim();
    if (!cleanRange || cleanRange === "null") {
      usableRange = null;
    } else {
      const parts = cleanRange.split(/[,-]/).map((s) => Number(s.trim()));
      if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
        throw new BrollError(`usable_range inválido: ${usableRange}`);
      }
      usableRange = parts;
    }
  }

  const entry = {
    id,
    kind,
    title: String(rawMeta?.title ?? "").trim(),
    file: kind === "video" ? `clips/${id}.mp4` : `imagenes/${id}${sourceExt === ".jpeg" ? ".jpg" : sourceExt}`,
    sheet: kind === "video" ? `hojas/${id}.jpg` : null,
    sha256,
    company,
    category: String(rawMeta?.category ?? "").trim(),
    tags,
    visual_summary: String(rawMeta?.visual_summary ?? "").trim(),
    camera_motion: kind === "video" ? String(rawMeta?.camera_motion ?? "").trim() : null,
    lighting: String(rawMeta?.lighting ?? "").trim(),
    usable_range: kind === "video" ? usableRange : null,
    width: probe.width,
    height: probe.height,
    orientation: probe.orientation,
    fps: kind === "video" ? probe.fps : null,
    duration: kind === "video" ? probe.duration : null,
    codec: kind === "video" ? probe.codec : null,
    has_audio: kind === "video" ? probe.has_audio : null,
    has_faces: parseBoolOption(rawMeta?.has_faces, false),
    has_text_overlays: parseBoolOption(rawMeta?.has_text_overlays, false),
    quality_notes: String(rawMeta?.quality_notes ?? "Limpio de principio a fin.").trim(),
    license_tier: licenseTier,
    source_platform: String(rawMeta?.source_platform ?? "").trim(),
    source_url: String(rawMeta?.source_url ?? "").trim(),
    source_title: String(rawMeta?.source_title ?? "").trim(),
    captured_at: capturedAt,
    cut_segments: effectiveSegments,
    filters_applied: String(rawMeta?.filters_applied ?? (kind === "video" ? "scale=1920:1080,fps=30,yuv420p,crf=18,-an" : "")).trim(),
    ...(kind === "image" && rawMeta?.prompt !== undefined ? { prompt: String(rawMeta.prompt).trim() } : {}),
    screen_credit: String(rawMeta?.screen_credit ?? "").trim(),
    description_credit: String(rawMeta?.description_credit ?? "").trim(),
    allowed_use_notes: String(rawMeta?.allowed_use_notes ?? DEFAULT_USE_NOTES[licenseTier] ?? "").trim(),
  };

  initLibrary(root);
  validateClipEntry(entry, root);

  const dstClip = safeLibraryPath(root, entry.file, kind === "video" ? [".mp4"] : IMAGE_EXTS);
  const dstSheet = kind === "video" ? safeLibraryPath(root, entry.sheet, [".jpg"]) : null;

  let transferResult;
  withCatalogLock(root, () => {
    const catalog = readCatalog(root);
    if (catalog.clips.some((c) => c.id === id)) {
      throw new BrollError(`El ID ya existe en el catálogo: ${id}`);
    }
    if (statIfExists(dstClip) !== null) {
      throw new BrollError(`Ya existe el clip destino: ${dstClip}`);
    }
    if (dstSheet && statIfExists(dstSheet) !== null) {
      throw new BrollError(`Ya existe la hoja de contacto destino: ${dstSheet}`);
    }

    let createdClip = false;
    let createdSheet = false;
    try {
      transferResult = cloneOrCopyExclusive(srcPath, dstClip, { cloneImpl });
      createdClip = true;
      if (dstSheet) {
        generateContactSheet(dstClip, dstSheet, entry.duration);
        createdSheet = true;
      }
      catalog.clips.push(entry);
      writeCatalogImpl(root, catalog);
    } catch (error) {
      if (createdSheet) {
        try {
          fs.unlinkSync(dstSheet);
        } catch {
          /* noop */
        }
      }
      if (createdClip) {
        try {
          fs.unlinkSync(dstClip);
        } catch {
          /* noop */
        }
      }
      throw error;
    }
  });

  if (move && path.resolve(srcPath) !== path.resolve(dstClip)) {
    fs.unlinkSync(srcPath);
  }

  return { entry, clipPath: dstClip, sheetPath: dstSheet, transfer: transferResult };
}

/* ------------------------------------------------------------------ Búsqueda amigable para agentes */

const tokenize = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((p) => (p.length > 3 && p.endsWith("s") ? p.slice(0, -1) : p));

const similarToken = (a, b) =>
  a === b || (Math.min(a.length, b.length) >= 5 && Math.abs(a.length - b.length) <= 2 && (a.startsWith(b) || b.startsWith(a)));

function matchTokenList(list, token) {
  return list.some((item) => similarToken(item, token));
}

export function listClips(libraryRoot, filters = {}) {
  const root = path.resolve(libraryRoot);
  const catalog = readCatalog(root);

  const companyFilter = filters.company ? String(filters.company).trim().toLowerCase() : null;
  const categoryFilter = filters.category ? String(filters.category).trim().toLowerCase() : null;
  const lightingFilter = filters.lighting ? String(filters.lighting).trim().toLowerCase() : null;
  const licenseFilter = filters.license ? String(filters.license).trim().toLowerCase() : null;
  const orientationFilter = filters.orientation ? String(filters.orientation).trim().toLowerCase() : null;
  const cameraFilter = filters.camera_motion ? String(filters.camera_motion).trim().toLowerCase() : null;
  const kindFilter = filters.kind ? String(filters.kind).trim().toLowerCase() : null;
  if (kindFilter && !KINDS.includes(kindFilter)) throw new BrollError(`kind debe ser: ${KINDS.join(" o ")}`);
  const tagFilters = normalizeListField(filters.tag).flatMap(tokenize);
  const queryTokens = [...new Set(tokenize(filters.query || ""))];

  const results = [];
  for (const item of catalog.clips) {
    const kind = item.kind ?? "video";
    if (kindFilter && kind !== kindFilter) continue;
    if (companyFilter && (item.company || "").toLowerCase() !== companyFilter) continue;
    if (categoryFilter && item.category !== categoryFilter) continue;
    if (lightingFilter && item.lighting !== lightingFilter) continue;
    if (licenseFilter && item.license_tier !== licenseFilter) continue;
    if (orientationFilter && item.orientation !== orientationFilter) continue;
    if (cameraFilter && item.camera_motion !== cameraFilter) continue;
    if (filters.noFaces && item.has_faces !== false) continue;
    if (filters.noText && item.has_text_overlays !== false) continue;

    const tagTokens = (item.tags || []).flatMap(tokenize);
    if (tagFilters.length && !tagFilters.every((t) => matchTokenList(tagTokens, t))) continue;

    let score = 0;
    if (queryTokens.length) {
      const idTokens = tokenize(item.id);
      const companyTokens = tokenize(item.company || "");
      const catTokens = tokenize(item.category);
      const titleTokens = tokenize(item.title);
      const summaryTokens = tokenize(`${item.visual_summary || ""} ${item.quality_notes || ""} ${item.source_title || ""}`);
      let allMatched = true;
      for (const q of queryTokens) {
        const s =
          (matchTokenList(idTokens, q) ? 6 : 0) +
          (matchTokenList(companyTokens, q) ? 6 : 0) +
          (matchTokenList(catTokens, q) ? 5 : 0) +
          (matchTokenList(tagTokens, q) ? 4 : 0) +
          (matchTokenList(titleTokens, q) ? 3 : 0) +
          (matchTokenList(summaryTokens, q) ? 2 : 0);
        if (!s) {
          allMatched = false;
          break;
        }
        score += s;
      }
      if (!allMatched) continue;
    }

    results.push({
      score,
      item: {
        ...item,
        kind,
        paths: {
          file: path.join(root, item.file),
          sheet: kind === "image" ? null : path.join(root, item.sheet),
        },
      },
    });
  }

  results.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
  return results.map((r) => r.item);
}

export function getClipInfo(libraryRoot, id) {
  const root = path.resolve(libraryRoot);
  const catalog = readCatalog(root);
  const entry = catalog.clips.find((c) => c.id === id);
  if (!entry) {
    throw new BrollError(`Clip desconocido en el catálogo: ${id}`);
  }
  const kind = entry.kind ?? "video";
  return {
    ...entry,
    kind,
    paths: {
      file: path.join(root, entry.file),
      sheet: kind === "image" ? null : path.join(root, entry.sheet),
    },
  };
}

/* ------------------------------------------------------------------ Verificación y staging */

function verifyOneClip(libraryRoot, entry) {
  validateClipEntry(entry, libraryRoot);
  if ((entry.kind ?? "video") === "image") {
    const imagePath = safeLibraryPath(libraryRoot, entry.file, IMAGE_EXTS);
    const imageStat = statIfExists(imagePath);
    if (!imageStat || !imageStat.isFile()) throw new BrollError(`${entry.id}: falta el archivo de imagen ${imagePath}`);
    if (sha256File(imagePath) !== entry.sha256) {
      throw new BrollError(`${entry.id}: SHA-256 incorrecto (el archivo fue modificado).`);
    }
    const probe = probeImage(imagePath);
    if (probe.width !== entry.width || probe.height !== entry.height || probe.orientation !== entry.orientation) {
      throw new BrollError(`${entry.id}: dimensiones reales (${probe.width}x${probe.height}) no coinciden con el catálogo.`);
    }
    return { clipPath: imagePath, sheetPath: null, probe };
  }
  const clipPath = safeLibraryPath(libraryRoot, entry.file, [".mp4"]);
  const sheetPath = safeLibraryPath(libraryRoot, entry.sheet, [".jpg"]);

  const clipStat = statIfExists(clipPath);
  if (!clipStat || !clipStat.isFile()) {
    throw new BrollError(`${entry.id}: falta el archivo de vídeo ${clipPath}`);
  }
  const actualSha = sha256File(clipPath);
  if (actualSha !== entry.sha256) {
    throw new BrollError(`${entry.id}: SHA-256 incorrecto (el archivo fue modificado).`);
  }
  const probe = probeVideo(clipPath);
  if (probe.width !== entry.width || probe.height !== entry.height || probe.orientation !== entry.orientation) {
    throw new BrollError(`${entry.id}: dimensiones reales (${probe.width}x${probe.height}) no coinciden con el catálogo.`);
  }
  if (Math.abs(probe.duration - entry.duration) > 0.05) {
    throw new BrollError(`${entry.id}: duración real (${probe.duration}s) difiere del catálogo (${entry.duration}s).`);
  }
  if (Math.abs(probe.fps - entry.fps) > 0.5) {
    throw new BrollError(`${entry.id}: fps reales (${probe.fps}) difieren del catálogo (${entry.fps}).`);
  }

  if (!isValidJpegFile(sheetPath)) {
    throw new BrollError(`${entry.id}: falta la hoja de contacto o no es un JPEG válido (${sheetPath}).`);
  }
  return { clipPath, sheetPath, probe };
}

export function checkLibrary(libraryRoot = resolveLibraryRoot()) {
  const root = path.resolve(libraryRoot);
  const catalog = readCatalog(root);
  const seenIds = new Set();

  for (const entry of catalog.clips) {
    const id = entry?.id;
    if (typeof id === "string" && seenIds.has(id)) {
      throw new BrollError(`ID duplicado en catalogo.json: ${id}`);
    }
    if (typeof id === "string") seenIds.add(id);
    verifyOneClip(root, entry);
  }

  const warnings = [];
  const expectedClips = new Set(catalog.clips.filter((c) => (c.kind ?? "video") === "video").map((c) => path.basename(c.file)));
  const expectedSheets = new Set(catalog.clips.filter((c) => (c.kind ?? "video") === "video").map((c) => path.basename(c.sheet)));

  const clipsDir = path.join(root, "clips");
  assertNoSymlink(clipsDir, "clips/");
  if (fs.existsSync(clipsDir)) {
    for (const name of fs.readdirSync(clipsDir)) {
      if (name === ".DS_Store" || name.startsWith(".")) continue;
      if (!expectedClips.has(name)) warnings.push(`Archivo sin catalogar en clips/: ${name}`);
    }
  }
  const sheetsDir = path.join(root, "hojas");
  assertNoSymlink(sheetsDir, "hojas/");
  if (fs.existsSync(sheetsDir)) {
    for (const name of fs.readdirSync(sheetsDir)) {
      if (name === ".DS_Store" || name.startsWith(".")) continue;
      if (!expectedSheets.has(name)) warnings.push(`Archivo sin catalogar en hojas/: ${name}`);
    }
  }
  const imagesDir = path.join(root, "imagenes");
  assertNoSymlink(imagesDir, "imagenes/");
  if (fs.existsSync(imagesDir)) {
    const expectedImages = new Set(catalog.clips.filter((c) => c.kind === "image").map((c) => path.basename(c.file)));
    for (const name of fs.readdirSync(imagesDir)) {
      if (name === ".DS_Store" || name.startsWith(".")) continue;
      if (!expectedImages.has(name)) warnings.push(`Archivo sin catalogar en imagenes/: ${name}`);
    }
  }

  return { ok: true, count: catalog.clips.length, warnings };
}

const sanitizeOneLine = (text) => String(text || "").replace(/[\r\n]+/g, " ").trim();

export function stageClips(
  libraryRoot,
  { project, ids, studioRoot = STUDIO_ROOT, projectsRoot, cwd = process.cwd(), cloneImpl = null } = {},
) {
  if (!Array.isArray(ids) || !ids.length) {
    throw new BrollError("Debes indicar al menos un id de clip para preparar.");
  }
  const root = path.resolve(libraryRoot);
  let projectDir;
  try {
    projectDir = resolveProjectPath(project, {
      studioRoot,
      projectsRoot,
      cwd,
      requireIndex: false,
    });
  } catch (error) {
    throw new BrollError(error.message);
  }

  assertNoSymlink(projectDir, "carpeta del proyecto");
  const assetsDir = path.join(projectDir, "assets");
  assertNoSymlink(assetsDir, "assets/");
  const canonicalProject = fs.realpathSync(projectDir);

  const catalog = readCatalog(root);
  const byId = new Map();
  for (const item of catalog.clips) {
    if (byId.has(item.id)) throw new BrollError(`ID duplicado en catalogo.json: ${item.id}`);
    byId.set(item.id, item);
  }

  const uniqueIds = [...new Set(ids.map((x) => String(x).trim()).filter(Boolean))];
  const resolved = [];

  for (const id of uniqueIds) {
    const entry = byId.get(id);
    if (!entry) throw new BrollError(`ID desconocido en el catálogo B-roll: ${id}`);
    const { clipPath } = verifyOneClip(root, entry);
    resolved.push({ entry, src: clipPath });
  }
  const kinds = new Set(resolved.map(({ entry }) => entry.kind ?? "video"));
  if (kinds.size > 1) throw new BrollError("prepara vídeos e imágenes en llamadas separadas");
  const kind = resolved[0]?.entry.kind ?? "video";
  const folder = kind === "image" ? "img" : "clips";
  const clipsDir = path.join(assetsDir, folder);
  assertNoSymlink(clipsDir, `assets/${folder}/`);
  const destinationDir = `assets/${folder}`;
  if (!isPathInside(canonicalProject, realpathWithMissingTail(clipsDir))) {
    throw new BrollError(`El destino ${destinationDir}/ debe permanecer dentro del proyecto.`);
  }
  const creditsPath = path.join(clipsDir, "CREDITS.md");
  const creditsStat = assertNoSymlink(creditsPath, "CREDITS.md");
  if (creditsStat && !creditsStat.isFile()) {
    throw new BrollError(`CREDITS.md no es un archivo regular: ${creditsPath}`);
  }

  const plan = [];
  for (const { entry, src } of resolved) {
    const fileName = path.basename(entry.file);
    const dst = path.join(clipsDir, fileName);
    const dstStat = assertNoSymlink(dst, `${kind === "image" ? "imagen" : "clip"} destino ${fileName}`);
    let alreadyPresent = false;
    if (dstStat !== null) {
      if (!dstStat.isFile()) {
        throw new BrollError(`Destino ya existe y no es un archivo regular: ${dst}`);
      }
      if (sha256File(dst) !== entry.sha256) {
        throw new BrollError(`Destino ya existe con contenido distinto: ${dst}`);
      }
      alreadyPresent = true;
    }
    plan.push({ entry, src, dst, alreadyPresent });
  }

  fs.mkdirSync(clipsDir, { recursive: true });

  const existingCredits = fs.existsSync(creditsPath) ? fs.readFileSync(creditsPath, "utf8") : "";
  const newCreditLines = [];
  const stagedClips = [];
  const materialRows = [];
  const publicacionLines = [];
  const noticesMap = new Map();

  for (const item of plan) {
    const { entry, src, dst, alreadyPresent } = item;
    let transfer;
    if (alreadyPresent) {
      const sizeBytes = fs.lstatSync(dst).size;
      transfer = { mode: "existing", extra_bytes: 0, size_bytes: sizeBytes };
    } else {
      transfer = cloneOrCopyExclusive(src, dst, { cloneImpl });
    }

    const fileName = path.basename(entry.file);
    const relPath = `assets/${folder}/${fileName}`;
    const marker = `<!-- broll:${entry.id} -->`;
    if (!existingCredits.includes(marker)) {
      const creditParts = [
        sanitizeOneLine(entry.screen_credit || entry.title),
        sanitizeOneLine(entry.description_credit || entry.source_title),
        entry.source_url ? sanitizeOneLine(entry.source_url) : "",
        `[${entry.license_tier}]`,
      ].filter(Boolean);
      newCreditLines.push("- `" + fileName + "` — " + creditParts.join(" · ") + " " + marker);
    }

    stagedClips.push({
      id: entry.id,
      kind: entry.kind ?? "video",
      title: entry.title,
      path: relPath,
      sheet: entry.sheet ? path.join(root, entry.sheet) : null,
      mode: transfer.mode,
      extra_bytes: transfer.extra_bytes,
      size_bytes: transfer.size_bytes,
      sha256: entry.sha256,
      duration: entry.duration,
      width: entry.width,
      height: entry.height,
      fps: entry.fps,
      license_tier: entry.license_tier,
      screen_credit: entry.screen_credit,
      description_credit: entry.description_credit,
      allowed_use_notes: entry.allowed_use_notes,
    });

    const segSummary = kind === "image"
      ? "imagen " + entry.width + "×" + entry.height
      : entry.cut_segments.join(" + ") + " (" + entry.duration + " s)";
    materialRows.push(
      "| `" + fileName + "` | " + sanitizeOneLine(entry.source_title) + " (`" + sanitizeOneLine(entry.source_url || entry.source_platform) + "`) | " + sanitizeOneLine(segSummary) + " | " + sanitizeOneLine(entry.visual_summary) + " | " + sanitizeOneLine(entry.screen_credit || "—") + " |",
    );
    if (entry.description_credit) {
      publicacionLines.push(sanitizeOneLine(entry.description_credit));
    }
    if (!noticesMap.has(entry.license_tier)) {
      noticesMap.set(entry.license_tier, sanitizeOneLine(entry.allowed_use_notes));
    }
  }

  if (newCreditLines.length) {
    const prefix = !existingCredits
      ? (kind === "image" ? "# Créditos de imágenes\n\n" : "# Créditos de B-roll\n\n")
      : existingCredits.endsWith("\n")
        ? ""
        : "\n";
    fs.appendFileSync(creditsPath, `${prefix}${newCreditLines.join("\n")}\n`, "utf8");
  }

  return {
    project: canonicalProject,
    clips_dir: destinationDir,
    credits_file: `${destinationDir}/CREDITS.md`,
    clips: stagedClips,
    material_md_rows: materialRows,
    publicacion_md_lines: [...new Set(publicacionLines)],
    license_notices: [...noticesMap.entries()].map(([license_tier, note]) => ({ license_tier, note })),
  };
}
