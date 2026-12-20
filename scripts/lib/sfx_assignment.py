"""Deterministic, local selection for storyboard gestures."""
import re
import unicodedata
from collections import Counter
from pathlib import Path

from sound_direction import ROLES, anchor, number, read


def norm(text):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Expected a non-empty label")
    plain = "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c))
    return "-".join(re.findall(r"[^\W_]+", plain))


def labels(tags):
    if not isinstance(tags, list):
        raise ValueError("tags must be an array")
    return {norm(t) for t in tags}


def match(action, item, style):
    gesture = norm(action["gesture"])
    family = norm(action["family"]) if "family" in action else None
    if family and family != norm(item["family"]):
        return None
    tags = labels(item["tags"])
    styles = labels(item["styles"])
    if style and style not in styles and "all" not in styles:
        return None
    if gesture == norm(item["gesture"]):
        score, reason = 100, "gesture"
    elif gesture in tags:
        score, reason = 70, "tag"
    elif family and action.get("allow_family") is True:
        score, reason = 35, "family"
    else:
        return None
    energy = ("low", "medium", "high")
    desired = action.get("energy", {"ambient":"low", "narrative":"medium", "hero":"high"}[action["role"]])
    score -= 8 * abs(energy.index(desired) - energy.index(item["energy"]))
    score += 5 * min(3, len(tags & labels(action.get("tags", []))))
    if style in styles:
        score += 5
    return score, reason


def measure(path):
    """Time the strongest 10 ms block; retain headroom for short transients."""
    import numpy as np
    import soundfile as sf
    with sf.SoundFile(path) as f:
        step = max(1, round(f.samplerate/100))
        best = peak = time = 0.
        for i, block in enumerate(f.blocks(blocksize=step, always_2d=True, dtype="float32")):
            peak = max(peak, float(np.max(np.abs(block))))
            rms = float(np.sqrt(np.mean(block**2)))
            if rms > best:
                time, best = (i*step + len(block)/2)/f.samplerate, rms
        if best < 1e-6:
            raise ValueError(f"Silent recording: {path.name}")
        return time, best, peak, len(f)/f.samplerate


def assign(plan, library, verify, root):
    duration = number(plan.get("duration"), "duration")
    style = norm(plan["style"]) if "style" in plan else None
    actions = plan.get("actions")
    if duration <= 0 or not isinstance(actions, list) or not actions:
        raise ValueError("Expected duration and a non-empty actions array")
    ids, groups, used, cache = set(), {}, Counter(), {}
    events, missing, clips, warnings = [], [], [], []
    for action in actions:
        if not isinstance(action, dict):
            raise ValueError("Invalid action")
        name = action.get("id")
        group = action.get("group", name)
        if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9_-]+", name) or name in ids:
            raise ValueError(f"Invalid or duplicate action id: {name}")
        ids.add(name)
        role = action.get("role", "narrative")
        action = dict(action, role=role)
        align = action.get("align", "start")
        if role not in ROLES or align not in ("start", "peak", "end"):
            raise ValueError(f"{name}: invalid role or alignment")
        if not isinstance(group, str) or not group or not norm(action.get("gesture")):
            raise ValueError(f"{name}: invalid group or gesture")
        if action.get("energy", "medium") not in ("low","medium","high"):
            raise ValueError(f"{name}: invalid energy")
        labels(action.get("tags", []))
        t = anchor(action.get("time"), plan, root)
        limit = number(action.get("max_duration", duration), "max_duration")
        if not 0 <= t <= duration or limit <= 0:
            raise ValueError(f"{name}: invalid time or duration")
        ranked = []
        for ident, (base, item) in library.items():
            if group in groups and groups[group] != ident:
                continue
            if action.get("sound", ident) != ident:
                continue
            fit = match(action, item, style)
            if fit is not None:
                score, reason = fit
                ranked.append((-(score-min(12, 6*used[ident])), ident, reason))
        for neg, ident, reason in sorted(ranked):
            base, item = library[ident]
            if ident not in cache:
                cache[ident] = measure(verify(base, item))
            peak_at, rms, peak, length = cache[ident]
            start = t - {"peak": peak_at, "end": length, "start": 0}[align]
            if start < 0 or length > limit or start + length > duration + 1e-6:
                continue
            groups[group] = ident
            used[ident] += 1
            gain = min(1., .85/peak, 10**({"hero":-14, "narrative":-21, "ambient":-27}[role]/20)/rms)
            if "gain" in action:
                gain = number(action["gain"], "gain")
                if not 0 <= gain <= 1:
                    raise ValueError("gain must be between 0 and 1")
            src = "assets/sfx/" + ident + Path(item["file"]).suffix.lower()
            events.append(dict(id=name, group=group, kind="audio", stem="sfx", path=src,
                               time=round(start, 6), duration=round(length, 6), gain=round(gain, 5),
                               role=role, gesture=action["gesture"], sound=ident, match=reason,
                               peak_time=round(start+peak_at, 6), license=item["license"]))
            break
        else:
            missing.append(dict(id=name, gesture=action["gesture"], time=t, reason="no compatible recording"))
    events.sort(key=lambda e: (e["time"], e["id"]))
    by_peak = sorted(events, key=lambda e: e["peak_time"])
    fixed = {a["id"] for a in actions if "gain" in a}
    soften = set()
    for i, event in enumerate(by_peak):
        for other in by_peak[i+1:]:
            if other["peak_time"] - event["peak_time"] >= .15:
                break
            warnings.append([event["id"], other["id"]])
            for quiet, loud in ((event, other), (other, event)):
                if quiet["role"] == "ambient" and loud["role"] == "hero" and quiet["id"] not in fixed:
                    soften.add(quiet["id"])
    for n, e in enumerate(events):
        if e["id"] in soften:
            e["gain"] = round(e["gain"] * .5, 5)
            e["softened"] = True
        clips.append(f'<audio id="sfx-{e["id"]}" class="clip" data-role="effects" src="{e["path"]}" '
                     f'data-start="{e["time"]}" data-duration="{e["duration"]}" '
                     f'data-track-index="{100+n}" data-volume="{e["gain"]}"></audio>')
    return dict(duration=duration, separate_sfx=True, layers=dict(events=events),
                unmatched=missing, nearby_peaks=warnings, audio_tags=clips)


def run(args, catalog):
    library = catalog.all_sounds()
    for base, item in library.values():
        catalog.validate_metadata(item, base)
    project = Path(args.project or ".").resolve()
    result = assign(read(args.actions), library, catalog.verify_one, project)
    ids = list(dict.fromkeys(e["sound"] for e in result["layers"]["events"]))
    if args.project and ids:
        _, credits = catalog.copy_selection(project, ids)
    else:
        credits = [{k:library[i][1][k] for k in ("id","source","credit")} for i in ids
                   if library[i][1]["license"] == "cc-by"]
    return dict(result, staged=bool(args.project and ids), credits_to_publish=credits)
