import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BrollError,
  STUDIO_ROOT,
  addClip,
  checkLibrary,
  cutVideo,
  getClipInfo,
  initLibrary,
  isValidJpegFile,
  listClips,
  probeVideo,
  readCatalog,
  safeLibraryPath,
  sha256File,
  stageClips,
  validateClipEntry,
} from "../lib.mjs";

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../cli.mjs");

function runFfmpeg(args) {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `ffmpeg falló: ${res.stderr}`);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function baseMeta(overrides = {}) {
  return {
    id: "nv-test-clip",
    title: "Racks de prueba en laboratorio",
    company: "nvidia",
    category: "datacenter",
    tags: ["gpu", "servidores", "refrigeracion liquida", "datacenter"],
    visual_summary: "Plano medio de pasillo de servidores con iluminación azul tenue.",
    camera_motion: "slow-push",
    lighting: "dark",
    usable_range: null,
    has_faces: false,
    has_text_overlays: false,
    quality_notes: "Limpio de principio a fin.",
    license_tier: "editorial-marca",
    source_platform: "youtube-official",
    source_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    source_title: "NVIDIA Demo Official",
    captured_at: "2026-11-24",
    cut_segments: ["00:00:00-00:00:01.2"],
    filters_applied: "scale=320:180,fps=30,yuv420p",
    screen_credit: "NVIDIA · YouTube oficial",
    description_credit: "NVIDIA — Demo Official (https://www.youtube.com/watch?v=dQw4w9WgXcQ)",
    ...overrides,
  };
}

describe("Biblioteca local de B-roll (tools/broll)", () => {
  let fixturesDir;
  let cleanMp4;
  let audioMp4;
  let yuv444Mp4;
  let mpeg4Mp4;
  let pngImage;
  let jpgImage;
  let corruptJpg;
  let gifImage;

  before(() => {
    fixturesDir = makeTempDir("broll-fixtures-");
    cleanMp4 = path.join(fixturesDir, "clean.mp4");
    audioMp4 = path.join(fixturesDir, "with-audio.mp4");
    yuv444Mp4 = path.join(fixturesDir, "yuv444.mp4");
    mpeg4Mp4 = path.join(fixturesDir, "mpeg4.mp4");
    pngImage = path.join(fixturesDir, "imagen.png");
    jpgImage = path.join(fixturesDir, "imagen.jpg");
    corruptJpg = path.join(fixturesDir, "corrupta.jpg");
    gifImage = path.join(fixturesDir, "imagen.gif");

    runFfmpeg([
      "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=1.2",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
      cleanMp4,
    ]);

    runFfmpeg([
      "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=3.0",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3.0",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-shortest",
      audioMp4,
    ]);

    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=1.0",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv444p", "-an",
      yuv444Mp4,
    ]);

    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=green:s=320x180:r=30:d=1.0",
      "-c:v", "mpeg4", "-pix_fmt", "yuv420p", "-an",
      mpeg4Mp4,
    ]);

    runFfmpeg(["-f", "lavfi", "-i", "color=c=red:s=321x181:d=1", "-frames:v", "1", pngImage]);
    runFfmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x180:duration=1", "-frames:v", "1", jpgImage]);
    runFfmpeg(["-f", "lavfi", "-i", "color=c=green:s=320x180:d=1", "-frames:v", "1", gifImage]);
    fs.writeFileSync(corruptJpg, Buffer.from("esto no es una imagen"));
  });

  after(() => {
    fs.rmSync(fixturesDir, { recursive: true, force: true });
  });

  test("init crea estructura y es idempotente sin sobrescribir catálogo", (t) => {
    const tmp = makeTempDir("broll-init-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "recursos", "broll");

    const first = initLibrary(lib);
    assert.equal(first.createdCatalog, true);
    assert.equal(first.wroteReadme, true);
    for (const sub of ["clips", "hojas", "fuentes"]) {
      assert.equal(fs.statSync(path.join(lib, sub)).isDirectory(), true);
    }
    assert.equal(fs.existsSync(path.join(lib, "README.md")), true);

    addClip(lib, cleanMp4, baseMeta());
    const second = initLibrary(lib);
    assert.equal(second.createdCatalog, false);
    assert.equal(second.wroteReadme, false);
    assert.equal(readCatalog(lib).clips.length, 1);
  });

  test("validación de esquema rechaza metadatos inválidos y duplicados", (t) => {
    const tmp = makeTempDir("broll-schema-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    initLibrary(lib);

    const sampleProbe = probeVideo(cleanMp4);
    const valid = {
      ...baseMeta(),
      file: "clips/nv-test-clip.mp4",
      sheet: "hojas/nv-test-clip.jpg",
      sha256: sha256File(cleanMp4),
      ...sampleProbe,
      allowed_use_notes: "Extracto editorial breve.",
    };
    assert.equal(validateClipEntry(valid, lib), "nv-test-clip");
    assert.equal(
      validateClipEntry(
        { ...valid, license_tier: "pexels", source_platform: "pexels", screen_credit: "", description_credit: "" },
        lib,
      ),
      "nv-test-clip",
    );

    const badCases = [
      ["id con mayúsculas", { id: "NV_Bad" }],
      ["título vacío", { title: "   " }],
      ["categoría desconocida", { category: "gaming" }],
      ["cámara inválida", { camera_motion: "zoom" }],
      ["luz inválida", { lighting: "ultraviolet" }],
      ["tags vacíos", { tags: [] }],
      ["fecha imposible", { captured_at: "2026-02-30" }],
      ["usable_range invertido", { usable_range: [0.8, 0.2] }],
      ["usable_range fuera de duración", { usable_range: [0, 5.0] }],
      ["editorial-marca sin crédito", { screen_credit: "" }],
      ["editorial-marca sin URL", { source_url: "not-a-url" }],
      ["cc-by sin descripción", { license_tier: "cc-by", description_credit: "" }],
      ["has_audio true prohibido", { has_audio: true }],
    ];

    for (const [label, patch] of badCases) {
      assert.throws(
        () => validateClipEntry({ ...valid, ...patch }, lib),
        BrollError,
        `Debió fallar: ${label}`,
      );
    }

    addClip(lib, cleanMp4, baseMeta());
    assert.throws(() => addClip(lib, cleanMp4, baseMeta()), /ya existe en el catálogo/i);
  });

  test("validación multimedia: acepta limpio, rechaza audio/códec/yuv444 y corta con --crop", (t) => {
    const tmp = makeTempDir("broll-media-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    initLibrary(lib);

    const added = addClip(lib, cleanMp4, baseMeta());
    assert.equal(added.entry.has_audio, false);
    assert.equal(added.entry.codec, "h264");
    assert.equal(isValidJpegFile(added.sheetPath), true);
    assert.equal(checkLibrary(lib).count, 1);

    assert.throws(
      () => addClip(lib, audioMp4, baseMeta({ id: "bad-audio" })),
      /pista de audio/i,
    );
    assert.throws(
      () => addClip(lib, yuv444Mp4, baseMeta({ id: "bad-yuv" })),
      /yuv420p/i,
    );
    assert.throws(
      () => addClip(lib, mpeg4Mp4, baseMeta({ id: "bad-codec" })),
      /h264/i,
    );

    // Si alguien cambia el clip por uno con audio y actualiza el sha256, checkLibrary debe rechazarlo.
    fs.copyFileSync(audioMp4, added.clipPath);
    const catalog = readCatalog(lib);
    catalog.clips[0].sha256 = sha256File(added.clipPath);
    fs.writeFileSync(path.join(lib, "catalogo.json"), JSON.stringify(catalog, null, 2));
    assert.throws(() => checkLibrary(lib), /pista de audio/i);

    // cutVideo convierte fuente con audio en múltiples tramos y recorte a MP4 mudo válido.
    const cutOut = path.join(tmp, "cortado.mp4");
    const cutRes = cutVideo({
      input: audioMp4,
      out: cutOut,
      segments: "00:00.2-00:01.0,00:01.5-00:02.3",
      crop: "256:144:32:18",
      size: "640x360",
      fps: 30,
      preset: "ultrafast",
    });
    assert.equal(cutRes.probe.has_audio, false);
    assert.equal(cutRes.probe.width, 640);
    assert.equal(cutRes.probe.height, 360);
    assert.equal(cutRes.probe.codec, "h264");
    assert.equal(cutRes.cut_segments.length, 2);

    const lib2 = path.join(tmp, "broll2");
    const addedCut = addClip(
      lib2,
      cutOut,
      baseMeta({ id: "cortado-ok", cut_segments: cutRes.cut_segments, filters_applied: cutRes.filters_applied }),
    );
    assert.equal(addedCut.entry.width, 640);
    assert.equal(checkLibrary(lib2).count, 1);
  });

  test("seguridad: rechaza traversal, symlinks, manipulación de SHA-256 y revierte fallos atómicos", (t) => {
    const tmp = makeTempDir("broll-sec-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    const projectsRoot = path.join(tmp, "proyectos");
    fs.mkdirSync(projectsRoot, { recursive: true });
    initLibrary(lib);

    // Traversal y rutas absolutas.
    assert.throws(() => safeLibraryPath(lib, "../escape.mp4", [".mp4"]), BrollError);
    assert.throws(() => safeLibraryPath(lib, "/etc/passwd", [".mp4"]), BrollError);

    // Symlink en la raíz de la biblioteca.
    const outside = path.join(tmp, "outside");
    fs.mkdirSync(outside);
    const symLib = path.join(tmp, "sym-broll");
    fs.symlinkSync(outside, symLib);
    assert.throws(() => initLibrary(symLib), /enlaces simbólicos/i);

    // Symlink en catalogo.json.
    const symCatDir = path.join(tmp, "sym-cat");
    initLibrary(symCatDir);
    fs.unlinkSync(path.join(symCatDir, "catalogo.json"));
    fs.symlinkSync(path.join(lib, "catalogo.json"), path.join(symCatDir, "catalogo.json"));
    assert.throws(() => addClip(symCatDir, cleanMp4, baseMeta()), /enlaces simbólicos/i);

    // Symlink en archivo fuente.
    const symSrc = path.join(tmp, "sym-src.mp4");
    fs.symlinkSync(cleanMp4, symSrc);
    assert.throws(() => addClip(lib, symSrc, baseMeta({ id: "sym-src" })), /enlaces simbólicos/i);

    // Rollback atómico ante fallo al escribir catalogo.json.
    addClip(lib, cleanMp4, baseMeta({ id: "clip-uno" }));
    const beforeBytes = fs.readFileSync(path.join(lib, "catalogo.json"));
    assert.throws(
      () =>
        addClip(lib, cleanMp4, baseMeta({ id: "clip-fallo" }), {
          writeCatalogImpl: () => {
            throw new Error("fallo simulado al reemplazar catalogo.json");
          },
        }),
      /fallo simulado/,
    );
    assert.deepEqual(fs.readFileSync(path.join(lib, "catalogo.json")), beforeBytes);
    assert.equal(fs.existsSync(path.join(lib, "clips", "clip-fallo.mp4")), false);
    assert.equal(fs.existsSync(path.join(lib, "hojas", "clip-fallo.jpg")), false);
    assert.equal(fs.existsSync(path.join(lib, ".catalogo.lock")), false);

    // Symlinks en proyecto (assets/, destino colgante, CREDITS.md).
    const pSymAssets = path.join(projectsRoot, "p-sym-assets");
    fs.mkdirSync(pSymAssets);
    fs.symlinkSync(outside, path.join(pSymAssets, "assets"));
    assert.throws(
      () => stageClips(lib, { project: "p-sym-assets", ids: ["clip-uno"], projectsRoot }),
      /enlaces simbólicos/i,
    );

    const pSymClip = path.join(projectsRoot, "p-sym-clip");
    fs.mkdirSync(path.join(pSymClip, "assets", "clips"), { recursive: true });
    fs.symlinkSync(path.join(tmp, "no-existe.mp4"), path.join(pSymClip, "assets", "clips", "clip-uno.mp4"));
    assert.throws(
      () => stageClips(lib, { project: "p-sym-clip", ids: ["clip-uno"], projectsRoot }),
      /enlaces simbólicos/i,
    );

    const pSymCredits = path.join(projectsRoot, "p-sym-credits");
    fs.mkdirSync(path.join(pSymCredits, "assets", "clips"), { recursive: true });
    fs.symlinkSync(path.join(outside, "c.md"), path.join(pSymCredits, "assets", "clips", "CREDITS.md"));
    assert.throws(
      () => stageClips(lib, { project: "p-sym-credits", ids: ["clip-uno"], projectsRoot }),
      /enlaces simbólicos/i,
    );

    // No sobrescribe destino con distinto contenido.
    const pDiff = path.join(projectsRoot, "p-diff");
    fs.mkdirSync(path.join(pDiff, "assets", "clips"), { recursive: true });
    fs.writeFileSync(path.join(pDiff, "assets", "clips", "clip-uno.mp4"), "contenido distinto");
    assert.throws(
      () => stageClips(lib, { project: "p-diff", ids: ["clip-uno"], projectsRoot }),
      /contenido distinto/i,
    );

    // Alterar bytes del clip en la biblioteca se detecta en check y stage.
    fs.appendFileSync(path.join(lib, "clips", "clip-uno.mp4"), "corrupto");
    assert.throws(() => checkLibrary(lib), /SHA-256 incorrecto/i);
    const pOk = path.join(projectsRoot, "p-ok");
    fs.mkdirSync(pOk);
    assert.throws(
      () => stageClips(lib, { project: "p-ok", ids: ["clip-uno"], projectsRoot }),
      /SHA-256 incorrecto/i,
    );
  });

  test("clonado APFS CoW (0 B extra, aislamiento) y fallback a copia", (t) => {
    const tmp = makeTempDir("broll-cow-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    const projectsRoot = path.join(tmp, "proyectos");
    fs.mkdirSync(projectsRoot, { recursive: true });
    initLibrary(lib);
    const added = addClip(lib, cleanMp4, baseMeta({ id: "clip-cow" }));
    const originalSha = added.entry.sha256;

    const proj1 = path.join(projectsRoot, "video-cow");
    fs.mkdirSync(proj1);
    const staged1 = stageClips(lib, { project: "video-cow", ids: ["clip-cow"], projectsRoot });
    const dstPath = path.join(proj1, "assets", "clips", "clip-cow.mp4");
    const srcStat = fs.lstatSync(added.clipPath);
    const dstStat = fs.lstatSync(dstPath);

    assert.equal(dstStat.nlink, 1);
    assert.notEqual(dstStat.ino, srcStat.ino);

    if (process.platform === "darwin") {
      assert.equal(staged1.clips[0].mode, "cloned");
      assert.equal(staged1.clips[0].extra_bytes, 0);
    }

    // Editar o mutar el destino en el proyecto NO daña el clip central de la biblioteca.
    fs.appendFileSync(dstPath, Buffer.from("mutacion-de-proyecto"));
    assert.equal(sha256File(added.clipPath), originalSha);
    assert.equal(fs.lstatSync(added.clipPath).size, srcStat.size);

    // Simular fallo de clonado entre volúmenes → fallback limpio a copia.
    const proj2 = path.join(projectsRoot, "video-fallback");
    fs.mkdirSync(proj2);
    const staged2 = stageClips(lib, {
      project: "video-fallback",
      ids: ["clip-cow"],
      projectsRoot,
      cloneImpl: () => {
        throw new Error("EXDEV: cross-device link not permitted");
      },
    });
    assert.equal(staged2.clips[0].mode, "copied");
    assert.equal(staged2.clips[0].extra_bytes, staged2.clips[0].size_bytes);
    assert.equal(sha256File(path.join(proj2, "assets", "clips", "clip-cow.mp4")), originalSha);
  });

  test("idempotencia de stage, CREDITS.md y bloques MATERIAL/PUBLICACION", (t) => {
    const tmp = makeTempDir("broll-credits-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    const projectsRoot = path.join(tmp, "proyectos");
    const proj = path.join(projectsRoot, "video-cred");
    fs.mkdirSync(path.join(proj, "assets", "clips"), { recursive: true });
    initLibrary(lib);
    addClip(lib, cleanMp4, baseMeta({ id: "clip-cred" }));

    const creditsFile = path.join(proj, "assets", "clips", "CREDITS.md");
    fs.writeFileSync(creditsFile, "# Créditos previos\n\n- Fuente manual existente\n", "utf8");

    const res1 = stageClips(lib, {
      project: "video-cred",
      ids: ["clip-cred", "clip-cred"],
      projectsRoot,
    });
    assert.equal(res1.clips.length, 1);
    assert.equal(res1.material_md_rows.length, 1);
    assert.match(res1.material_md_rows[0], /clip-cred\.mp4/);
    assert.equal(res1.publicacion_md_lines.length, 1);
    assert.equal(res1.license_notices[0].license_tier, "editorial-marca");

    const creditsText1 = fs.readFileSync(creditsFile, "utf8");
    assert.match(creditsText1, /Fuente manual existente/);
    assert.equal(creditsText1.split("<!-- broll:clip-cred -->").length - 1, 1);

    const res2 = stageClips(lib, { project: "video-cred", ids: ["clip-cred"], projectsRoot });
    assert.equal(res2.clips[0].mode, "existing");
    assert.equal(res2.clips[0].extra_bytes, 0);
    assert.equal(fs.readFileSync(creditsFile, "utf8"), creditsText1);
  });

  test("búsqueda por filtros/texto en español e inglés y CLI completo", (t) => {
    const tmp = makeTempDir("broll-cli-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    const projectsRoot = path.join(tmp, "proyectos");
    fs.mkdirSync(path.join(projectsRoot, "demo"), { recursive: true });

    initLibrary(lib);
    addClip(lib, cleanMp4, baseMeta({
      id: "cw-cooling",
      title: "Mangueras de refrigeración líquida en CoreWeave",
      company: "coreweave",
      category: "datacenter",
      tags: ["refrigeracion liquida", "liquid cooling", "racks", "servidores"],
      lighting: "dark",
      has_faces: false,
      has_text_overlays: false,
    }));
    addClip(lib, cleanMp4, baseMeta({
      id: "nv-diagram",
      title: "Esquema 3D NVIDIA AI Factory con rótulo",
      company: "nvidia",
      category: "ui-3d",
      tags: ["3d", "blackwell", "racks"],
      camera_motion: "3d-render",
      lighting: "bright",
      has_faces: false,
      has_text_overlays: true,
    }));

    // Acentos y plurales.
    const q1 = listClips(lib, { query: "refrigeración líquida" });
    assert.deepEqual(q1.map((x) => x.id), ["cw-cooling"]);
    const q2 = listClips(lib, { query: "servidor", noText: true });
    assert.deepEqual(q2.map((x) => x.id), ["cw-cooling"]);
    const q3 = listClips(lib, { company: "nvidia", lighting: "bright" });
    assert.deepEqual(q3.map((x) => x.id), ["nv-diagram"]);
    assert.equal(getClipInfo(lib, "cw-cooling").company, "coreweave");

    // CLI smoke test con --root y CTV_PROJECTS_ROOT.
    const env = { ...process.env, CTV_PROJECTS_ROOT: projectsRoot };
    const listCli = spawnSync(
      process.execPath,
      [CLI_PATH, "list", "--root", lib, "--no-text", "--json"],
      { encoding: "utf8", env, cwd: STUDIO_ROOT },
    );
    assert.equal(listCli.status, 0, listCli.stderr);
    const listJson = JSON.parse(listCli.stdout);
    assert.deepEqual(listJson.map((x) => x.id), ["cw-cooling"]);

    const stageCli = spawnSync(
      process.execPath,
      [CLI_PATH, "stage", "--root", lib, "--project", "proyectos/demo", "cw-cooling"],
      { encoding: "utf8", env, cwd: STUDIO_ROOT },
    );
    assert.equal(stageCli.status, 0, stageCli.stderr);
    const stageJson = JSON.parse(stageCli.stdout);
    assert.equal(stageJson.clips[0].path, "assets/clips/cw-cooling.mp4");

    const checkCli = spawnSync(
      process.execPath,
      [CLI_PATH, "check", "--root", lib],
      { encoding: "utf8", env, cwd: STUDIO_ROOT },
    );
    assert.equal(checkCli.status, 0, checkCli.stderr);
    assert.match(checkCli.stdout, /2 clips/);
  });

  test("registra, valida, busca y lista imágenes sin romper vídeos heredados", (t) => {
    const tmp = makeTempDir("broll-images-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    initLibrary(lib);
    const imageMeta = (id) => baseMeta({
      id,
      camera_motion: "",
      usable_range: null,
      cut_segments: [],
      prompt: "Imagen de prueba generada.",
    });

    const added = addClip(lib, pngImage, imageMeta("imagen-prueba"));
    const imagePath = path.join(lib, "imagenes", "imagen-prueba.png");
    const jpg = addClip(lib, jpgImage, imageMeta("jpg-prueba"));
    assert.equal(added.entry.kind, "image");
    assert.equal(added.entry.file, "imagenes/imagen-prueba.png");
    assert.equal(added.entry.sheet, null);
    assert.equal(added.entry.width, 321);
    assert.equal(added.entry.prompt, "Imagen de prueba generada.");
    assert.equal(fs.existsSync(imagePath), true);
    assert.equal(sha256File(imagePath), added.entry.sha256);
    assert.equal(jpg.entry.file, "imagenes/jpg-prueba.jpg");
    assert.equal(getClipInfo(lib, "imagen-prueba").sheet, null);
    assert.deepEqual(
      listClips(lib, { kind: "image", query: "prueba" }).map((x) => x.id),
      ["imagen-prueba", "jpg-prueba"],
    );
    assert.deepEqual(listClips(lib, { kind: "video" }).map((x) => x.id), []);
    assert.throws(() => addClip(lib, gifImage, imageMeta("gif-no-admitido")), /admiten/i);
    assert.throws(() => addClip(lib, corruptJpg, imageMeta("jpg-corrupta")), /ffprobe|imagen/i);
    assert.equal(readCatalog(lib).clips.length, 2);
    assert.deepEqual(fs.readdirSync(path.join(lib, "imagenes")).sort(), ["imagen-prueba.png", "jpg-prueba.jpg"]);
    assert.equal(checkLibrary(lib).count, 2);

    addClip(lib, cleanMp4, baseMeta({ id: "video-sin-kind" }));
    const catalog = readCatalog(lib);
    delete catalog.clips.find((entry) => entry.id === "video-sin-kind").kind;
    fs.writeFileSync(path.join(lib, "catalogo.json"), JSON.stringify(catalog, null, 2));
    assert.equal(checkLibrary(lib).count, 3);
    assert.ok(listClips(lib, { kind: "video" }).some((entry) => entry.id === "video-sin-kind"));

    const cli = spawnSync(
      process.execPath,
      [CLI_PATH, "list", "--kind", "image", "--json", "--root", lib],
      { encoding: "utf8", cwd: STUDIO_ROOT },
    );
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(JSON.parse(cli.stdout).map((entry) => entry.id), ["imagen-prueba", "jpg-prueba"]);

    const bytes = fs.readFileSync(imagePath);
    bytes[0] ^= 0xff;
    fs.writeFileSync(imagePath, bytes);
    assert.throws(() => checkLibrary(lib), /SHA-256 incorrecto/i);
  });

  test("prepara imágenes en assets/img con créditos idempotentes y separa tipos", (t) => {
    const tmp = makeTempDir("broll-image-stage-");
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const lib = path.join(tmp, "broll");
    const projectsRoot = path.join(tmp, "proyectos");
    fs.mkdirSync(path.join(projectsRoot, "imagen-proyecto"), { recursive: true });
    fs.mkdirSync(path.join(projectsRoot, "mezcla"), { recursive: true });
    initLibrary(lib);
    addClip(lib, pngImage, baseMeta({
      id: "imagen-stage",
      camera_motion: "",
      usable_range: null,
      cut_segments: [],
    }));
    addClip(lib, cleanMp4, baseMeta({ id: "video-stage" }));

    const first = stageClips(lib, { project: "imagen-proyecto", ids: ["imagen-stage"], projectsRoot });
    const imagePath = path.join(projectsRoot, "imagen-proyecto", "assets", "img", "imagen-stage.png");
    const creditsPath = path.join(projectsRoot, "imagen-proyecto", "assets", "img", "CREDITS.md");
    assert.equal(first.clips_dir, "assets/img");
    assert.equal(first.credits_file, "assets/img/CREDITS.md");
    assert.equal(first.clips[0].path, "assets/img/imagen-stage.png");
    assert.equal(first.clips[0].sheet, null);
    assert.equal(fs.existsSync(imagePath), true);
    assert.match(fs.readFileSync(creditsPath, "utf8"), /<!-- broll:imagen-stage -->/);
    assert.match(first.material_md_rows[0], /imagen 321×181/);

    const second = stageClips(lib, { project: "imagen-proyecto", ids: ["imagen-stage"], projectsRoot });
    assert.equal(second.clips[0].mode, "existing");
    assert.equal(fs.readFileSync(creditsPath, "utf8").split("<!-- broll:imagen-stage -->").length - 1, 1);
    assert.throws(
      () => stageClips(lib, { project: "mezcla", ids: ["video-stage", "imagen-stage"], projectsRoot }),
      /prepara vídeos e imágenes en llamadas separadas/,
    );
  });
});
