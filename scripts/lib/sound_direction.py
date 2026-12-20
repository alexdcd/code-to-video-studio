"""Shared timing and mix decisions. Read JSON only, never execute a project's JS."""
import json
import math
from pathlib import Path

ROLES = ("hero", "narrative", "ambient")
OPENINGS = ("auto", "arpeggio", "texture", "action")


def number(x, name):
    if type(x) not in (int, float) or not math.isfinite(x):
        raise ValueError(f"{name} must be a finite number")
    return x


def read(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Expected a JSON object in {path}")
    return data


def load_plan(root, override=None):
    path = Path(root) / "musica/music-plan.json"
    if override is not None:
        return read(override)
    return read(path) if path.is_file() else {}


def lines(root):
    path = Path(root) / "assets/audio/voz.js"
    if not path.is_file():
        return []
    raw = path.read_text(encoding="utf-8").strip().rstrip(";")
    if raw.startswith("window.VOZ"):
        raw = raw.partition("=")[2]
    try:
        return json.loads(raw)["lineas"]
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError("Expected window.VOZ = JSON with lineas in voz.js") from exc


def anchor(value, plan, root):
    if not isinstance(value, dict):
        return number(value, "time")
    end = value.get("edge", "start")
    if end not in ("start", "end") or ("line" in value) == ("section" in value):
        raise ValueError("Choose line or section, and edge start or end")
    key = "line" if "line" in value else "section"
    items = lines(root) if key == "line" else plan.get("sections", [])
    matches = [item for item in items if item.get("id") == value[key]]
    if len(matches) != 1:
        raise ValueError(f"Missing or ambiguous {key} {value[key]}")
    item = matches[0]
    if key == "section":
        if "word" in value:
            raise ValueError("word needs a line")
        pos = item.get(end)
    elif "word" in value:
        index = value["word"]
        words = item.get("palabras", [])
        if type(index) is not int or not 0 <= index < len(words):
            raise ValueError("Invalid zero-based word index")
        pos = words[index].get("i" if end == "start" else "f")
    else:
        pos = item.get("inicio" if end == "start" else "fin")
    return number(pos, "anchor") + number(value.get("offset", 0), "offset")


def opening(plan):
    choice = plan.get("opening")
    if choice is None:
        return None  # preserve legacy renders
    if choice not in OPENINGS:
        raise ValueError(f"opening must be one of {OPENINGS}")
    if choice != "auto":
        return choice
    first = (plan.get("sections") or [{}])[0]
    intent = f"{first.get('function', '')} {first.get('id', '')}".casefold()
    if any(w in intent for w in ("pregunta", "duda", "veredicto", "question", "misterio")):
        return "texture"
    if any(w in intent for w in ("demo", "objeto", "tecla", "acción", "action", "keyboard", "typing")):
        return "action"
    return "arpeggio"


def breaks(plan, root, duration):
    result = []
    items = plan.get("music_breaks", [])
    if not isinstance(items, list):
        raise ValueError("music_breaks must be a list")
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Invalid music break")
        a, b = [anchor(item.get(k), plan, root) for k in ("start", "end")]
        fall = number(item.get("fade_out", .12), "fade_out")
        rise = number(item.get("fade_in", .32), "fade_in")
        drop = number(item.get("drop_db", 18), "drop_db")
        if not (0 <= a < b <= duration and min(fall, rise) > 0 and 0 < drop <= 96):
            raise ValueError("Invalid music break bounds, fades or depth (0–96 dB)")
        result.append(dict(start=a, end=b, fade_out=fall, fade_in=rise, drop_db=drop))
    return result


def apply_breaks(audio, rate, spans):
    """Apply once to the music stem after levelling. Overlaps use the deeper dip."""
    if not spans:
        return audio
    import numpy as np
    gain = np.ones(len(audio), np.float32)
    for span in spans:
        a, b = span["start"], span["end"]
        left, right = a - span["fade_out"], b + span["fade_in"]
        i, j = max(0, math.floor(left * rate)), min(len(audio), math.ceil(right * rate))
        depth = 0 if span["drop_db"] == 96 else 10 ** (-span["drop_db"] / 20)
        curve = np.interp(np.arange(i, j) / rate, [left, a, b, right], [1, depth, depth, 1])
        np.minimum(gain[i:j], curve, out=gain[i:j])
    return audio * gain[:, None]


def cues(plan, root):
    """Use actual rendered lengths if available. Ignore unmarked and musical layers."""
    events = (plan.get("layers") or {}).get("events", [])
    hits = plan.get("hits", [])
    if not any("role" in e for e in [*events, *hits]):
        return []
    log = Path(root) / "assets/audio/capas.json"
    rendered = {e["id"]: e for e in read(log)["events"]} if log.is_file() else {}
    result = []
    for event in [*events, *hits]:
        role = event.get("role")
        if "role" not in event:
            continue
        if role not in ROLES or event.get("stem") == "music":
            raise ValueError(f"Use {ROLES} on sound effects only")
        actual = rendered.get(event.get("id"), {})
        t = event.get("time")
        if t is None and "beat" in event:
            grid = plan["layers"].get("beat_grid", {}).get("times", [])
            beat = number(event["beat"], "beat")
            if not 0 <= beat <= len(grid)-1:
                raise ValueError("FX beat outside grid")
            i = int(beat)
            t = grid[i] + (beat-i)*(grid[min(i+1, len(grid)-1)]-grid[i])
        t = number(t, "FX time")
        if abs(actual.get("time", -1)-t) > .001:
            actual = {}
        length = number(actual.get("rendered_duration", event.get("duration", .5)), "FX duration")
        tail = number(event.get("tail", .08), "FX tail")
        if t < 0 or length <= 0 or tail < 0 or t >= plan.get("duration", math.inf):
            raise ValueError("Invalid FX time, duration or tail")
        result.append(dict(id=event.get("id", f"hit@{t:g}"), start=t, end=round(t+length+tail, 9), role=role))
    return sorted(result, key=lambda x: x["start"])


def overlaps(cue, start, end):
    return cue["start"] < end and start < cue["end"]


def describe(root, items):
    """Explain where a loud passage is intentional, including coincident cuts."""
    if not items:
        return []
    log = Path(root) / "assets/audio/golpes.json"
    hits = [g for g in read(log).get("golpes", []) if not g.get("sin_sfx")] if log.is_file() else []
    try:
        words = [w for line in lines(root) for w in line.get("palabras", [])]
    except ValueError:
        words = []
    return [dict(cue, words=[w["t"] for w in words if overlaps(cue, w["i"], w["f"])],
                 hits=[g.get("impacto", g.get("tipo")) for g in hits if overlaps(cue, g["t"], g["t"]+.25)],
                 coincident=[other["id"] for other in items if other is not cue
                             and overlaps(cue, other["start"], other["end"])])
            for cue in items]
