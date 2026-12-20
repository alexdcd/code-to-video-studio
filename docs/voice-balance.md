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

## Optional instrumental beds

```sh
pnpm run audio:bed paralaje --variant drive --bars 32 --out pulse.wav
pnpm run audio:bed mecanismo --variant motif --out explanation.wav
pnpm run audio:bed orbita --variant air --out space.wav
```

These are optional, deterministic synthesized arrangements for filler. Paralaje uses 125 BPM, Mecanismo 108 and Orbita 84. Air uses sustained harmony and bass, motif adds a pitched pattern and drive adds rhythmic accents. Use the same theme and bar count for aligned alternatives. Crossfade between them instead of summing duplicate layers. Render 4 to 128 bars. Start with the lightest arrangement under dense narration, open up on demonstrations and reserve brief dips for questions or a reveal. Choose them explicitly. They never replace a project's preferred music automatically.
