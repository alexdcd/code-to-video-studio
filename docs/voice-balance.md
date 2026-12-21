# Narration, background music and effects

Use Python 3.10+ with NumPy, FFmpeg and FFprobe on PATH. The commands below run from the repository root. The launcher looks for a root .venv, then herramientas/.venv, then system Python. Set STUDIO_AUDIO_PYTHON to select an interpreter. For a fresh install run `python3 -m venv .venv` and `.venv/bin/python -m pip install numpy` on macOS/Linux. On Windows use the Python interpreter in that environment directly with the scripts in scripts/lib.

## Check the mix before rendering

```sh
pnpm run audio:balance proyectos/example
pnpm run audio:balance proyectos/example --bus effects
```

The report reads local audio tags in index.html. Use IDs such as voice, voz, narration, narracion, music, musica, bgm, effects, efectos or sfx with optional hyphenated suffixes. Set data-role="voice", "music" or "effects" for custom IDs. The tool sums clips in each bus using data-start, data-media-start, data-duration, data-volume and linear data-fade-in/out in seconds. Use flat, local tracks with numeric timings. Flatten dynamic volume automation, loops, nested compositions and speed changes first. Check that the selected tags cover the intended mix. Only run on trusted local projects.

The JSON lists contiguous problem regions in seconds. Each half-second window compares stereo RMS during active narration with one background bus. The speech gate is 14 dB below the 95th percentile of voice windows above −60 dBFS, bounded between −50 and −30 dBFS. The background gate is −60 dBFS. A zero window count means there is no measurable overlap. Review low margins in headphones and on a phone, especially around cuts. Levels describe the source timeline and exclude final encoding and mastering.

## Make a non-destructive alternative

```sh
pnpm run audio:balance proyectos/example --out proyectos/example/assets/audio/music-balanced.wav
pnpm run audio:balance proyectos/example --bus effects --out proyectos/example/assets/audio/sfx-balanced.wav
```

Music targets 12 dB below speech, effects 9 dB. Reports flag margins more than 3 dB short. The optional export attenuates any deficit up to 12 dB, anticipates increases by 100 ms and recovers at most 4 dB per half second with a 360 ms ramp. A peak above 0.98 triggers a final safety trim. Use --target 15 for more space, or --target 10 for a more prominent score. Targets are adjustable production choices. Keep integrated loudness checks and audition both buses together because their energies add.

Compare the before and after reports and listen. For an accepted export replace **all clips of that bus** with the single new WAV at start 0 and volume 1, using the WAV duration and no extra fades or offsets. Keep the original project for revisions. The export already includes the original gains and timing. Never stack it over the original or apply the correction twice. The tool does not overwrite existing WAVs or edit HTML.

## Direct a moment

An intentional effect may be louder than a syllable. Check whether the gesture reads and the line stays clear at a fixed listening level. Use `musica/music-plan.json` in the project or supply a JSON file with `--plan`. Times are absolute seconds on the final timeline.

```json
{
  "opening": "auto",
  "bpm": 104,
  "separate_sfx": true,
  "sections": [{"id":"question","function":"pregunta","start":0,"end":6.2}],
  "music_breaks": [
    {"start":4.58, "end":{"section":"question","edge":"end","offset":-0.07},
     "fade_out":0.14,"fade_in":0.32,"drop_db":18}
  ],
  "layers": {"events": [
    {"id":"number","time":7.5,"duration":0.65,"role":"hero","tail":0.1}
  ]}
}
```

This is a timing example for the shared tools. Add the values to an existing production plan alongside its required fields. Only tag effects that actually sound. A role on a hit in `hits[]` also works.

- `hero` protects the marked sound and its tail in the optional effects export. The report lists coincident words and hits when timing logs exist. A printed stem protects everything underneath the accent, so reduce any competing layer before mixing. The peak safety trim still applies to the whole export.
- `narrative` follows the usual speech target. Blocks containing only `ambient` markers get 3 dB more clearance. Unmarked material keeps the previous behavior.
- Use the actual sound duration. A matching `assets/audio/capas.json` supplies rendered lengths when available, otherwise the defaults are 0.5 s plus an 80 ms tail. Reports exclude protected samples from both sides of the comparison.
- A music break fades down before `start`, holds to `end`, then recovers. A 96 dB drop gives digital silence. Overlapping dips use the deepest gain. Keep the narration and effects on separate tracks.
- A timestamp can reference a section or a line in `assets/audio/voz.js` (JSON assigned to `window.VOZ`). For example, `{"line":"intro","word":2,"edge":"start","offset":-0.08}` means 80 ms before the third word. Omit `word` for line timing. Refresh timings after edits.

```sh
pnpm run audio:balance proyectos/example --bus effects --plan direction.json --out effects.wav
pnpm run audio:balance proyectos/example --breaks --plan direction.json --out score.wav
pnpm run audio:bed mecanismo --project proyectos/example --plan direction.json --bars 16 --out intro.wav
```

Use `--breaks` only with music that still needs these dips. Bed generation already applies plan breaks. `--opening texture` holds back the motif for two bars, `action` leaves the first bar to the object, and `arpeggio` opens with the pattern. `auto` considers the first section's function and ID, choosing texture for a question, action for a demo and arpeggio otherwise. Set `--bpm` or the plan tempo. Omit a plan and these flags to reproduce previous beds.

## Select recordings by visible action

Describe what the viewer **sees**, not what the narration says. A typing sound needs keys on screen, a pencil needs a stroke being drawn, and a clock needs a clock. If the voice says "she wrote" over a screenshot, the screenshot entering is the action. Register your recordings with `pnpm run sfx:catalog add --help`. `pnpm run sfx:catalog vocab` shows, for each canonical action, how many recordings, related substitutes and synthesized fallbacks you have. Save an action sheet such as this one in `actions.json`.

```json
{
  "duration": 12,
  "actions": [
    {"id":"key1","gesture":"pulsar-tecla","time":1.3,"group":"keyboard","role":"ambient","tags":["seco"]},
    {"id":"key2","gesture":"pulsar tecla","time":1.7,"group":"keyboard","role":"ambient"},
    {"id":"card","gesture":"slide","time":3.2},
    {"id":"mark","gesture":"subrayar","time":4.8,"max_duration":0.9},
    {"id":"reveal","gesture":"aterrizar","time":6.4,"energy":"high","max_duration":1,"lead":1.5,"sub":true}
  ]
}
```

```sh
pnpm run sfx:catalog assign actions.json
pnpm run sfx:catalog assign actions.json --project proyectos/example --out selection.json
pnpm run audio:balance proyectos/example --bus effects --plan selection.json
```

The first command previews choices. With `--project`, the tool copies selected files and credits into the project. It never edits HTML or replaces a plan. Place the returned `audio_tags` in the composition, checking track indices, or use `layers.events` with a compatible mixer. Use just one route. Include any required credits from `credits_to_publish`. Rerun after changing narration.

`scripts/lib/sfx_vocabulary.json` maps Spanish and English labels to 36 canonical actions, such as text appearing, taps, typing, counters, clocks, money, charts, camera moves, photos, transitions, rays, spins, bounces, rewinds, heartbeats, reveals, impacts, tension, turns and signatures. Labels ignore accents, case and separators, so `slide`, `cruzar` and `desplazar` reach the same action. Each action has a family, a default alignment, an optional default role and related substitutes. An exact gesture outranks an alias, then a tag spelled like the requested label, then a related action. Tags are not translated through the vocabulary, so a descriptive tag such as `grave` never pulls a sound into another action. Object actions marked `literal` (typing, pencil strokes, photos, page turns, sliding paper, clocks, money and tearing) only use their own recordings and never stand in for other actions. Set a project `style` or per-action `family` to constrain matches. A recording without the `all` style plays only in its own styles or when pinned with `sound`, so humor sounds stay out of other videos. A recording with `requires` (for example a horror screech, a siren, a modem or a gong) plays only when the action's tags, its gesture label or the `mood` of the plan or action contain one of those labels, so tension with `"mood": "terror"` can use a screech while a countdown stays a clock. Family-only fallback requires `allow_family: true`. Energy, tags and prior use rank candidates. `sound` pins a compatible catalog ID. The Studio ships a few CC0 recordings in `kit/sfx/`.

Alignment follows the action unless you set `align`. Most actions put the recording's strongest 10 ms block on the action (`peak`). Tension ends on it (`end`). Counters, charts, data, notifications, success, errors, glitches, strokes, matter and disappearances start on it (`start`), skipping any leading silence so the attack is not late. Roles default to `narrative`, except impacts, sub drops, turns and signatures, which are `hero`. Recordings longer than the role allows (hero 4 s, narrative 2.5 s, ambient 1.5 s, or `max_duration`) lose their tail with a short fade, or their head for tension. `trim: false` keeps the whole recording or rejects it.

`lead` adds a narrative tension rise of that many seconds ending on the action, and `sub: true` adds a low drop at its peak with the action's role. Neither companion is thinned. `max_per_second` (default 4, 0 disables) drops background layers when too many distinct actions peak within one second, never heroes. While it is on, an effect of the same family peaking within 80 ms of a different action is dropped as masked. Results list both cases in `thinned`.

A group keeps one recording, so a repeated gesture sounds like the same object. Takes cut from that recording, which share its catalog `origin`, take turns. Set `variants` (2 to 4) on a group's first action for a motif that should alternate several recordings in turn. The output then splits that group per recording for the mixer. Separate groups rotate through different recordings before reusing takes of one, and penalize a recording another group used in the previous 4 s. A recording heard more than once carries a light `variation` and `vary_pitch` for mixers that support them, except success, notification and reveal sounds, whose pitch carries meaning. Actions in the first instants of a video trim the head of a recording but keep its hit. `repetition` counts events and groups per recording and `summary` counts matches, unmatched actions, thinned layers and distinct sounds. Missing gestures appear in `unmatched` with the synthesized `fallback` the vocabulary suggests. Set `synth: true` in the plan or an action to emit that fallback in `layers.events` for a mixer that renders it. `audio_tags` only lists recordings.

Gains aim at -14 dBFS RMS for heroes, -21 for narrative and -27 for ambient effects, within the recording's peak headroom. Explicit gains are preserved. An ambient effect near a hero gets half its suggested gain. Peaks closer than 150 ms are reported in `nearby_peaks`. The selection carries each event's `role`, so `audio:balance --bus effects --plan selection.json --out` protects heroes and tucks the rest under speech. Listen for pre-echo, excessive tails and repeated gestures before accepting the selection.

### Find visible changes without sound

```sh
pnpm run audio:visual renders/video.mp4 --events selection.json --frames silent-frames
```

The audit reads the video at 64 px, in 8 px cells, and lists bursts of local change (cuts, flashes, entrances, rays) with no effect peak from 150 ms before the change to 400 ms after it. Strongest changes come first, each with its time, position and a thumbnail. An 83 s vertical video takes about 4 s. `--effects stem.wav` reads onsets from a rendered effects stem instead, but misses heavily ducked effects, so prefer the selection. Name what each listed change shows and add an action, or leave it silent on purpose. Drifting particles do not need sound. The audit cannot see thin strokes or small text, so it never flags a sound as unneeded.

## Optional instrumental beds

```sh
pnpm run audio:bed paralaje --variant drive --bars 32 --out pulse.wav
pnpm run audio:bed mecanismo --variant motif --out explanation.wav
pnpm run audio:bed orbita --variant air --out space.wav
```

These are optional, deterministic synthesized arrangements for filler. Paralaje uses 125 BPM, Mecanismo 108 and Orbita 84. Air uses sustained harmony and bass, motif adds a pitched pattern and drive adds rhythmic accents. Use the same theme and bar count for aligned alternatives. Crossfade between them instead of summing duplicate layers. Render 4 to 128 bars. Start with the lightest arrangement under dense narration, open up on demonstrations and reserve brief dips for questions or a reveal. Choose them explicitly. They never replace a project's preferred music automatically.
