"""Exercise the shared audio workflow with generated audio and no network."""
import json
from pathlib import Path
import tempfile
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
import documentary_beds as beds
import sfx_assignment as sa
import sound_direction as sd
import voice_balance as vb


class Direction(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        audio = self.root / "assets/audio"
        audio.mkdir(parents=True)
        words = [{"t": "yes", "i": .6, "f": .75}]
        data = {"lineas": [{"id": "s1", "palabras": words}]}
        (audio/"voz.js").write_text("window.VOZ = " + json.dumps(data) + ";")

    def test_hero_over_speech_keeps_transient_and_tail(self):
        plan = {"layers":{"events":[dict(id="click", time=.6, role="hero", tail=.1)]}}
        (self.root/"assets/audio/capas.json").write_text(json.dumps({
            "events":[dict(id="click", time=.6, rendered_duration=.2)]}))
        items = sd.cues(plan, self.root)
        self.assertEqual(sd.describe(self.root,items)[0]["words"], ["yes"])
        fx = np.full((2*vb.SR, 2), .25, dtype=np.float32)
        voice = fx*.5
        a, b = [round(s*vb.SR) for s in (.6,.9)]
        report, cuts = vb.analyze(voice,fx,9,cues=items)
        out = vb.duck(fx,cuts,items)
        self.assertTrue(report["regions"])
        np.testing.assert_array_equal(out[a:b], fx[a:b])
        self.assertLess(out[0,0], fx[0,0])
        fx[:a] = fx[b:] = 0
        report, cuts = vb.analyze(voice,fx,9,cues=items)
        self.assertEqual(report["regions"], [])
        self.assertFalse(cuts.any())

    def test_music_break_hold_fades_overlaps_and_anchors(self):
        plan = {"sections":[{"id":"answer","start":1}],
                "music_breaks":[{"start":{"line":"s1","word":0,"offset":-.1},
                                 "end":{"section":"answer"}, "drop_db":20, "fade_in":.2},
                                {"start":.6, "end":.9, "drop_db":10, "fade_in":.08}]}
        spans = sd.breaks(plan,self.root,2)
        x = np.ones((2000,2),np.float32)
        y = sd.apply_breaks(x,1000,spans)
        np.testing.assert_allclose(y[500:1000],.1)
        self.assertAlmostEqual(y[1100,0],.55,places=5)
        self.assertTrue((y[1200:]==1).all() and (x==1).all())
        with self.assertRaises(ValueError):
            sd.breaks(plan,self.root,.8)
        with self.assertRaises(ValueError):
            sd.anchor({"line":"s1","word":-1},plan,self.root)

    def test_beds_repeat_and_open_differently(self):
        self.assertEqual(sd.opening({"opening":"auto","sections":[{"function":"pregunta"}]}),"texture")
        a = beds.compose("mecanismo",4,"motif","arpeggio",120)
        b = beds.compose("mecanismo",4,"motif","texture",120)
        c = beds.compose("mecanismo",4,"motif","action",120)
        self.assertFalse(np.array_equal(a,b))
        self.assertFalse(c[:2*beds.RATE].any())
        np.testing.assert_array_equal(a,beds.compose("mecanismo",4,"motif","arpeggio",120))

    def test_ambience_yields_more_than_narrative(self):
        x = np.full((vb.SR,2),.2,np.float32)
        _, cuts = vb.analyze(x,x*.5,9,cues=[dict(role="ambient",start=0,end=.4)])
        self.assertAlmostEqual(cuts[0]-cuts[1],3)
        with self.assertRaises(ValueError):
            sd.cues({"hits":[dict(time=0,role="unknown")]},self.root)


class Selection(unittest.TestCase):
    """Choose recordings by canonical action, rotate variants, trim tails and keep heroes clear."""

    def setUp(self):
        import soundfile as sf
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.library = {}

        def sound(ident, gesture, length=.3, hit=.05, energy="medium", family="fx"):
            x = np.zeros((round(length*48000), 1), np.float32)
            i = round(hit*48000)
            x[i:i+480] = .5
            sf.write(self.base/f"{ident}.wav", x, 48000)
            self.library[ident] = (self.base, dict(id=ident, gesture=gesture, family=family, energy=energy,
                                                   tags=[], styles=["all"], file=f"{ident}.wav", license="own"))
        self.sound = sound

    def run_plan(self, actions, **plan):
        return sa.assign(dict(duration=10, actions=actions, **plan), self.library,
                         lambda base, item: base/item["file"], self.base)

    def test_aliases_related_actions_and_optional_synthesis(self):
        self.sound("madera", "golpear", hit=.1)
        self.sound("aire", "barrer")
        out = self.run_plan([dict(id="hit", gesture="Slam", time=1), dict(id="cam", gesture="zoom", time=2),
                             dict(id="cnt", gesture="contador", time=3)])
        hit, cam = out["layers"]["events"]
        self.assertEqual((hit["match"], hit["role"], hit["peak_time"]), ("alias", "hero", 1.0))
        self.assertEqual((cam["sound"], cam["match"]), ("aire", "related"))
        self.assertEqual(out["unmatched"][0]["fallback"], {"kind": "tick", "align": "start"})
        synth = self.run_plan([dict(id="cnt", gesture="contador", time=3)], synth=True)["layers"]["events"][0]
        self.assertEqual((synth["kind"], synth["match"], synth["time"]), ("tick", "synth", 3))
        self.assertEqual(len(self.run_plan([dict(id="cnt", gesture="contador", time=3)], synth=True)["audio_tags"]), 0)

    def test_variants_rotate_but_one_action_keeps_its_sound(self):
        self.sound("a", "transicion")
        self.sound("b", "transicion")
        acts = [dict(id=f"t{i}", gesture="corte", time=i) for i in (1, 2, 3, 4)]
        acts.append(dict(id="t5", group="t1", gesture="corte", time=4.5))
        events = self.run_plan(acts)["layers"]["events"]
        self.assertEqual([e["sound"] for e in events], ["a", "b", "a", "b", "a"])
        self.assertTrue(all(e["variation"] == .3 and e["vary_pitch"] for e in events))

    def test_long_tails_are_trimmed_and_risers_lose_their_head(self):
        self.sound("caja", "impacto", length=5, hit=.1)
        self.sound("subida", "tension", length=6, hit=5.9)
        drop, lead = self.run_plan([dict(id="drop", gesture="impacto", time=6, lead=2)])["layers"]["events"][::-1]
        self.assertEqual((drop["duration"], drop["fade_out"]), (4.0, .08))
        self.assertEqual((lead["offset"], lead["duration"], lead["time"]), (4.0, 2.0, 4.0))
        self.assertEqual(lead["companion_of"], "drop")
        self.assertIn('data-media-start="4.0"', "".join(self.run_plan(
            [dict(id="drop", gesture="impacto", time=6, lead=2)])["audio_tags"]))

    def test_descriptive_tags_do_not_cross_actions(self):
        self.sound("alarma", "error")
        self.library["alarma"][1]["tags"] = ["grave"]
        self.sound("caja", "impacto")
        event = self.run_plan([dict(id="drop", gesture="sub", time=2)])["layers"]["events"][0]
        self.assertEqual((event["sound"], event["match"]), ("caja", "related"))
        tagged = self.run_plan([dict(id="g", gesture="grave", time=2)])["layers"]["events"][0]
        self.assertEqual(tagged["match"], "tag")

    def test_start_aligned_recordings_skip_leading_silence(self):
        self.sound("tiza", "trazar", length=1, hit=.2)
        late = self.run_plan([dict(id="m", gesture="subrayar", time=2)])
        event = late["layers"]["events"][0]
        self.assertEqual((event["time"], event["offset"], event["duration"]), (2.0, .2, .8))
        self.assertIn('data-media-start="0.2"', late["audio_tags"][0])
        whole = self.run_plan([dict(id="m", gesture="subrayar", time=2, trim=False)])["layers"]["events"][0]
        self.assertNotIn("offset", whole)

    def test_crowded_second_drops_background_layers_not_heroes(self):
        self.sound("clic", "pulsar", family="ui")
        self.sound("golpe", "impacto")
        acts = [dict(id=f"c{i}", gesture="pulsar", role="ambient", time=1 + i*.1) for i in range(5)]
        acts.append(dict(id="h", gesture="impacto", time=1.2))
        out = self.run_plan(acts)
        kept = {e["id"] for e in out["layers"]["events"]}
        self.assertIn("h", kept)
        self.assertEqual(len(kept), 4)
        self.assertEqual(len(out["thinned"]), 2)
        self.assertEqual(len(self.run_plan(acts, max_per_second=0)["layers"]["events"]), 6)

    def test_vocabulary_has_no_alias_collisions(self):
        vocab = sa.load_vocabulary()
        self.assertEqual(sa.canonical("Pulsar botón", vocab), "pulsar")
        self.assertEqual(sa.canonical("algo-nuevo", vocab), "algo-nuevo")


if __name__ == "__main__":
    unittest.main()
