"""Find visible changes that carry no sound effect: bursts, flashes, hits and cuts that the action sheet missed.

python3 scripts/lib/visual_events.py VIDEO [--effects STEM.wav | --events SELECTION.json] [--frames DIR] [--json OUT]

The video is read at 64 px wide, a few frames at a time, so long renders stay cheap. Each frame is split into 8 px
cells; a visual event starts where the share of changing pixels in some cell rises well above that cell's running
median, so a local burst still shows over particles that move everywhere. A sound covers an event when its peak lands
between 150 ms before the change starts and 400 ms after, the reaction window of a cut or an entrance. Silent events are listed strongest first, with an optional
thumbnail each, so the action sheet can name what happens there (or decide it needs no sound).
"""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

WIDTH = 64           # analysis width in pixels
CHANGE = 8 / 255     # a pixel counts as changed above this step
CELL = 8             # cell size in analysis pixels
CUT = .12            # mean absolute change of a full cut
LEAD, REACT = .15, .4  # a sound peak this early before a change or this late after its start still covers it
QUIET = -45.         # dBFS floor for effect onsets


def probe(video):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height,avg_frame_rate", "-of", "json", str(video)],
                         capture_output=True, text=True, check=True)
    s = json.loads(out.stdout)["streams"][0]
    num, den = s["avg_frame_rate"].split("/")
    return s["width"], s["height"], float(num) / float(den)


def motion(video, width=WIDTH, chunk=240):
    """Per-frame share of changed pixels and mean absolute change, decoded in chunks."""
    w, h, fps = probe(video)
    hh = max(2, round(h * width / w / 2) * 2)
    proc = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(video), "-vf",
                             f"scale={width}:{hh}:flags=area,format=gray", "-f", "rawvideo", "-"],
                            stdout=subprocess.PIPE)
    size, prev, share, mean = width * hh, None, [], []
    rows, cols = hh // CELL, width // CELL
    while True:
        raw = proc.stdout.read(size * chunk)
        if not raw:
            break
        frames = np.frombuffer(raw[:len(raw) // size * size], np.uint8).reshape(-1, hh, width).astype(np.float32) / 255
        if prev is not None:
            frames = np.concatenate([prev[None], frames])
        step = np.abs(np.diff(frames, axis=0))
        cells = (step[:, :rows * CELL, :cols * CELL] > CHANGE).reshape(-1, rows, CELL, cols, CELL).mean(axis=(2, 4))
        share.extend(cells.reshape(len(cells), -1))
        mean.extend(step.mean(axis=(1, 2)))
        prev = frames[-1]
    if proc.wait():
        raise RuntimeError(f"ffmpeg could not read {video}")
    return np.array(share).reshape(len(share), -1), np.array(mean), fps, (rows, cols)


def visual_onsets(share, mean, fps, grid=(1, 1), min_gap=.3, rise=.5):
    """Start, peak, end, strength and place of each burst of new change.

    Each cell's change is compared with its own running median over 2 s; the score of a frame is the mean of what
    rises above it, so a burst in one area counts while constant particle drift does not.
    """
    if len(share) < 3:
        return [], np.zeros(len(share)), 0.
    share = share.reshape(len(share), -1)
    k = max(3, int(fps * 2)) | 1
    pad = np.pad(share, ((k // 2, k // 2), (0, 0)), mode="edge")
    rise_above = np.clip(share - np.median(np.lib.stride_tricks.sliding_window_view(pad, k, axis=0), axis=2), 0, None)
    score = rise_above.mean(axis=1)
    middle = np.median(score)
    threshold = max(.03, middle + 3.5 * np.median(np.abs(score - middle)) * 1.4826)
    peaks = [i for i in range(1, len(score) - 1)
             if score[i] > threshold and score[i] >= score[i - 1] and score[i] > score[i + 1]]
    kept = []
    for i in sorted(peaks, key=lambda i: -score[i]):
        if all(abs(i - j) / fps >= min_gap for j in kept):
            kept.append(i)
    rows, cols = grid
    ys, xs = np.divmod(np.arange(rows * cols), cols)
    events, before = [], -1
    for i in sorted(kept):
        j = i  # walk back to where this burst began, never past the previous peak
        while j - 1 > before and score[j - 1] > rise * score[i] and (i - j) / fps < 1:
            j -= 1
        before = i
        last = i
        while last + 1 < len(score) and score[last + 1] > threshold and (last - i) / fps < 4:
            last += 1
        w = rise_above[i] / max(rise_above[i].sum(), 1e-9)
        events.append(dict(time=round((j + 1) / fps, 3), peak_time=round((i + 1) / fps, 3),
                           end=round((last + 1) / fps, 3), strength=round(float(score[i]), 4),
                           kind="cut" if mean[i] > CUT else "burst" if (last - j) / fps >= .4 else "motion",
                           x=round(float((w * (xs + .5)).sum() / cols), 2), y=round(float((w * (ys + .5)).sum() / rows), 2)))
    return events, score, float(middle)


def sound_onsets(audio, block=.01):
    """Times where the effects stem jumps at least 12 dB above its level 150 ms before."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(audio), "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32)
    n = int(48000 * block)
    env = 20 * np.log10(np.sqrt((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(axis=1)) + 1e-9)
    back, found = 15, []
    for i in range(back, len(env)):
        if env[i] > QUIET and env[i] - env[i - back:i].min() >= 12 and (not found or i * block - found[-1] > .15):
            found.append(round(i * block, 3))
    return found


def event_times(path):
    """Peaks of placed effects from a selection or layers plan."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    events = data.get("layers", data).get("events", [])
    return sorted(float(e.get("peak_time", e.get("time"))) for e in events if e.get("kind", "audio") != "music")


def audit(visual, sounds):
    """Visual events with no sound peak from LEAD before their start to REACT after it, strongest first.

    The reverse check (a sound over a still picture) is left out on purpose: thin strokes, highlights and small
    text change too few pixels to register, so it would flag correct sounds.
    """
    silent = [e for e in visual if not any(e["time"] - LEAD <= s <= e["time"] + REACT for s in sounds)]
    return dict(visual=len(visual), sounds=len(sounds), silent=sorted(silent, key=lambda e: -e["strength"]))


def thumbnails(video, events, folder, width=360):
    folder.mkdir(parents=True, exist_ok=True)
    for e in events:
        path = folder / f"silencio-{e['peak_time']:07.3f}.jpg"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(e["peak_time"]), "-i", str(video), "-frames:v", "1",
                        "-vf", f"scale={width}:-2", "-q:v", "4", str(path)], check=True)
        e["frame"] = str(path)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("video")
    group = p.add_mutually_exclusive_group()
    group.add_argument("--effects", help="Effects stem (WAV/OGG) to read sound onsets from")
    group.add_argument("--events", help="Selection or layers JSON with placed effects")
    p.add_argument("--top", type=int, default=12, help="Silent events to list and capture (default 12)")
    p.add_argument("--frames", help="Folder for a thumbnail of each listed silent event")
    p.add_argument("--json", help="Write the full report here")
    args = p.parse_args(argv)
    for path in (args.video, args.effects, args.events):
        if path and not Path(path).is_file():
            p.error(f"not found: {path}")
    share, mean, fps, grid = motion(args.video)
    visual = visual_onsets(share, mean, fps, grid)[0]
    sounds = sound_onsets(args.effects) if args.effects else event_times(args.events) if args.events else []
    report = audit(visual, sounds)
    top = report["silent"][:max(0, args.top)]
    if args.frames:
        thumbnails(args.video, top, Path(args.frames))
    print(f"{report['visual']} visual events, {report['sounds']} sounds, {len(report['silent'])} without sound")
    for e in sorted(top, key=lambda e: e["time"]):
        print(f"  {e['time']:7.2f}–{e['end']:.2f} s  peak {e['peak_time']:7.2f}  strength {e['strength']:.3f}  "
              f"{e['kind']:6} at x {e['x']:.2f} y {e['y']:.2f}"
              + (f"  {e['frame']}" if "frame" in e else ""))
    if args.json:
        Path(args.json).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
