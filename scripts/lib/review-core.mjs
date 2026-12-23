export function collectBlockers({
  checkExit = 0,
  missingAssets = [],
  renderDuration = null,
  compositionDuration = null,
  frameRate = null,
  truePeakDbfs = null,
  declaredAudio = false,
  hasAudio = null,
}) {
  const blockers = [];
  if (checkExit !== 0) {
    blockers.push({ id: "check-failed", message: "HyperFrames check failed." });
  }
  for (const asset of missingAssets) {
    blockers.push({ id: "missing-asset", message: `Missing asset: ${asset}` });
  }
  if (Number.isFinite(renderDuration) && Number.isFinite(compositionDuration) && Number.isFinite(frameRate) && frameRate > 0) {
    const difference = Math.abs(renderDuration - compositionDuration);
    if (difference > 1 / frameRate + 1e-9) {
      blockers.push({
        id: "duration-mismatch",
        message: `Render duration differs from the composition by ${difference.toFixed(3)} s (more than one frame).`,
      });
    }
  }
  if (Number.isFinite(truePeakDbfs) && truePeakDbfs > -1) {
    blockers.push({
      id: "true-peak",
      message: `True peak is ${truePeakDbfs} dBFS; the maximum is -1.0 dBFS.`,
    });
  }
  if (declaredAudio && hasAudio === false) {
    blockers.push({ id: "missing-audio", message: "The brief declares voice or music, but the render has no audio." });
  }
  return blockers;
}

export function assessSceneOpening(samples, { minimumCoverage = 0.012, sustainedRatio = 0.65, warningAfterSeconds = 0.2 } = {}) {
  const ordered = [...samples]
    .filter(sample => Number.isFinite(sample?.offsetSeconds) && Number.isFinite(sample?.edgeCoverage))
    .sort((a, b) => a.offsetSeconds - b.offsetSeconds);
  if (ordered.length < 2) return { status: "unknown", emptyDurationSeconds: null, warning: false };

  const peakCoverage = Math.max(...ordered.map(sample => sample.edgeCoverage));
  const threshold = Math.max(minimumCoverage, peakCoverage * sustainedRatio);
  let onsetIndex = -1;
  for (let index = 0; index < ordered.length - 1; index++) {
    if (ordered[index].edgeCoverage >= threshold && ordered[index + 1].edgeCoverage >= threshold) {
      onsetIndex = index;
      break;
    }
  }
  if (onsetIndex < 0) {
    onsetIndex = ordered.findIndex(sample => sample.edgeCoverage >= threshold);
  }

  const emptyDurationSeconds = onsetIndex < 0
    ? ordered.at(-1).offsetSeconds
    : ordered[onsetIndex].offsetSeconds;
  return {
    status: peakCoverage < minimumCoverage ? "low-detail" : "measured",
    peakCoverage: Number(peakCoverage.toFixed(5)),
    thresholdCoverage: Number(threshold.toFixed(5)),
    emptyDurationSeconds: Number(emptyDurationSeconds.toFixed(3)),
    warning: emptyDurationSeconds > warningAfterSeconds + 1e-9,
  };
}

export function transitionSampleOffsets(cutSeconds) {
  return cutSeconds <= 0.001
    ? [0, 0.1, 0.2, 0.3, 0.4, 0.5]
    : [-0.1, 0, 0.1, 0.2, 0.3, 0.5];
}

export function sceneRows(timeline) {
  const rows = timeline?.timeline?.tracks
    ?.filter(track => track.kind === "graphics")
    .flatMap(track => track.rows ?? [])
    .filter(row => Number.isFinite(row.absStart ?? row.start) && Number.isFinite(row.absEnd ?? row.end)
      && (row.absEnd ?? row.end) > (row.absStart ?? row.start) && !row.nested) ?? [];
  const unique = new Map();
  for (const row of rows) {
    const key = `${row.file ?? ""}:${row.id}:${row.absStart ?? row.start}`;
    if (!unique.has(key)) unique.set(key, row);
  }
  const sorted = [...unique.values()].sort((a, b) => (a.absStart ?? a.start) - (b.absStart ?? b.start));
  if (sorted.length > 0) return sorted;
  const duration = Number(timeline?.timeline?.duration);
  if (Number.isFinite(duration) && duration > 0) {
    return [{ id: "root", start: 0, end: duration, absStart: 0, absEnd: duration, syntheticRoot: true }];
  }
  return [];
}

// Review instants per scene: "opening" catches empty starts, "full" is the moment the scene's content
// should be completely on screen (before its exit), where clipped text and broken layouts show up.
export function sceneSampleTimes(rows) {
  const round = value => Number(value.toFixed(3));
  return rows.map((row, index) => {
    const start = row.absStart ?? row.start;
    const end = row.absEnd ?? row.end;
    const duration = end - start;
    return {
      id: String(row.id ?? `scene-${index + 1}`),
      startSeconds: round(start),
      endSeconds: round(end),
      openingSeconds: round(start + Math.min(0.25, duration * 0.1)),
      midpointSeconds: round((start + end) / 2),
      fullSeconds: round(end - Math.min(0.5, duration * 0.15)),
    };
  });
}

export function findMissingAssets(value) {
  const found = new Set();
  const visit = item => {
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (!item || typeof item !== "object") return;
    const code = String(item.code ?? item.type ?? item.kind ?? "");
    const message = [item.message, item.detail, item.reason]
      .filter(entry => typeof entry === "string")
      .join(" ");
    const codeSignalsMissing = /(?:missing|unresolved)[_-]?(?:asset|file|media|source)|(?:asset|file|media|source)[_-]?(?:missing|not[_-]?found)/i.test(code);
    const messageSignalsMissing = /\b(?:missing|unresolved)\s+(?:asset|file|media|source)\b|\b(?:asset|file|media|source)\s+(?:not found|does not exist|could not be found)\b/i.test(message);
    if (codeSignalsMissing || messageSignalsMissing) {
      const candidate = item.path ?? item.asset ?? item.file ?? item.src ?? item.message ?? item.detail;
      found.add(typeof candidate === "string" ? candidate : message || code);
    }
    for (const child of Object.values(item)) visit(child);
  };
  visit(value);
  return [...found].sort();
}

export function frontmatter(text) {
  return text?.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/)?.[1] ?? null;
}

// Tabla Markdown cuya cabecera cumple isHeader(celdas en minúsculas) → { headers, rows } o null.
export function markdownTable(markdown, isHeader) {
  const cells = line => line.split("|").slice(1, -1).map(cell => cell.trim());
  const lines = (markdown ?? "").split(/\r?\n/);
  const start = lines.findIndex(line => line.startsWith("|") && isHeader(cells(line.toLowerCase())));
  if (start < 0) return null;
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("|")) break;
    if (!/^\|\s*:?-+:?\s*\|/.test(line)) rows.push(cells(line));
  }
  return { headers: cells(lines[start].toLowerCase()), rows };
}

const storyboardTable = markdown => markdownTable(markdown, headers => headers.some(cell => /tiempo|time/.test(cell)));
const TIME_RANGE = /(-?\d+(?:[.,]\d+)?)\s*(?:–|—|−|\bto\b|-)\s*(-?\d+(?:[.,]\d+)?)/i;

// «0–4,5» → [0, 4.5]; null si la celda no tiene un intervalo.
function timeRange(cell) {
  const range = (cell ?? "").match(TIME_RANGE);
  return range ? [Number(range[1].replace(",", ".")), Number(range[2].replace(",", "."))] : null;
}

export function parseBriefReference(brief) {
  const header = frontmatter(brief);
  if (header == null) return { status: "unknown", id: null, fidelity: null, keep: [], transform: {}, ignore: [] };
  const lines = header.split(/\r?\n/);
  const referenceStart = lines.findIndex(line => /^reference\s*:\s*$/.test(line));
  if (referenceStart < 0) return { status: "none", id: null, fidelity: null, keep: [], transform: {}, ignore: [] };
  const block = [];
  for (let index = referenceStart + 1; index < lines.length; index++) {
    const line = lines[index];
    if (/^[A-Za-z][\w-]*\s*:/.test(line) && !/^\s/.test(line)) break;
    block.push(line);
  }
  const text = block.join("\n");
  const scalar = key => text.match(new RegExp(`^\\s+${key}\\s*:\\s*([^#\\n]+)`, "m"))?.[1]?.trim() ?? null;
  const list = key => {
    const value = scalar(key) ?? "";
    return [...value.matchAll(/[A-Za-z][A-Za-z0-9-]*/g)].map(match => match[0]);
  };
  const transform = {};
  const transformStart = block.findIndex(line => /^\s+transform\s*:\s*$/.test(line));
  if (transformStart >= 0) {
    for (let index = transformStart + 1; index < block.length; index++) {
      const line = block[index];
      if (!/^\s{4,}[\w-]+\s*:/.test(line)) break;
      const match = line.match(/^\s{4,}([\w-]+)\s*:\s*(.*)$/);
      if (match) transform[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
    }
  }
  const id = scalar("id")?.replace(/^['"]|['"]$/g, "") ?? null;
  return {
    status: id ? "configured" : "unknown",
    id,
    fidelity: scalar("fidelity")?.replace(/^['"]|['"]$/g, "") ?? null,
    keep: list("keep"),
    transform,
    ignore: list("ignore"),
  };
}

export function parseBriefAuthoring(brief) {
  const value = (frontmatter(brief) ?? "").match(/^authoring\s*:\s*([^#\n]+)\s*$/mi)?.[1]?.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
  return value === "bespoke" || value === "template" ? value : "unknown";
}

export function parseStoryboardTiming(markdown) {
  const table = storyboardTable(markdown);
  const timeIndex = table?.headers.findIndex(cell => /^(tiempo|time)$/.test(cell)) ?? -1;
  if (timeIndex < 0) return { status: "unknown", rows: 0, durationSeconds: null, intervals: [] };
  const intervals = [];
  for (const cells of table.rows) {
    const range = timeRange(cells[timeIndex]);
    if (range && range[1] >= range[0]) intervals.push({ startSeconds: range[0], endSeconds: range[1], label: cells[0] ?? "" });
  }
  if (intervals.length === 0) return { status: "unknown", rows: 0, durationSeconds: null, declaredDurationSeconds: null, intervals: [] };
  const declaredMatch = markdown.match(/^#.*?\(\s*(\d+(?:[.,]\d+)?)\s*s\s*\)/mi);
  const declaredDurationSeconds = declaredMatch ? Number(declaredMatch[1].replace(",", ".")) : null;
  const prologueMatch = markdown.match(/(?:pr[oó]logo de\s+(\d+(?:[.,]\d+)?)\s*s|(\d+(?:[.,]\d+)?)\s*s\s+prologue)/i);
  const offsetMatch = markdown.match(/(?:sumar\s+(\d+(?:[.,]\d+)?)\s+s\s+a\s+los\s+tiempos\s+de\s+las\s+escenas|all\s+other\s+scenes\s+add\s+(\d+(?:[.,]\d+)?)\s+s)/i);
  if (prologueMatch && intervals.length > 0 && /^0*1\b/.test(intervals[0].label)) {
    const prologueDuration = Number((prologueMatch[1] ?? prologueMatch[2]).replace(",", "."));
    intervals[0].endSeconds = intervals[0].startSeconds + prologueDuration;
  }
  if (offsetMatch) {
    const offset = Number((offsetMatch[1] ?? offsetMatch[2]).replace(",", "."));
    for (const interval of intervals.slice(1)) {
      interval.startSeconds += offset;
      interval.endSeconds += offset;
    }
  }
  const startsAtZero = Math.min(...intervals.map(item => item.startSeconds)) === 0;
  const nonOverlapping = [...intervals].sort((a, b) => a.startSeconds - b.startSeconds);
  const durationSeconds = startsAtZero
    ? Math.max(...intervals.map(item => item.endSeconds))
    : nonOverlapping.reduce((sum, item) => sum + item.endSeconds - item.startSeconds, 0);
  return { status: "measured", rows: intervals.length, durationSeconds, declaredDurationSeconds, intervals };
}

const NO_AUDIO = /^(?:none|no|false|n\/a|silent|silence|silencio|demo\s+(?:silenciosa|muda)|silent\s+demo|ningun[oa]?|sin\s+(?:voz|m[uú]sica|sonido|audio))\b/i;
const AUDIO_FIELD = /^(?:[-*]\s+)?(voice|voz|music|m[uú]sica|audio)(?:\s*(?:and|y|e|\/|&|\+)\s*[\p{L} ]+)?\s*:\s*(.+)$/iu;

// Lo que el BRIEF decide sobre el audio, en el frontmatter (`voice: …`) o en sus líneas (`- **Voz:** …`). Único criterio
// para review y status. Una línea de plantilla sin rellenar («sin voz | voz en off», «(papel: …») todavía no decide nada; «opcional» tampoco lo exige.
// → declared: pide voz o música; silent: dice expresamente que no lleva audio.
export function briefAudio(brief) {
  const values = {};
  for (const line of [...(frontmatter(brief) ?? "").split(/\r?\n/), ...(brief ?? "").split(/\r?\n/)]) {
    const [, label, raw] = line.replace(/\*\*/g, "").trim().match(AUDIO_FIELD) ?? [];
    const value = raw?.trim();
    if (!value || /^(?:[([]|(?:unknown|optional|opcional)\b)|\s\|\s/i.test(value)) continue;
    const key = /^(voice|voz)$/i.test(label) ? "voice" : /^audio$/i.test(label) ? "audio" : "music";
    values[key] ??= !NO_AUDIO.test(value);
  }
  const written = /\b(?:silent visual (?:study|test)|no audio by design|sin audio por dise[nñ]o)\b/i.test(brief ?? "");
  const declared = !written && Object.values(values).some(Boolean);
  return { declared, silent: written || (!declared && (values.audio === false || (values.voice === false && values.music === false))) };
}

// Lee la columna «Subtítulo»/«Subtitle» del STORYBOARD (sí/no · motivo) y devuelve los tramos sin subtítulo
// (para `ocultar` en MAFIA.subs / MAFIA.captions). Por defecto van activos en toda la narración; solo se omiten
// cuando la pantalla muestra texto grande sincronizado con la voz o el brief indica lo contrario.
export const DENSITY_SECONDS = 8;
const INTENTIONAL_HOLD_RE = /plano\s+sostenido|sostenido\s+intencional|deliberate\s+hold|sustained\s+shot|pausa\s+intencional/i;

// Tramos de más de 10 s cuyo «Evento / cambio» no fecha evolución ni justifica un plano sostenido.
// Cuenta instantes escritos en la celda (`49–64 s`, «en 23,5 s», `266,2 s`); orienta la revisión (~8 s).
export function parseStoryboardDensity(markdown) {
  const table = storyboardTable(markdown);
  if (!table) return [];
  const timeIndex = table.headers.findIndex(cell => /^(tiempo|time)\b/.test(cell));
  const eventIndex = table.headers.findIndex(cell => /^(evento|event)\b/.test(cell));
  if (timeIndex < 0 || eventIndex < 0) return [];
  const thin = [];
  for (const cells of table.rows) {
    const range = timeRange(cells[timeIndex]);
    if (!range) continue;
    const seconds = range[1] - range[0];
    if (!(seconds > 10)) continue;
    const eventText = cells[eventIndex] ?? "";
    if (INTENTIONAL_HOLD_RE.test(eventText)) continue;
    const moments = new Set([...eventText.matchAll(/(\d+(?:[.,]\d+)?)(?:\s*(?:–|—|-)\s*\d+(?:[.,]\d+)?)?\s*s\b/g)].map(match => match[1])).size;
    const needed = Math.floor(seconds / DENSITY_SECONDS);
    if (moments < needed) thin.push({ label: (cells[0] ?? "").replace(/\*/g, "").slice(0, 40), seconds, moments, needed });
  }
  return thin;
}

export function storyboardBeatCuts(intervals, existingCutSeconds = [], durationSeconds = null, { tolerance = 0.15 } = {}) {
  if (!Array.isArray(intervals) || !intervals.length) return [];
  const cuts = [];
  const taken = existingCutSeconds.filter(Number.isFinite);
  const usedIds = new Set();
  for (const [index, interval] of intervals.entries()) {
    const start = Number(interval?.startSeconds);
    if (!Number.isFinite(start) || start <= tolerance) continue;
    if (Number.isFinite(durationSeconds) && start >= durationSeconds - tolerance) continue;
    if (taken.some(existing => Math.abs(existing - start) <= tolerance)) continue;
    const slug = String(interval?.label ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    let id = slug ? `beat-${slug}` : `beat-${index + 1}`;
    if (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);
    taken.push(start);
    cuts.push({ id, startSeconds: Number(start.toFixed(3)), source: "storyboard-beat" });
  }
  return cuts.sort((a, b) => a.startSeconds - b.startSeconds);
}

export function parseStoryboardSubtitles(markdown) {
  const table = storyboardTable(markdown);
  const empty = { status: "missing", rows: 0, withSubtitles: 0, withoutSubtitles: 0, hideRanges: [], warning: null };
  if (!table) return empty;
  const timeIndex = table.headers.findIndex(cell => /^(tiempo|time)$/.test(cell));
  const subIndex = table.headers.findIndex(cell => /^(subt[ií]tulos?|subtitles?|captions?)\b/.test(cell));
  if (subIndex < 0) {
    return { ...empty, warning: "El STORYBOARD no tiene columna «Subtítulo» (sí/no · motivo): por defecto van en todo el vídeo salvo palabras grandes sincronizadas con la voz." };
  }
  const hideRanges = [];
  let withSubtitles = 0;
  let withoutSubtitles = 0;
  for (const cells of table.rows) {
    const verdict = (cells[subIndex] ?? "").toLowerCase();
    if (/^(no|off|sin)(?![\p{L}])/u.test(verdict)) {
      withoutSubtitles += 1;
      const range = timeRange(cells[timeIndex]);
      if (range) hideRanges.push(range);
    } else if (/^(s[ií]|yes|on)(?![\p{L}])/u.test(verdict)) {
      withSubtitles += 1;
    }
  }
  const rows = withSubtitles + withoutSubtitles;
  return { status: "measured", rows, withSubtitles, withoutSubtitles, hideRanges, warning: null };
}
