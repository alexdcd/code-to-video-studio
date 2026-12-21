"""Deterministic, local selection for storyboard gestures."""
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

from sound_direction import ROLES, anchor, number, read

VOCABULARY = Path(__file__).with_name("sfx_vocabulary.json")
SYNTH_KINDS = ("whoosh", "boom", "impact", "riser", "tick", "pop", "pulse", "crackle")
TARGET_DB = {"hero": -14, "narrative": -21, "ambient": -27}
ROLE_CAP = {"hero": 4.0, "narrative": 2.5, "ambient": 1.5}  # default longest kept sound, seconds
RECENT = 4.0       # another action reusing a recording this soon sounds repetitive
WINDOW = 1.0       # density window centred on each peak, seconds
MASK = .08         # two sounds of one family closer than this blur together
PRIORITY = {"hero": 0, "narrative": 1, "ambient": 2}
TONAL = {"exito", "notificacion", "revelar"}  # pitched sounds keep their tuning when varied


def norm(text):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Expected a non-empty label")
    plain = "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c))
    return "-".join(re.findall(r"[^\W_]+", plain))


def labels(tags):
    if not isinstance(tags, list):
        raise ValueError("tags must be an array")
    return {norm(t) for t in tags}


def load_vocabulary(path=VOCABULARY):
    """Return {"gestures": {...}, "alias": {label: canonical}}; reject collisions and dangling references."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    gestures, alias = {}, {}
    for key, entry in data["gestures"].items():
        ident = norm(key)
        if ident != key or ident in gestures:
            raise ValueError(f"Vocabulary ids must be normalized and unique: {key}")
        if entry.get("align", "start") not in ("start", "peak", "end") or entry.get("role", "narrative") not in ROLES:
            raise ValueError(f"{key}: invalid align or role")
        synth = entry.get("synth")
        if not isinstance(entry.get("literal", False), bool):
            raise ValueError(f"{key}: literal must be true or false")
        if synth is not None and (synth.get("kind") not in SYNTH_KINDS or
                                  not all(type(synth.get(k)) in (int, float) for k in ("level_db", "peak_ratio", "sample_peak"))):
            raise ValueError(f"{key}: invalid synth calibration")
        gestures[ident] = entry
        for label in [key, *entry.get("aliases", [])]:
            n = norm(label)
            if alias.get(n, ident) != ident:
                raise ValueError(f"Alias {label!r} belongs to {alias[n]} and {ident}")
            alias[n] = ident
    for ident, entry in gestures.items():
        unknown = [r for r in entry.get("related", []) if r not in gestures]
        if unknown:
            raise ValueError(f"{ident}: unknown related gestures {unknown}")
        for r in entry.get("related", []):  # an object sound stands in only for another view of the same object
            if gestures[r].get("literal") and not (entry.get("literal") and gestures[r]["family"] == entry["family"]):
                raise ValueError(f"{ident}: literal gesture {r} cannot be a substitute")
    return {"gestures": gestures, "alias": alias}


def canonical(label, vocab):
    n = norm(label)
    return vocab["alias"].get(n, n)


def context(action):
    """Labels describing what the action shows: its tags plus its mood."""
    found = labels(action.get("tags", []))
    if action.get("mood") is not None:
        found.add(norm(action["mood"]))
    return found


def match(action, item, style, vocab=None):
    vocab = vocab or {"gestures": {}, "alias": {}}
    raw = norm(action["gesture"])
    gesture = vocab["alias"].get(raw, raw)
    family = norm(action["family"]) if "family" in action else None
    if family and family != norm(item["family"]):
        return None
    tags = labels(item["tags"])
    styles = labels(item["styles"])
    if "all" not in styles and style not in styles and not action.get("sound"):
        return None  # style-specific recordings (humor, a style's own kit) need that style or their own name
    own = norm(item["gesture"])
    own_c = vocab["alias"].get(own, own)
    seen = context(action) | {raw}
    if item.get("requires") and not labels(item["requires"]) & seen:
        return None  # a recognizable object or mood (clock, siren, horror screech) only plays when the action shows it
    related = vocab["gestures"].get(gesture, {}).get("related", [])
    if raw == own:
        score, reason = 100, "gesture"
    elif gesture == vocab["alias"].get(own, own):
        score, reason = 95, "alias"
    elif raw in tags:  # literal only: descriptive tags such as "grave" must not pull a sound into another action
        score, reason = 70, "tag"
    elif action.get("allow_related", True) is not False and own_c in related:
        kin = vocab["gestures"][own_c]["family"] == vocab["gestures"].get(gesture, {}).get("family")
        score, reason = (78 if kin else 55) - 4 * related.index(own_c), "related"  # same-family stand-ins join the rotation
    elif family and action.get("allow_family") is True and not vocab["gestures"].get(own_c, {}).get("literal"):
        score, reason = 35, "family"
    else:
        return None
    energy = ("low", "medium", "high")
    desired = action.get("energy", {"ambient":"low", "narrative":"medium", "hero":"high"}[action["role"]])
    score -= 8 * abs(energy.index(desired) - energy.index(item["energy"]))
    score += 5 * min(3, len(tags & seen))
    if style in styles:
        score += 5
    return score, reason


def measure(path):
    """Time the strongest 10 ms block and the attack (first block within 30 dB of the peak); keep transient headroom."""
    import numpy as np
    import soundfile as sf
    with sf.SoundFile(path) as f:
        step = max(1, round(f.samplerate/100))
        best = peak = time = 0.
        blocks = []
        for i, block in enumerate(f.blocks(blocksize=step, always_2d=True, dtype="float32")):
            top = float(np.max(np.abs(block)))
            blocks.append(top)
            peak = max(peak, top)
            rms = float(np.sqrt(np.mean(block**2)))
            if rms > best:
                time, best = (i*step + len(block)/2)/f.samplerate, rms
        if best < 1e-6:
            raise ValueError(f"Silent recording: {path.name}")
        onset = next(i for i, top in enumerate(blocks) if top >= peak * .0316) * step / f.samplerate
        return time, best, peak, len(f)/f.samplerate, min(onset, time)


def expand(actions):
    """Turn lead/sub requests into companion actions that share the moment of their hero."""
    out = []
    for action in actions:
        if not isinstance(action, dict):
            raise ValueError("Invalid action")
        out.append(action)
        name, group = action.get("id"), action.get("group", action.get("id"))
        lead = action.get("lead")
        if lead is not None:
            if type(lead) not in (int, float) or not 0 < lead <= 12:
                raise ValueError(f"{name}: lead must be 0–12 seconds")
            out.append(dict(id=f"{name}-lead", group=f"{group}-lead", gesture="tension", time=action.get("time"),
                            align="end", role="narrative", max_duration=lead, companion_of=name,
                            **({"synth": action["synth"]} if "synth" in action else {})))
        if action.get("sub") not in (None, False, True):
            raise ValueError(f"{name}: sub must be true or false")
        if action.get("sub"):
            out.append(dict(id=f"{name}-sub", group=f"{group}-sub", gesture="sub", time=action.get("time"),
                            align="peak", role=action.get("role", "hero"), energy="high", max_duration=2.5,
                            companion_of=name, **({"synth": action["synth"]} if "synth" in action else {})))
    return out


def fit(length, peak_at, limit, align, t, duration, trim, onset=0.):
    """Return (start, offset, kept) or None. Long recordings keep their hit: heads trim for risers, tails otherwise.
    A start-aligned recording skips leading silence so its attack lands on the action instead of lagging it, and
    one that would start before 0 loses its head."""
    offset = onset if trim and align == "start" and onset > .02 else 0.
    kept = length - offset
    if kept > limit:
        if not trim:
            return None
        if align == "end":
            offset, kept = length - limit, limit
        elif peak_at - offset > limit - .02:
            return None
        else:
            kept = limit
    start = t - {"peak": peak_at - offset, "end": kept, "start": 0}[align]
    if start < 0:  # an action in the first instants: skip the head of the recording, never its hit
        if not trim or (align == "peak" and peak_at - offset + start < .02):
            return None
        offset, kept, start = offset - start, kept + start, 0.
    if start + kept > duration + 1e-6:
        if not trim or align == "end" or duration - start < max(.05, peak_at - offset + .02):
            return None
        kept = duration - start
    return start, offset, kept


def synth_event(action, entry, t, duration, limit):
    spec = entry["synth"]
    length = spec.get("duration", .2)
    if spec["kind"] in ("riser", "crackle") and "max_duration" in action:
        length = limit  # a requested lead or texture length wins over the default
    length = min(length, limit)
    peak_at = length * spec["peak_ratio"]
    start = t - {"peak": peak_at, "end": length, "start": 0}[action["align"]]
    if start < 0 or start + length > duration + 1e-6:
        return None
    gain = min(.85 / spec["sample_peak"], 10 ** ((TARGET_DB[action["role"]] - spec["level_db"]) / 20))
    if "gain" in action:
        gain = number(action["gain"], "gain")
    event = dict(kind=spec["kind"], time=round(start, 6), gain=round(gain, 5), peak_time=round(start + peak_at, 6),
                 sound=f"synth:{spec['kind']}", match="synth", license="own")
    if spec["kind"] in ("riser", "whoosh", "crackle", "boom", "impact", "pulse"):
        event["duration"] = round(length, 6)
    return event


def thin(events, limit):
    """Keep heroes; drop the least important layer where more than `limit` actions crowd one second."""
    if not limit:
        return events, []
    kept, dropped = [], []
    order = sorted(events, key=lambda e: (PRIORITY[e["role"]], e["peak_time"], e["id"]))
    for e in order:
        if e["role"] != "hero" and not e.get("companion_of"):
            near = [k for k in kept if abs(k["peak_time"] - e["peak_time"]) <= WINDOW / 2 and not k.get("companion_of")]
            crowd = {k["group"] for k in near} | {e["group"]}
            masked = next((k for k in near if k["group"] != e["group"] and k["family"] == e["family"]
                           and abs(k["peak_time"] - e["peak_time"]) < MASK), None)
            if len(crowd) > limit or masked:
                dropped.append(dict(id=e["id"], gesture=e["gesture"], time=e["peak_time"],
                                    reason=f"masked by {masked['id']}" if masked else f"more than {limit} actions per second"))
                continue
        kept.append(e)
    return kept, dropped


def assign(plan, library, verify, root, vocab=None):
    vocab = vocab or load_vocabulary()
    duration = number(plan.get("duration"), "duration")
    style = norm(plan["style"]) if "style" in plan else None
    mood = plan.get("mood")
    if mood is not None and (not isinstance(mood, str) or not mood.strip()):
        raise ValueError("mood must be a non-empty label")
    actions = plan.get("actions")
    if duration <= 0 or not isinstance(actions, list) or not actions:
        raise ValueError("Expected duration and a non-empty actions array")
    density = plan.get("max_per_second", 4)
    if type(density) is not int or density < 0:
        raise ValueError("max_per_second must be a non-negative integer (0 disables thinning)")
    ids, groups, used, last, cache = set(), {}, Counter(), {}, {}
    origin = {ident: item.get("origin", ident) for ident, (_, item) in library.items()}  # takes cut from one recording
    heard = Counter()  # uses per original recording, so different recordings rotate before takes of one
    turns = Counter()  # uses per (group, recording)
    prepared, events, missing, clips, warnings = [], [], [], [], []
    for action in expand(actions):
        name = action.get("id")
        group = action.get("group", name)
        if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9_-]+", name) or name in ids:
            raise ValueError(f"Invalid or duplicate action id: {name}")
        ids.add(name)
        gesture = canonical(action.get("gesture"), vocab) if isinstance(action.get("gesture"), str) else None
        entry = vocab["gestures"].get(gesture, {})
        role = action.get("role", entry.get("role", "narrative"))
        align = action.get("align", entry.get("align", "start"))
        action = dict(action, role=role, align=align)
        if mood is not None and "mood" not in action:
            action["mood"] = mood
        if "mood" in action and (not isinstance(action["mood"], str) or not action["mood"].strip()):
            raise ValueError(f"{name}: mood must be a non-empty label")
        if role not in ROLES or align not in ("start", "peak", "end"):
            raise ValueError(f"{name}: invalid role or alignment")
        if not isinstance(group, str) or not group or not norm(action.get("gesture")):
            raise ValueError(f"{name}: invalid group or gesture")
        if action.get("energy", "medium") not in ("low","medium","high"):
            raise ValueError(f"{name}: invalid energy")
        for flag in ("trim", "synth"):
            if not isinstance(action.get(flag, True), bool):
                raise ValueError(f"{name}: {flag} must be true or false")
        if action.get("variants", 1) not in (1, 2, 3, 4) or type(action.get("variants", 1)) is not int:
            raise ValueError(f"{name}: variants must be an integer from 1 to 4")
        labels(action.get("tags", []))
        t = anchor(action.get("time"), plan, root)
        limit = number(action.get("max_duration", min(duration, ROLE_CAP[role])), "max_duration")
        if not 0 <= t <= duration or limit <= 0:
            raise ValueError(f"{name}: invalid time or duration")
        prepared.append((t, name, action, group, gesture, entry, limit))
    for t, name, action, group, gesture, entry, limit in sorted(prepared, key=lambda p: (p[0], p[1])):
        ranked = []
        for ident, (base, item) in library.items():
            if group in groups and origin[ident] not in groups[group]:
                continue
            if action.get("sound", ident) != ident:
                continue
            found = match(action, item, style, vocab)
            if found is not None:
                score, reason = found
                penalty = min(30, 12 * heard[origin[ident]] + 2 * used[ident])
                user, when = last.get(origin[ident], (None, None))
                if user not in (None, group) and t - when < RECENT:
                    penalty += 12
                ranked.append((turns[group, origin[ident]], -(score - penalty), ident, reason))
        chosen, fits = None, []
        for _, neg, ident, reason in sorted(ranked):  # inside a group, its recordings take turns
            base, item = library[ident]
            if ident not in cache:
                cache[ident] = measure(verify(base, item))
            peak_at, rms, peak, length, onset = cache[ident]
            placed = fit(length, peak_at, limit, action["align"], t, duration, action.get("trim", True), onset)
            if placed is None:
                continue
            if chosen is not None:  # the first fitting recording is chosen; the next ones only seed a group palette
                if origin[ident] not in fits and -neg >= best - 25:
                    fits.append(origin[ident])
                if len(fits) >= action.get("variants", 1):
                    break
                continue
            best = -neg
            start, offset, kept = placed
            gain = min(1., .85/peak, 10**(TARGET_DB[action["role"]]/20)/rms)
            if "gain" in action:
                gain = number(action["gain"], "gain")
                if not 0 <= gain <= 1:
                    raise ValueError("gain must be between 0 and 1")
            src = "assets/sfx/" + ident + Path(item["file"]).suffix.lower()
            chosen = dict(kind="audio", path=src, time=round(start, 6), duration=round(kept, 6), gain=round(gain, 5),
                          sound=ident, match=reason, peak_time=round(start + peak_at - offset, 6),
                          license=item["license"],
                          family=vocab["gestures"].get(canonical(item["gesture"], vocab), {}).get("family", norm(item["family"])))
            if offset:
                chosen.update(offset=round(offset, 6), fade_in=.01)
            if kept < length - offset - 1e-6:
                chosen["fade_out"] = round(min(.08, kept / 4), 4)
            fits.append(origin[ident])
            if group in groups or action.get("variants", 1) == 1:
                break
        if chosen is not None and group not in groups:
            groups[group] = set(fits)
        if chosen is None and "synth" in entry and action.get("synth", plan.get("synth") is True):
            chosen = synth_event(action, entry, t, duration, limit)
            if chosen is not None:
                chosen["family"] = entry["family"]
        if chosen is None:
            miss = dict(id=name, gesture=action["gesture"], time=t, reason="no compatible recording")
            if "synth" in entry:
                miss["fallback"] = {"kind": entry["synth"]["kind"], "align": action["align"]}
            missing.append(miss)
            continue
        heard[origin.get(chosen["sound"], chosen["sound"])] += 1
        turns[group, origin.get(chosen["sound"], chosen["sound"])] += 1
        used[chosen["sound"]] += 1
        last[origin.get(chosen["sound"], chosen["sound"])] = (group, t)
        events.append(dict(id=name, group=group, stem="sfx", role=action["role"], gesture=action["gesture"],
                           canonical=gesture, **chosen,
                           **({"companion_of": action["companion_of"]} if "companion_of" in action else {})))
    events, thinned = thin(events, density)
    mixed = {g for g in {e["group"] for e in events} if len({e["sound"] for e in events if e["group"] == g}) > 1}
    for e in events:  # mixers treat a group as one sound, so a rotating group splits into one group per recording
        if e["group"] in mixed:
            e["group"] = f'{e["group"]}/{e["sound"]}'
    events.sort(key=lambda e: (e["time"], e["id"]))
    by_peak = sorted(events, key=lambda e: e["peak_time"])
    fixed = {a["id"] for a in actions if "gain" in a}
    soften = set()
    for i, event in enumerate(by_peak):
        for other in by_peak[i+1:]:
            if other["peak_time"] - event["peak_time"] >= .15:
                break
            if event.get("companion_of") == other["id"] or other.get("companion_of") == event["id"]:
                continue
            warnings.append([event["id"], other["id"]])
            for quiet, loud in ((event, other), (other, event)):
                if quiet["role"] == "ambient" and loud["role"] == "hero" and quiet["id"] not in fixed:
                    soften.add(quiet["id"])
    n = 0
    for e in events:
        if e["id"] in soften:
            e["gain"] = round(e["gain"] * .5, 5)
            e["softened"] = True
        if e["kind"] != "audio":
            continue
        media = f' data-media-start="{e["offset"]}"' if "offset" in e else ""
        clips.append(f'<audio id="sfx-{e["id"]}" class="clip" data-role="effects" src="{e["path"]}" '
                     f'data-start="{e["time"]}"{media} data-duration="{e["duration"]}" '
                     f'data-track-index="{100+n}" data-volume="{e["gain"]}"></audio>')
        n += 1
    reuse = {}
    for e in events:
        r = reuse.setdefault(e["sound"], {"events": 0, "groups": set()})
        r["events"] += 1
        r["groups"].add(e["group"])
    repetition = {k: {"events": v["events"], "groups": len(v["groups"])} for k, v in sorted(reuse.items())}
    asked = {a["id"] for a in actions if "variation" in a}
    for e in events:  # one recording heard more than once: ask the layers mixer for another take each time
        if e["kind"] == "audio" and repetition[e["sound"]]["events"] > 1 and e["id"] not in asked:
            e.update(variation=.3, vary_pitch=e["canonical"] not in TONAL)
    summary = dict(Counter(e["match"] for e in events), unmatched=len(missing), thinned=len(thinned),
                   distinct_sounds=len(reuse))
    return dict(duration=duration, separate_sfx=True, layers=dict(events=events),
                unmatched=missing, thinned=thinned, nearby_peaks=warnings, audio_tags=clips,
                repetition=repetition, summary=summary)


def coverage(library, vocab=None):
    """Recordings that resolve to each canonical action, to show which gestures still need sounds."""
    vocab = vocab or load_vocabulary()
    counts = Counter(canonical(item["gesture"], vocab) for _, item in library.values())
    rows = []
    for ident, entry in vocab["gestures"].items():
        related = sum(counts[r] for r in entry.get("related", []))
        rows.append(dict(gesture=ident, family=entry["family"], literal=entry.get("literal", False),
                         recordings=counts[ident], related=related,
                         synth=entry.get("synth", {}).get("kind"), aliases=entry.get("aliases", [])))
    extra = sorted(g for g in counts if g not in vocab["gestures"])
    return dict(gestures=rows, uncategorized={g: counts[g] for g in extra})


def run(args, catalog):
    library = catalog.all_sounds()
    for base, item in library.values():
        catalog.validate_metadata(item, base)
    project = Path(args.project or ".").resolve()
    result = assign(read(args.actions), library, catalog.verify_one, project)
    ids = list(dict.fromkeys(e["sound"] for e in result["layers"]["events"] if e["kind"] == "audio"))
    if args.project and ids:
        _, credits = catalog.copy_selection(project, ids)
    else:
        credits = [{k:library[i][1][k] for k in ("id","source","credit")} for i in ids
                   if library[i][1]["license"] == "cc-by"]
    return dict(result, staged=bool(args.project and ids), credits_to_publish=credits)
