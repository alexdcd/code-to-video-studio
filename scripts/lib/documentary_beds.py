"""Optional synthesized underscore. No recordings or model downloads."""
import argparse
import wave
from pathlib import Path

import sound_direction as direction

try:
    import numpy as np
except ModuleNotFoundError as exc:
    raise SystemExit("Install NumPy in your audio environment. See docs/voice-balance.md") from exc

RATE = 44100
# BPM, bass + voicings, offbeat positions (beats, chord index)
SCORES = {
    "paralaje": (125, [(38,57,60,64,65),(34,53,57,60,62),(41,57,60,64,67),(36,55,58,62,64)],
                 [(0,0),(.75,2),(1.5,1),(2.75,3),(3.5,2)]),
    "mecanismo": (108, [(36,55,59,62,64),(40,55,59,62,67),(33,52,55,60,64),(41,53,57,60,67)],
                  [(0,1),(.5,2),(1.5,3),(2,0),(3,2),(3.5,1)]),
    "orbita": (84, [(43,59,62,66,69),(38,57,62,64,66),(40,55,59,62,66),(36,55,59,62,64)],
               [(0,0),(1.5,2),(2.5,3)]),
}


def compose(name, bars, variant, opening=None, tempo=None):
    bpm, chords, pattern = SCORES[name]
    if tempo is not None:
        bpm = direction.number(tempo, "bpm")
        if not 40 <= bpm <= 220:
            raise ValueError("Choose 40–220 BPM")
    beat = 60 / bpm
    bar = 4 * beat
    size = round(bars * bar * RATE)
    audio = np.zeros((size, 2), np.float32)

    def note(at, midi, duration, level, pan, attack, decay, color=0):
        start = round(at * RATE)
        if start >= size:
            return
        t = np.arange(min(round(duration * RATE), size-start)) / RATE
        phase = 2*np.pi*440*2**((midi-69)/12)*t
        y = np.sin(phase + color*np.sin(phase*2.01)*np.exp(-9*t))
        y += .19*np.sin(phase*2.002) + .25*np.sin(phase*.998)
        y *= np.minimum(1,t/attack)*np.exp(-t/decay)*np.clip((duration-t)/.09,0,1)
        audio[start:start+len(t)] += (level*y[:,None])*np.sqrt([1-pan,1+pan])

    for j in range(bars):
        at = j*bar
        bass,*notes = chords[(j//2)%4 if j < bars-2 else 0]
        if j%2 == 0:
            for i, pitch in enumerate(notes):
                note(at,pitch,2.3*bar,.043,(i-1.5)*.4,.48,2*bar)
        note(at,bass,bar,.125,0,.026,bar*.56)
        if j < 2 and opening == "texture":
            continue
        if (variant == "air" and not (j < 2 and opening == "arpeggio")) or j >= bars-2:
            continue
        for h,(q,i) in enumerate(pattern):
            if (j%8 < 2 and h%2) or (j%4 == 3 and q >= 2):
                continue
            pitch = notes[(i+j%2)%4]
            decay = {"paralaje":.19,"mecanismo":.115,"orbita":.62}[name]
            for delay,gain,side in [(0,1,1),(.75,.18,-1)]:
                note(at+(q+delay)*beat,pitch,decay*5,.079*gain,side*(-1)**h*.33,
                     .008,decay,1.35 if name=="mecanismo" else .45)
        if variant == "drive" and 2 <= j%8 <= 6:
            for q in (0,1.5,3):
                note(at+q*beat,bass+12,.28,.085,0,.005,.085,1.1)
    if opening == "action":
        start = round(bar * RATE)
        audio[:start] = 0
        audio[start:start+RATE//5] *= np.linspace(0,1,RATE//5)[:,None]
    n = min(size//2, RATE)
    audio[-n:] *= np.linspace(1,0,n)[:,None]
    return audio


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("theme", choices=SCORES)
    parser.add_argument("--variant", choices=("air","motif","drive"), default="motif")
    parser.add_argument("--bars", type=int, default=32)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--project", type=Path, help="Use the project music plan and optional word timing")
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--opening", choices=direction.OPENINGS)
    parser.add_argument("--bpm", type=float)
    args = parser.parse_args()
    if not 4 <= args.bars <= 128 or args.out.suffix.lower() != ".wav":
        parser.error("Choose 4–128 bars and a new .wav path")
    root = args.project or Path.cwd()
    plan = direction.load_plan(root, args.plan) if args.project or args.plan else {}
    if args.opening:
        plan["opening"] = args.opening
    tempo = args.bpm if args.bpm is not None else plan.get("bpm")
    audio = compose(args.theme, args.bars, args.variant, direction.opening(plan), tempo)
    spans = direction.breaks(plan, root, len(audio)/RATE)
    audio = direction.apply_breaks(audio, RATE, spans)
    with args.out.open("xb") as file, wave.open(file,"wb") as stream:
        stream.setparams((2,2,RATE,0,"NONE","not compressed"))
        stream.writeframes((np.clip(audio,-1,1)*32767).astype("<i2").tobytes())


if __name__ == "__main__":
    main()
