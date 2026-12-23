#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  BrollError,
  CAMERA_MOTIONS,
  CATEGORIES,
  LICENSE_TIERS,
  LIGHTINGS,
  ORIENTATIONS,
  SOURCE_PLATFORMS,
  addClip,
  checkLibrary,
  cutVideo,
  getClipInfo,
  initLibrary,
  listClips,
  resolveLibraryRoot,
  stageClips,
} from "./lib.mjs";

const HELP = `Biblioteca local de B-roll (~/.code-to-video-studio/broll/)

Antes de descargar o generar metraje nuevo, consulta los clips ya curados y normalizados.
Guía completa: docs/broll.md

Uso:
  pnpm run broll init [--force-readme]
  pnpm run broll list [filtros] [--json]
  pnpm run broll info <id> [--json]
  pnpm run broll cut <entrada> --out <salida.mp4> [--segments "00:02-00:13,..."] [--crop W:H:X:Y] [--fps 30] [--crf 18] [--force]
  pnpm run broll add <clip.mp4|imagen.jpg|png|webp> --id <slug> [--meta <archivo.json>] [metadatos...] [--prompt "<texto>"] [--move]
  pnpm run broll stage --project <proyectos/nombre> <id...> [--json | --text]
  pnpm run broll check [--json]

Filtros de list:
  --company <slug> · --category <cat> · --tag <t1,t2> · --lighting <luz>
  --license <tier> · --orientation <orient> · --camera-motion <mov>
  --kind <video|image> · --no-faces · --no-text · --query "<texto>" · --json

Vocabularios:
  category:      ${CATEGORIES.join(", ")}
  camera_motion: ${CAMERA_MOTIONS.join(", ")}
  lighting:      ${LIGHTINGS.join(", ")}
  orientation:   ${ORIENTATIONS.join(", ")}
  license_tier:  ${LICENSE_TIERS.join(", ")}
  platform:      ${SOURCE_PLATFORMS.join(", ")}

Opción global:
  --root <ruta>  Usa una carpeta de biblioteca distinta a ~/.code-to-video-studio/broll/ (también BROLL_ROOT)
`;

const BOOLEAN_FLAGS = new Set([
  "json",
  "text",
  "help",
  "h",
  "force",
  "force-readme",
  "move",
  "no-faces",
  "no-text",
  "no-text-overlays",
]);

const OPTIONAL_BOOL_VALUE_FLAGS = new Set(["has-faces", "has-text-overlays"]);

function parseCliArgs(rawArgs) {
  const argv = [...rawArgs];
  if (argv[0] === "--") argv.shift();

  const positional = [];
  const flags = {};
  const multi = { tag: [] };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("-") || token === "-") {
      positional.push(token);
      continue;
    }
    if (token === "-h" || token === "--help") {
      flags.help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      throw new BrollError(`Opción desconocida: ${token}`);
    }
    const eq = token.indexOf("=");
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
    const inlineVal = eq === -1 ? undefined : token.slice(eq + 1);

    if (BOOLEAN_FLAGS.has(name)) {
      if (inlineVal !== undefined) {
        flags[name] = inlineVal === "true" || inlineVal === "1";
      } else {
        flags[name] = true;
      }
      continue;
    }

    if (OPTIONAL_BOOL_VALUE_FLAGS.has(name)) {
      if (inlineVal !== undefined) {
        flags[name] = inlineVal;
      } else if (i + 1 < argv.length && /^(?:true|false|1|0|si|sí|no|yes)$/i.test(argv[i + 1])) {
        flags[name] = argv[++i];
      } else {
        flags[name] = true;
      }
      continue;
    }

    const value = inlineVal !== undefined ? inlineVal : argv[++i];
    if (value === undefined) {
      throw new BrollError(`--${name} requiere un valor.`);
    }
    if (name === "tag") {
      multi.tag.push(value);
    } else {
      flags[name] = value;
    }
  }

  return { positional, flags, multi };
}

function formatListTable(clips) {
  if (!clips.length) {
    console.log("No hay clips B-roll catalogados con estos filtros.");
    return;
  }
  for (const c of clips) {
    const company = c.company || "stock";
    const dur = c.kind === "image" ? `imagen ${c.width}×${c.height}` : `${c.duration.toFixed(1)}s`;
    console.log(
      `${c.id.padEnd(22)} ${company.padEnd(13)} ${c.category.padEnd(13)} ${c.lighting.padEnd(8)} ${dur.padStart(6)}  [${c.license_tier}] · ${c.title}`,
    );
    console.log(`  hoja: ${c.sheet ?? "imagen propia"} · resumen: ${c.visual_summary}`);
  }
}

function formatClipInfo(c) {
  console.log(`${c.id} — ${c.title}`);
  console.log(`  empresa:       ${c.company ?? "(genérico / stock)"}`);
  console.log(`  categoría:     ${c.category} · cámara: ${c.camera_motion} · luz: ${c.lighting}`);
  console.log(`  tags:          ${c.tags.join(", ")}`);
  console.log(`  resumen:       ${c.visual_summary}`);
  const technical = c.kind === "image"
    ? `${c.width}x${c.height} (${c.orientation}), imagen`
    : `${c.width}x${c.height} (${c.orientation}), ${c.fps} fps, ${c.duration} s, ${c.codec}, audio=${c.has_audio}`;
  console.log(`  técnico:       ${technical}`);
  console.log(
    `  seguridad:     has_faces=${c.has_faces} · has_text_overlays=${c.has_text_overlays} · notas: ${c.quality_notes}`,
  );
  if (c.usable_range) {
    console.log(`  rango útil:    ${c.usable_range[0]}s – ${c.usable_range[1]}s`);
  }
  console.log(`  licencia:      ${c.license_tier} (${c.source_platform}) · captura: ${c.captured_at}`);
  console.log(`  origen:        ${c.source_title} · ${c.source_url}`);
  console.log(`  tramos corte:  ${c.cut_segments.join(", ")} · filtros: ${c.filters_applied}`);
  console.log(`  crédito pant.: ${c.screen_credit || "—"}`);
  console.log(`  crédito desc.: ${c.description_credit || "—"}`);
  console.log(`  regla de uso:  ${c.allowed_use_notes}`);
  console.log(`  archivo:       ${c.paths.file}`);
  console.log(`  hoja contacto: ${c.paths.sheet ?? "imagen propia"}`);
  console.log(`  sha256:        ${c.sha256}`);
}

function buildMetadataFromFlags(flags, multi) {
  let meta = {};
  if (flags.meta) {
    const metaPath = path.resolve(flags.meta);
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch (error) {
      throw new BrollError(`No se pudo leer --meta (${flags.meta}): ${error.message}`);
    }
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
      throw new BrollError(`--meta debe contener un objeto JSON: ${flags.meta}`);
    }
  }

  const map = {
    id: flags.id,
    title: flags.title,
    prompt: flags.prompt,
    company: flags.company,
    category: flags.category,
    visual_summary: flags["visual-summary"],
    camera_motion: flags["camera-motion"],
    lighting: flags.lighting,
    usable_range: flags["usable-range"],
    quality_notes: flags["quality-notes"],
    license_tier: flags["license-tier"] ?? flags.license,
    source_platform: flags["source-platform"],
    source_url: flags["source-url"],
    source_title: flags["source-title"],
    captured_at: flags["captured-at"],
    cut_segments: flags["cut-segments"],
    filters_applied: flags["filters-applied"],
    screen_credit: flags["screen-credit"],
    description_credit: flags["description-credit"],
    allowed_use_notes: flags["allowed-use-notes"],
  };

  for (const [k, v] of Object.entries(map)) {
    if (v !== undefined) meta[k] = v;
  }
  if (flags.tags !== undefined) meta.tags = flags.tags;
  else if (multi.tag.length) meta.tags = multi.tag.join(",");

  if (flags["has-faces"] !== undefined) meta.has_faces = flags["has-faces"];
  if (flags["no-faces"]) meta.has_faces = false;

  if (flags["has-text-overlays"] !== undefined) meta.has_text_overlays = flags["has-text-overlays"];
  if (flags["no-text-overlays"]) meta.has_text_overlays = false;

  return meta;
}

function main() {
  const { positional, flags, multi } = parseCliArgs(process.argv.slice(2));
  const cmd = positional.shift();

  if (flags.help || !cmd) {
    process.stdout.write(HELP);
    return;
  }

  const libraryRoot = resolveLibraryRoot(flags.root);

  if (cmd === "init") {
    const res = initLibrary(libraryRoot, { forceReadme: !!flags["force-readme"] });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Biblioteca B-roll lista en ${res.root}` +
          (res.createdCatalog ? " (catalogo.json creado)" : " (catalogo.json conservado)") +
          (res.wroteReadme ? " (README.md escrito)" : ""),
      );
    }
    return;
  }

  if (cmd === "list") {
    const clips = listClips(libraryRoot, {
      kind: flags.kind,
      company: flags.company,
      category: flags.category,
      tag: multi.tag.length ? multi.tag.join(",") : flags.tags,
      lighting: flags.lighting,
      license: flags.license ?? flags["license-tier"],
      orientation: flags.orientation,
      camera_motion: flags["camera-motion"],
      noFaces: !!flags["no-faces"],
      noText: !!(flags["no-text"] || flags["no-text-overlays"]),
      query: flags.query ?? positional.join(" "),
    });
    if (flags.json) {
      console.log(JSON.stringify(clips, null, 2));
    } else {
      formatListTable(clips);
    }
    return;
  }

  if (cmd === "info") {
    const id = positional[0];
    if (!id) throw new BrollError("Uso: pnpm run broll info <id>");
    const clip = getClipInfo(libraryRoot, id);
    if (flags.json) {
      console.log(JSON.stringify(clip, null, 2));
    } else {
      formatClipInfo(clip);
    }
    return;
  }

  if (cmd === "cut") {
    const input = positional[0];
    if (!input || !flags.out) {
      throw new BrollError(
        'Uso: pnpm run broll cut <entrada> --out <salida.mp4> [--segments "00:02-00:13,..."] [--crop W:H:X:Y]',
      );
    }
    const res = cutVideo({
      input,
      out: flags.out,
      segments: flags.segments || null,
      crop: flags.crop || null,
      size: flags.size || "1920x1080",
      fps: flags.fps !== undefined ? Number(flags.fps) : 30,
      crf: flags.crf !== undefined ? Number(flags.crf) : 18,
      preset: flags.preset || "medium",
      force: !!flags.force,
    });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Clip normalizado: ${res.out} (${res.probe.width}x${res.probe.height}, ${res.probe.fps} fps, ${res.probe.duration} s, sin audio)`,
      );
      console.log(`  tramos:  ${res.cut_segments.join(", ")}`);
      console.log(`  filtros: ${res.filters_applied}`);
    }
    return;
  }

  if (cmd === "add") {
    const file = positional[0];
    if (!file) {
      throw new BrollError('Uso: pnpm run broll add <clip.mp4|imagen.jpg|png|webp> --id <slug> [--meta <json>] [metadatos...] [--prompt "<texto>"]');
    }
    const meta = buildMetadataFromFlags(flags, multi);
    const res = addClip(libraryRoot, file, meta, { move: !!flags.move });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      const modeMsg =
        res.transfer.mode === "cloned" ? "clonado APFS/reflink (0 B extra)" : "copiado";
      if (res.entry.kind === "image") {
        console.log(`Registrada: ${res.entry.id} (imagen ${res.entry.width}x${res.entry.height}) · ${modeMsg}`);
        console.log(`  imagen: ${res.clipPath}`);
      } else {
        console.log(`Registrado: ${res.entry.id} (${res.entry.duration}s, ${res.entry.width}x${res.entry.height}) · ${modeMsg}`);
        console.log(`  clip: ${res.clipPath}`);
        console.log(`  hoja: ${res.sheetPath}`);
      }
    }
    return;
  }

  if (cmd === "stage") {
    if (!flags.project || !positional.length) {
      throw new BrollError("Uso: pnpm run broll stage --project <proyectos/nombre> <id...>");
    }
    const res = stageClips(libraryRoot, {
      project: flags.project,
      ids: positional,
    });

    for (const c of res.clips) {
      const statusMsg =
        c.mode === "cloned"
          ? "clonado APFS/reflink (0 B extra en disco)"
          : c.mode === "copied"
            ? `copiado fallback (${(c.extra_bytes / 1048576).toFixed(2)} MB)`
            : "ya existente (SHA-256 idéntico · 0 B extra)";
      console.error(`  ${c.id} → ${c.path} [${statusMsg}]`);
    }
    console.error(`Créditos actualizados en ${res.credits_file}.`);

    if (flags.text && !flags.json) {
      console.log("# Filas para MATERIAL.md\n" + res.material_md_rows.join("\n"));
      if (res.publicacion_md_lines.length) {
        console.log("\n# Líneas para PUBLICACION.md\n" + res.publicacion_md_lines.join("\n"));
      }
      if (res.license_notices.length) {
        console.log(
          "\n# Avisos de licencia\n" +
            res.license_notices.map((n) => `- [${n.license_tier}] ${n.note}`).join("\n"),
        );
      }
    } else {
      console.log(JSON.stringify(res, null, 2));
    }
    return;
  }

  if (cmd === "check") {
    const res = checkLibrary(libraryRoot);
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      for (const w of res.warnings) {
        console.error(`AVISO: ${w}`);
      }
      console.log(`Catálogo B-roll válido: ${res.count} clips.`);
    }
    return;
  }

  throw new BrollError(`Comando desconocido: ${cmd}\n\n${HELP}`);
}

try {
  main();
} catch (error) {
  if (error instanceof BrollError) {
    console.error(`ERROR: ${error.message}`);
  } else {
    console.error(`ERROR: ${error?.message || error}`);
  }
  process.exitCode = 1;
}
