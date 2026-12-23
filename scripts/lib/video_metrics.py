#!/usr/bin/env python3
"""Shared FFmpeg measurements for render QA and reference analysis."""
from __future__ import annotations

import json
import re
import subprocess
from fractions import Fraction
from pathlib import Path
from statistics import mean, median

SAMPLE_FPS = 10


def run_ffmpeg(args: list[str], timeout: int = 300) -> str:
    # -nostdin: ffmpeg would otherwise read the caller's terminal or the rest of a shell loop.
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-nostdin", *args],
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    return result.stderr


def probe_video(path: str | Path) -> dict:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)],
        capture_output=True,
        text=True,
        check=True,
    )
    data = json.loads(result.stdout)
    streams = data.get("streams", [])
    # An embedded cover image is also a "video" stream, but there is nothing to watch.
    video = next((
        stream for stream in streams
        if stream.get("codec_type") == "video" and not stream.get("disposition", {}).get("attached_pic")
    ), {})
    audio = next((stream for stream in streams if stream.get("codec_type") == "audio"), None)
    rate = video.get("avg_frame_rate") or video.get("r_frame_rate") or "0/1"
    try:
        fps = float(Fraction(rate))
    except (ValueError, ZeroDivisionError):
        fps = None
    duration = data.get("format", {}).get("duration")
    return {
        "durationSeconds": round(float(duration), 6) if duration else None,
        "width": video.get("width"),
        "height": video.get("height"),
        "frameRate": round(fps, 6) if fps else None,
        "videoCodec": video.get("codec_name"),
        "pixelFormat": video.get("pix_fmt"),
        "audio": None if audio is None else {
            "codec": audio.get("codec_name"),
            "sampleRate": int(audio["sample_rate"]) if audio.get("sample_rate") else None,
            "channels": audio.get("channels"),
            "channelLayout": audio.get("channel_layout"),
        },
    }


def intervals(times: list[float], step: float, minimum: float) -> list[tuple[float, float]]:
    """Group adjacent sampled times and discard intervals shorter than minimum."""
    groups: list[tuple[float, float]] = []
    start = previous = None
    for current in times:
        if start is None:
            start = previous = current
        elif current - previous <= step * 1.01:
            previous = current
        else:
            groups.append((start, previous))
            start = previous = current
    if start is not None:
        groups.append((start, previous))
    return [(a, b + step) for a, b in groups if b + step - a >= minimum - 1e-9]


MOTION_FILTER = (
    f"fps={SAMPLE_FPS},scale=320:-1,format=gray,tblend=all_mode=difference,"
    "signalstats,metadata=print:key=lavfi.signalstats.YAVG"
)


def _scene_filter(floor: float) -> str:
    # The filter scores every frame against the previous one, so one pass serves every threshold above the floor.
    return f"select='gt(scene,{floor})',metadata=print:key=lavfi.scene_score"


def _split_pass(path: str | Path, *filters: str) -> str:
    """Decode the video once and run several independent filter chains on it."""
    labels = "".join(f"[in{index}]" for index in range(len(filters)))
    graph = [f"[0:v:0]split={len(filters)}{labels}"]
    outputs: list[str] = []
    for index, chain in enumerate(filters):
        graph.append(f"[in{index}]{chain}[out{index}]")
        outputs += ["-map", f"[out{index}]", "-f", "null", "-"]
    return run_ffmpeg(["-i", str(path), "-filter_complex", ";".join(graph), *outputs])


def _tagged_values(output: str, key: str) -> list[tuple[float, float]]:
    """Read (pts_time, value) pairs printed by FFmpeg's metadata filter."""
    # Each filter instance prints its own time line first; parallel chains may interleave.
    times: dict[str, float] = {}
    samples: list[tuple[float, float]] = []
    for line in output.splitlines():
        instance, _, text = line.partition("] ")
        if "pts_time:" in text:
            match = re.search(r"pts_time:([0-9]+(?:\.[0-9]+)?)", text)
            if match:
                times[instance] = float(match.group(1))
        elif text.startswith(f"{key}=") and instance in times:
            samples.append((times[instance], float(text.split("=", 1)[1])))
    return samples


def _cuts_above(scores: list[tuple[float, float]], threshold: float) -> list[float]:
    return sorted({timestamp for timestamp, score in scores if score > threshold and timestamp > 1e-6})


def still_and_black_spans(
    path: str | Path, threshold: float
) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
    """Nearly frozen spans (luma change below threshold at 10 fps) and black spans, from one decode."""
    output = _split_pass(path, MOTION_FILTER, "blackdetect=d=0.1:pix_th=0.10")
    step = 1 / SAMPLE_FPS
    values = [value for _timestamp, value in _tagged_values(output, "lavfi.signalstats.YAVG")]
    still = [index * step for index, value in enumerate(values) if index > 0 and value < threshold]
    black = [
        (float(start), float(end))
        for start, end in re.findall(r"black_start:([0-9.]+) black_end:([0-9.]+)", output)
    ]
    return intervals(still, step, 2 * step), black


def _audio_pass(path: str | Path) -> tuple[dict, list[tuple[float, float, float]], list[tuple[float, float]]]:
    """Loudness summary, (time, momentary, short-term) samples and silences, from one decode."""
    graph = (
        "[0:a:0]asplit=2[loudness][silence];[loudness]ebur128=peak=true[a];"
        "[silence]silencedetect=noise=-50dB:d=0.5[b]"
    )
    output = run_ffmpeg([
        "-i", str(path), "-filter_complex", graph, "-map", "[a]", "-f", "null", "-", "-map", "[b]", "-f", "null", "-",
    ])
    summary = output[output.rfind("Summary:"):]

    def number(pattern: str) -> float | None:
        match = re.search(pattern, summary)
        return float(match.group(1)) if match else None

    levels = {
        "integratedLufs": number(r"I:\s+(-?[0-9.]+) LUFS"),
        "loudnessRangeLu": number(r"LRA:\s+([0-9.]+) LU"),
        "truePeakDbfs": number(r"Peak:\s+(-?[0-9.]+) dBFS"),
    }
    samples = [
        (float(timestamp), float(momentary), float(short))
        for timestamp, momentary, short in re.findall(
            r"t:\s*([0-9.]+).*?\bM:\s*(-?[0-9.]+)\s+S:\s*(-?[0-9.]+)", output
        )
    ]
    silences = [
        (float(start), float(end))
        for start, end in re.findall(r"silence_start: ([0-9.]+).*?silence_end: ([0-9.]+)", output, re.S)
    ]
    return levels, samples, silences


def audio_measurements(path: str | Path) -> dict:
    levels, samples, silences = _audio_pass(path)
    per_second: dict[int, list[float]] = {}
    for timestamp, momentary, _short in samples:
        if momentary > -70:
            per_second.setdefault(int(timestamp), []).append(momentary)
    onsets: list[float] = []
    previous = None
    for timestamp, momentary, _short in samples:
        if previous is not None and momentary > -45 and momentary - previous >= 4.0:
            if not onsets or timestamp - onsets[-1] >= 0.25:
                onsets.append(round(timestamp, 3))
        previous = momentary
    return {
        **levels,
        "loudnessBySecond": {str(second): round(mean(values), 3) for second, values in sorted(per_second.items())},
        "silences": [{"startSeconds": start, "endSeconds": end} for start, end in silences],
        "energyOnsetsSeconds": onsets,
        "onsetMethod": "ebur128 momentary rise of at least 4 LU, separated by 250 ms",
    }


def qa_audio(path: str | Path) -> dict:
    """The same pass for QA, with the last short-term value of each second instead of the momentary mean."""
    levels, samples, silences = _audio_pass(path)
    return {
        **levels,
        "shortTermBySecond": {int(timestamp): short for timestamp, _momentary, short in samples if short > -70},
        "silences": silences,
    }


def cut_events(path: str | Path, threshold: float) -> list[float]:
    """Read FFmpeg's deterministic scene score and return candidate cut times."""
    output = run_ffmpeg(["-i", str(path), "-vf", _scene_filter(threshold), "-an", "-f", "null", "-"])
    return _cuts_above(_tagged_values(output, "lavfi.scene_score"), threshold)


def merge_adjacent_cut_events(times: list[float], frame_rate: float) -> list[float]:
    """Merge detector events on consecutive frames into one (a flash can report entering and leaving).

    Cuts closer than that are real shots: a fast montage has shots of two to four frames, so no
    longer window is applied. The gap is judged in frames because a fixed number of seconds means
    a different thing at 25 and at 60 fps.
    """
    if frame_rate <= 0:
        raise ValueError("frame_rate must be positive")
    merged: list[float] = []
    for timestamp in times:
        if not merged or (timestamp - merged[-1]) * frame_rate >= 1.5:
            merged.append(timestamp)
    return merged


def motion_samples(path: str | Path) -> list[tuple[float, float]]:
    output = run_ffmpeg(["-i", str(path), "-vf", MOTION_FILTER, "-an", "-f", "null", "-"])
    return _tagged_values(output, "lavfi.signalstats.YAVG")


def average_motion(samples: list[tuple[float, float]], start: float, end: float) -> float | None:
    values = [value for timestamp, value in samples if start <= timestamp < end]
    return round(mean(values), 4) if values else None


def cut_profile(
    duration: float,
    events: list[float],
    motion: list[tuple[float, float]],
) -> dict:
    boundaries = [0.0, *events, duration]
    shots = []
    for start, end in zip(boundaries, boundaries[1:]):
        if end <= start:
            continue
        shots.append({
            "startSeconds": round(start, 3),
            "endSeconds": round(end, 3),
            "durationSeconds": round(end - start, 3),
            "motionEnergy": average_motion(motion, start, end),
        })

    quarter_length = duration / 4 if duration else 0
    quarter_counts = []
    for quarter in range(4):
        start = quarter * quarter_length
        end = duration if quarter == 3 else (quarter + 1) * quarter_length
        count = sum(1 for event in events if start <= event < end)
        per_minute = count * 60 / (end - start) if end > start else 0
        quarter_counts.append(round(per_minute, 3))
    motion_quarters = [
        average_motion(motion, quarter * quarter_length, duration if quarter == 3 else (quarter + 1) * quarter_length)
        for quarter in range(4)
    ]
    shot_lengths = [shot["durationSeconds"] for shot in shots]
    return {
        "cutCount": len(events),
        "cutsPerMinute": round(len(events) * 60 / duration, 3) if duration else 0,
        "cutsPerMinuteByQuarter": quarter_counts,
        "meanShotSeconds": round(mean(shot_lengths), 3) if shot_lengths else None,
        "medianShotSeconds": round(median(shot_lengths), 3) if shot_lengths else None,
        "motionEnergyByQuarter": motion_quarters,
        "shots": shots,
    }


def analyze_video(path: str | Path, thresholds: tuple[float, ...] = (0.30, 0.15, 0.08)) -> dict:
    probe = probe_video(path)
    duration = float(probe.get("durationSeconds") or 0)
    measured = _split_pass(path, MOTION_FILTER, _scene_filter(min(thresholds)))
    motion = _tagged_values(measured, "lavfi.signalstats.YAVG")
    scores = _tagged_values(measured, "lavfi.scene_score")
    frame_rate = float(probe.get("frameRate") or 25.0)
    cuts = {}
    cut_events_by_threshold = {}
    for threshold in thresholds:
        events = merge_adjacent_cut_events(_cuts_above(scores, threshold), frame_rate)
        cut_events_by_threshold[f"{threshold:.2f}"] = events
        cuts[f"{threshold:.2f}"] = cut_profile(duration, events, motion)

    motion_by_second: dict[int, list[float]] = {}
    for timestamp, value in motion:
        motion_by_second.setdefault(int(timestamp), []).append(value)
    seconds = {
        str(second): round(sum(values) / len(values), 4)
        for second, values in sorted(motion_by_second.items())
    }
    audio = audio_measurements(path) if probe["audio"] is not None else None
    if audio is not None:
        selected_cuts = cut_events_by_threshold.get("0.15", [])
        onsets = audio["energyOnsetsSeconds"]
        near = sum(
            1 for cut in selected_cuts
            if any(abs(cut - onset) <= 0.08 for onset in onsets)
        )
        audio["cutOnsetAlignment"] = {
            "thresholdSeconds": 0.08,
            "matchingCuts": near,
            "totalCuts": len(selected_cuts),
            "share": round(near / len(selected_cuts), 4) if selected_cuts else None,
        }

    return {
        "schemaVersion": 2,
        "probe": probe,
        "cuts": {
            "burstMergeFrames": 1,
            "thresholds": cuts,
            "calibratedDefault": 0.15,
        },
        "motion": {
            "sampleFramesPerSecond": SAMPLE_FPS,
            "energyBySecond": seconds,
        },
        "audio": audio,
        "speech": {"status": "unknown" if probe["audio"] is not None else "not_present"},
    }
