"""Exercise the shared audio workflow with generated audio and no network."""
import json
from pathlib import Path
import tempfile
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
import documentary_beds as beds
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


if __name__ == "__main__":
    unittest.main()
