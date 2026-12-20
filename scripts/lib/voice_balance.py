"""Audit local narration and music clips, optionally print a new ducked music bus."""
import argparse
import json
import math
import subprocess
from html.parser import HTMLParser
from pathlib import Path

import sound_direction as direction

try:
    import numpy as np
except ModuleNotFoundError as exc:
    raise SystemExit("Install NumPy in your audio environment. See docs/voice-balance.md") from exc

SR = 48000
BLOCK = SR // 2


class Tracks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.clips = []

    def handle_starttag(self, tag, attrs):
        if tag != "audio":
            return
        a = dict(attrs)
        role = a.get("data-role") or a.get("id") or ""
        role = role.lower().split("-")[0]
        if role in ("voz", "voice", "narracion", "narration", "voiceover"):
            self.clips.append(("voice", a))
        elif role in ("music", "musica", "bgm"):
            self.clips.append(("music", a))
        elif role in ("efectos", "effects", "sfx"):
            self.clips.append(("effects", a))


def number(attrs, key, default=0):
    value = float(attrs.get(key, default))
    if not math.isfinite(value) or value < 0:
        raise ValueError(f"Invalid {key}")
    return value


def bus(root, clips, role):
    result = np.zeros((0, 2), dtype=np.float32)
    for kind, a in clips:
        if kind != role:
            continue
        path = (root / a["src"]).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError(f"Expected local project audio: {path}")
        if "loop" in a or a.get("data-loop") == "true" or a.get("data-playback-rate","1") != "1":
            raise ValueError(f"Flatten looping or retimed clips first: {path}")
        cmd = ["ffmpeg", "-v", "error", "-nostdin", "-protocol_whitelist", "file",
               "-ss", str(number(a, "data-media-start")), "-i", str(path)]
        if "data-duration" in a:
            cmd += ["-t", str(number(a, "data-duration"))]
        channels = int(subprocess.check_output([
            "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
            "-show_entries", "stream=channels", "-of", "csv=p=0", str(path)]))
        if channels == 1:
            cmd += ["-af", "pan=stereo|c0=c0|c1=c0"]
        data = subprocess.check_output(cmd + ["-map", "0:a:0", "-vn", "-ar", str(SR), "-ac", "2", "-f", "f32le", "-"])
        x = np.frombuffer(data, "<f4").reshape(-1, 2) * number(a, "data-volume", 1)
        if "muted" in a or not len(x):
            continue
        for key, view in (("data-fade-in", x), ("data-fade-out", x[::-1])):
            n = min(len(x), round(SR * number(a, key)))
            if n:
                view[:n] *= np.linspace(0, 1, n)[:, None]
        start = round(SR * number(a, "data-start"))
        end = start + len(x)
        if end > len(result):
            result.resize((end, 2), refcheck=False)
        result[start:end] += x
    if not len(result):
        raise ValueError(f"Missing {role} clips")
    return result


def levels(x, rate=SR):
    block = rate // 2
    power = np.mean(x*x, axis=1)
    starts = np.arange(0, len(x), block)
    return 10*np.log10(1e-12 + np.add.reduceat(power, starts)/np.minimum(block, len(x)-starts))


def analyze(voice, music, target=12, voice_rate=SR, cues=()):
    # Exclude only protected samples from both sides of the comparison. A loud
    # hit must not trigger the release envelope on the following syllable.
    heroes = [c for c in cues if c["role"] == "hero"]
    if heroes:
        voice, music = voice.copy(), music.copy()
        for cue in heroes:
            for x, rate in ((voice, voice_rate), (music, SR)):
                x[round(cue["start"]*rate):round(cue["end"]*rate)] = 0
    v, m = levels(voice, voice_rate), levels(music)
    n = min(len(v), len(m))
    # Relative speech gate keeps quiet narrators eligible. Ignore room tone.
    gate = max(-50, min(-30, np.percentile(v[v > -60], 95)-14 if (v > -60).any() else -50))
    active = (v[:n] > gate) & (m[:n] > -60)
    margin = v[:n] - m[:n]
    cuts = np.zeros(len(m))
    targets = np.full(n, float(target))
    # Extra margin for ambience only when no other marked action shares the block.
    for cue in sorted(cues, key=lambda c: c["role"] != "ambient"):
        targets[int(cue["start"]*2):math.ceil(cue["end"]*2)] = target + (3 if cue["role"] == "ambient" else 0)
    cuts[:n] = np.where(active, np.clip(targets-margin, 0, 12), 0)
    # Hold through short gaps, then recover by at most 4 dB per half second.
    for i in range(1, len(cuts)):
        cuts[i] = max(cuts[i], cuts[i-1]-4)
    bad = np.flatnonzero(active & (margin < targets-3))
    regions = []
    for group in np.split(bad, np.where(np.diff(bad)>1)[0]+1):
        if group.size:
            regions.append(dict(start=float(group[0]/2), end=min(float((group[-1]+1)/2),
                len(voice)/voice_rate, len(music)/SR), minimum_db=round(float(margin[group].min()),1)))
    stats = dict(target_db=target, windows=int(active.sum()), regions=regions,
                 median_db=round(float(np.median(margin[active])),1) if active.any() else None)
    return stats, cuts


def duck(music, cuts, cues=()):
    out = music.copy()
    # Linear dB ramps end at louder entries and begin after speech subsides.
    for i, cut in enumerate(cuts):
        chunk = out[i*BLOCK:(i+1)*BLOCK]
        gain = np.full(len(chunk), cut)
        if i and cuts[i-1] > cut:
            n = min(len(chunk), int(.36*SR))
            gain[:n] = np.linspace(cuts[i-1], cut, n)
        if i+1 < len(cuts) and cuts[i+1] > cut:
            n = int(.10*SR)
            gain[-n:] = np.linspace(cut, cuts[i+1], n)
        chunk *= (10**(-gain/20))[:,None]
    # Foreground transients and tails keep the exact original samples, even
    # where a background cut overlaps. Blend at the edges to avoid clicks.
    for cue in cues:
        if cue["role"] != "hero":
            continue
        a, b = round(cue["start"]*SR), round(cue["end"]*SR)
        fade = round(.04*SR)
        i, j = max(0, a-fade), min(len(out), b+fade)
        mix = np.interp(np.arange(i,j), [a-fade,a,b,b+fade], [0,1,1,0])[:,None]
        out[i:j] = out[i:j]*(1-mix) + music[i:j]*mix
    return out


def project(folder, role="music"):
    root = Path(folder).resolve()
    tracks = Tracks()
    tracks.feed((root/"index.html").read_text(encoding="utf-8"))
    return bus(root, tracks.clips, "voice"), bus(root, tracks.clips, role)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project")
    parser.add_argument("--bus", choices=["music", "effects"], default="music")
    parser.add_argument("--target", type=float)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--plan", type=Path, help="Override the project's music plan")
    parser.add_argument("--breaks", action="store_true", help="Apply music_breaks to an undirected music track")
    args = parser.parse_args()
    if args.target is None:
        args.target = 12 if args.bus == "music" else 9
    if not 6 <= args.target <= 24:
        parser.error("--target must be between 6 and 24 dB")
    voice, music = project(args.project, args.bus)
    if args.breaks and args.bus != "music":
        parser.error("--breaks applies only to music")
    plan = direction.load_plan(args.project, args.plan)
    cues = direction.cues(plan, args.project) if args.bus == "effects" else []
    spans = direction.breaks(plan, args.project, len(music)/SR) if args.breaks else []
    stats, cuts = analyze(voice, music, args.target, cues=cues)
    if cues:
        stats["cues"] = direction.describe(args.project, cues)
    if spans:
        stats["music_breaks"] = spans
    stats["bus"] = args.bus
    if args.out:
        if args.out.suffix.lower() != ".wav":
            parser.error("--out requires a new WAV path")
        if not stats["windows"] and not cues and not spans:
            parser.error("No active voice/music overlap")
        output = direction.apply_breaks(duck(music, cuts, cues), SR, spans)
        peak = float(np.max(np.abs(output)))
        if peak > .98:
            stats["safety_gain"] = .98/peak
            output *= .98/peak
        subprocess.run(["ffmpeg","-v","error","-nostdin","-n","-f","f32le","-ar",str(SR),
                        "-ac","2","-i","-","-c:a","pcm_s24le",str(args.out.resolve())],
                       input=output.astype("<f4", copy=False).tobytes(),check=True)
        stats["after"] = analyze(voice, output, args.target, cues=cues)[0]
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
