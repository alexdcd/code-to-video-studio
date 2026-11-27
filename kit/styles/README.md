# Free creative styles

The public registry intentionally lists exactly two creative styles:

| Style | Templates | Guide |
| --- | --- | --- |
| `cuaderno-vibrante` | `cuaderno-vibrante-9x16` | [Guide](cuaderno-vibrante/GUIA.md) |
| `editorial-motion` | `editorial-motion-16x9`, `editorial-motion-9x16` | [Guide](editorial-motion/GUIA.md) |

`starter-9x16` and `blank-16x9` are neutral technical templates. They help create a project without selecting a visual identity and do not count as creative styles.

Pick by job: **Cuaderno Vibrante** for data, statistics and presentations (hand-drawn bars, counters, highlights and a camera that never stops); **Editorial Motion** for explainers built from flat-vector objects and mini-worlds (laptop, city, rocket, chart) that assemble on screen. Both guides end with an «Ambición por defecto» section: live camera, scale contrast, depth and physical entrances are the baseline, not extras. `starter` follows the same rules in `starter/GUIDE.md`.

Both styles are local, deterministic and use the files bundled in the Studio. Review `resource.json` and each `NOTICE.md` before redistributing a modified style.

## Subtitles (all styles)

Narrated videos keep subtitles enabled throughout by default (`MAFIA.subs.montar(tl, "#subs", VOZ, { modo: "frase", enfasis, ocultar })` or `crearSubs` in `cuaderno-vibrante`). Omit via `ocultar` only when large on-screen text is synced with the voice or the brief says otherwise, and place highlight boxes (`recuadro`) and accents (`acento`) exclusively on the key words carrying the most value in the argument (`AGENTS.md` → «Subtitles»).
