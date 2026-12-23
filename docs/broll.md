# Biblioteca local de B-roll e imágenes (`~/.code-to-video-studio/broll/`)

Biblioteca central y reutilizable de clips de vídeo normalizados para cualquier vídeo del Studio sin duplicar almacenamiento en disco.

> **Alcance v1:** clips de vídeo e imágenes ráster `jpg`/`png`/`webp`. Logos y SVG quedan fuera: usa la ruta `logo` de `/media-use` o `kit/brands`.

---

## 1. Arquitectura y almacenamiento sin duplicación

1. **Todo el metraje vive en `~/.code-to-video-studio/broll/` (fuera del repositorio, así que Git no lo ve).** Nunca añadas clips corporativos o de terceros a `kit/` ni a `ejemplos/`.
2. **Clon APFS / reflink en lugar de symlinks o rutas `../../`:** HyperFrames sirve cada proyecto desde `proyectos/<nombre>/` (y `CTV_PROJECTS_ROOT` puede ubicar proyectos fuera del repositorio). Además, el Studio rechaza enlaces simbólicos dentro de proyectos por seguridad y portabilidad.
   - Al ejecutar `pnpm run broll stage`, cada clip se coloca en `proyectos/<nombre>/assets/clips/<id>.mp4` usando **clon copy-on-write** (`/bin/cp -c -n` en macOS APFS o `COPYFILE_FICLONE_FORCE` en Linux), con copia normal solo como respaldo si origen y destino están en volúmenes distintos.
   - Resultado: **0 bytes extra en disco**, archivo regular 100 % compatible con HyperFrames y aislado frente a modificaciones o borrados del proyecto (a diferencia de un hard link).

### Estructura de `~/.code-to-video-studio/broll/`

- `catalogo.json` — Índice `version: 1` (escritura atómica con bloqueo `.catalogo.lock`).
- `clips/<id>.mp4` — Clips ya cortados y normalizados (`1920×1080` o formato vertical si se etiqueta, `30 fps`, H.264 `yuv420p`, `+faststart`, `-an` sin audio).
- `hojas/<id>.jpg` — Hoja de contacto ligera (6 fotogramas con marca de tiempo) generada automáticamente al registrar el clip para inspección visual rápida sin decodificar el MP4 completo.
- `fuentes/` — Carpeta temporal para descargas en bruto; una vez cortados y verificados los clips limpios, el bruto puede borrarse porque `catalogo.json` conserva `source_url` y `cut_segments`.
- `README.md` — Resumen rápido local enlazado a esta guía.

---

Si ya tienes metraje bruto en otra carpeta local, cúralo con `cut` + `add` cuando un vídeo lo necesite.

## 2. Jerarquía de fuentes recomendada (menor a mayor fricción)

1. **Nivel 1 (`own` / `cc0`):** grabaciones o renders propios del Studio, organismos públicos en dominio público (NASA, NOAA), Wikimedia Commons CC0 o stock CC0 verificado.
2. **Nivel 2 (`press-kit`):** salas de prensa y *media kits* oficiales de empresas (NVIDIA Newsroom, OpenAI, Anthropic, Google, Microsoft, Oracle, AWS, etc.), revisando sus condiciones de uso editorial o de prensa.
3. **Nivel 3 (`editorial-marca`):** canales oficiales de YouTube descargados con `yt-dlp` únicamente para **extractos breves, mudos y transformativos** (análisis o narración informativa) con crédito en pantalla y descripción, nunca para redistribuir en el `kit/` ni usar como stock comercial genérico.
   - Nota práctica: descarga sin VPN que bloquee peticiones anónimas, prefiriendo flujo `1080p` H.264/MP4:
     ```bash
     yt-dlp -f "bv*[height<=1080][ext=mp4]/bv*[height<=1080]/b" -o "$HOME/.code-to-video-studio/broll/fuentes/%(id)s.%(ext)s" "<URL>"
     ```

Los niveles de licencia documentan procedencia, créditos obligatorios y límites de redistribución; dentro de un proyecto de vídeo sigue aplicando el criterio de `AGENTS.md` sobre material del encargo.

---

## 3. Flujo de curación de nuevos clips

### Paso 1 — Inspección visual obligatoria antes de cortar

Nunca cortes un vídeo guiándote por su título. Extrae una hoja de contacto de la fuente completa con `pnpm run analyze <fuente.mp4> --mode source --project <nombre>` o directamente con `ffmpeg`:

```bash
ffmpeg -hide_banner -loglevel error -y -i "$HOME/.code-to-video-studio/broll/fuentes/bruto.mp4" \
  -vf "fps=1/4,scale=480:-2:flags=lanczos,drawtext=text='%{pts\:hms}':x=10:y=10:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=5,tile=4x4:padding=6:margin=6:color=0x111111,format=yuvj420p" \
  -frames:v 1 -q:v 3 "$HOME/.code-to-video-studio/broll/fuentes/inspeccion.jpg"
```

> **Nota técnica (`format=yuvj420p`):** varios MP4 oficiales (por ejemplo, de CoreWeave) usan rango YUV limitado (`tv`) con el que el codificador `mjpeg` falla si no se convierte explícitamente a `yuvj420p` al final de la cadena de filtros.

Revisa la hoja buscando tramos limpios y descarta o recorta:
- Rostros en primer plano o entrevistas (salvo que el clip se etiquete deliberadamente con `has_faces: true`).
- Rótulos inferiores o faldones cortados (usa `--crop` para eliminar la banda inferior si la imagen superior sirve).
- Cortinillas finales blancas, tarjetas de cierre corporativas o marcas de agua de terceros.

### Paso 2 — Corte y normalización al perfil del Studio

Usa `pnpm run broll cut` para generar un MP4 limpio (`1920×1080`, `30 fps`, H.264 `crf 18`, `yuv420p`, `+faststart`, `-an` mudo):

```bash
pnpm run broll cut "$HOME/.code-to-video-studio/broll/fuentes/bruto.mp4" \
  --out "$HOME/.code-to-video-studio/broll/fuentes/mi-clip-limpio.mp4" \
  --segments "00:02-00:13,00:40-00:52" \
  --crop "1568:882:176:0"
```

Si solo necesitas normalizar el archivo entero sin cortar tramos, omite `--segments` y `--crop`.

### Paso 3 — Registro y verificación de la hoja de contacto

Registra el clip normalizado en `~/.code-to-video-studio/broll/` (puedes pasar todos los campos por CLI o combinar `--meta ficha.json`):

```bash
pnpm run broll add "$HOME/.code-to-video-studio/broll/fuentes/mi-clip-limpio.mp4" \
  --id "nv-ejemplo-fab" \
  --title "Obleas en sala limpia" \
  --company "nvidia" \
  --category "factory" \
  --tags "gpu,oblea,fabrica,chips,semiconductores,cleanroom" \
  --visual-summary "Brazos robóticos manipulan obleas de silicio en sala limpia. Refuerza la capacidad física de fabricación." \
  --camera-motion "montage" \
  --lighting "warm" \
  --no-faces --no-text-overlays \
  --quality-notes "Recorte superior 1568x882 limpio de principio a fin." \
  --license-tier "editorial-marca" \
  --source-platform "youtube-official" \
  --source-url "https://www.youtube.com/watch?v=..." \
  --source-title "Título oficial del vídeo" \
  --cut-segments "00:00:02-00:00:13,00:00:40-00:00:52" \
  --screen-credit "NVIDIA · YouTube oficial" \
  --description-credit "NVIDIA — Título oficial (https://www.youtube.com/watch?v=...)" \
  --move
```

Abre siempre `~/.code-to-video-studio/broll/hojas/<id>.jpg` recién generada para confirmar que el corte es limpio de principio a fin, ejecuta `pnpm run broll check` y borra el bruto de `~/.code-to-video-studio/broll/fuentes/` para no acumular gigas innecesarios.

### Criterios de catalogación para agentes

- **`tags`:** combina concepto editorial + industria + elemento visual en **español e inglés** (p. ej. `refrigeracion liquida, liquid cooling, rack, servidor, datacenter`).
- **`visual_summary`:** describe en 1–2 frases concretas qué se ve plano a plano, su ritmo e intención narrativa en guion.
- **`lighting` y `camera_motion`:** esenciales para emparejar fondos claros/oscuros y ritmo de montaje sin abrir cada MP4.

---

## 4. Uso desde un proyecto de vídeo

1. **Buscar antes de descargar o generar:**
   ```bash
   pnpm run broll list --query "refrigeracion liquida" --no-faces --json
   pnpm run broll list --company nvidia --lighting dark --json
   ```
2. **Inspeccionar candidatos:** abre las hojas `~/.code-to-video-studio/broll/hojas/<id>.jpg` (o consulta `pnpm run broll info <id>`).
3. **Preparar en el proyecto sin duplicar disco:**
   ```bash
   pnpm run broll stage --project proyectos/<nombre> <id-1> <id-2>
   ```
   - Clona los archivos a `proyectos/<nombre>/assets/clips/<id>.mp4` (`0 B` extra en APFS).
   - Actualiza de forma idempotente `proyectos/<nombre>/assets/clips/CREDITS.md`.
   - Emite JSON con rutas relativas, filas listas para `MATERIAL.md`, líneas para `PUBLICACION.md` y avisos de licencia.
4. **Integrar en HyperFrames:** coloca `<video class="clip" src="assets/clips/<id>.mp4" muted playsinline ...>` en la sub-composición y añade la capa de crédito usando `screen_credit` (p. ej. `.im-credito`).

---

## Imágenes

1. Busca primero `pnpm run broll list --kind image --query "<tema>"`.
2. Si no hay una imagen adecuada, consulta fuentes oficiales reales y sigue la jerarquía de licencias de la sección 2; no inventes procedencia.
3. Después, busca con `/media-use resolve --type image`.
4. Genera solo si el encargo lo pide y guarda el prompt al registrar con `--prompt`.

Abre y revisa la imagen antes de registrarla. Para recortar, escalar y quitar metadatos en un paso:

```bash
ffmpeg -i in.jpg -map_metadata -1 -vf "crop=W:H:X:Y,scale='min(2560,iw)':-2" -q:v 2 out.jpg
```

Registra con `pnpm run broll add`, etiquetas en español e inglés y `visual_summary`; pasa `--prompt "<texto>"` si fue generada. Prepara la imagen con `pnpm run broll stage --project proyectos/<nombre> <id>` a `assets/img/`.

## 5. Esquema de `catalogo.json` (`version: 1`)

Cada elemento de `clips[]` exige:
- **Imagen (`kind: "image"`):** `file=imagenes/<id><ext>` (`.jpg`/`.png`/`.webp`), `sheet=null`, `width`/`height` enteros ≥1, orientación calculada, `fps`/`duration`/`codec`/`has_audio`/`camera_motion`/`usable_range=null`, `cut_segments=[]`, `filters_applied` texto y `prompt` opcional; el resto de campos sigue igual.
- **Identidad y archivos:** `id`, `title`, `file` (`clips/<id>.mp4`), `sheet` (`hojas/<id>.jpg`), `sha256`.
- **Descubrimiento:** `company` (`null` o slug), `category` (`hardware`, `datacenter`, `energy`, `factory`, `architecture`, `science`, `people`, `city`, `abstract`, `ui-3d`), `tags[]`, `visual_summary`, `camera_motion` (`static`, `slow-push`, `pan`, `aerial`, `handheld`, `montage`, `3d-render`), `lighting` (`dark`, `bright`, `neutral`, `neon`, `warm`), `usable_range` (`null` o `[t_start, t_end]`).
- **Técnicos (calculados con `ffprobe`):** `width`, `height`, `orientation` (`landscape`, `portrait`, `square`), `fps`, `duration`, `codec` (`h264`), `has_audio` (`false`).
- **Seguridad visual:** `has_faces`, `has_text_overlays`, `quality_notes`.
- **Procedencia y licencia:** `license_tier` (`own`, `cc0`, `cc-by`, `pexels`, `press-kit`, `editorial-marca`), `source_platform` (`own`, `press-kit`, `youtube-official`, `wikimedia`, `nasa`, `pexels`, `other`), `source_url`, `source_title`, `captured_at` (`YYYY-MM-DD`), `cut_segments[]`, `filters_applied`, `screen_credit`, `description_credit`, `allowed_use_notes`.
