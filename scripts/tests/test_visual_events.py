"""Visual event audit: a synthetic clip with one local burst and one cut, checked against placed sounds."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
import visual_events as ve  # noqa: E402


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs FFmpeg")
class VisualEvents(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp())
        cls.video = cls.dir / "clip.mp4"
        # grey field; a small white square bursts in at 1 s; a full cut to white at 2.5 s
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=128x224:r=30:d=4",
                        "-vf", "drawbox=x=16:y=32:w=40:h=40:color=white:t=fill:enable='between(t,1,2.4)',"
                               "drawbox=x=0:y=0:w=128:h=224:color=white:t=fill:enable='gte(t,2.5)'",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", str(cls.video)], check=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir)

    def events(self):
        share, mean, fps, grid = ve.motion(self.video)
        return ve.visual_onsets(share, mean, fps, grid)[0]

    def test_finds_a_local_burst_and_a_cut_with_their_place(self):
        found = self.events()
        starts = [round(e["time"], 1) for e in found]
        self.assertIn(1.0, starts)
        self.assertIn(2.5, starts)
        burst = next(e for e in found if round(e["time"], 1) == 1.0)
        self.assertLess(burst["x"], .5)
        self.assertLess(burst["y"], .5)
        self.assertEqual(next(e for e in found if round(e["time"], 1) == 2.5)["kind"], "cut")

    def test_lists_only_changes_without_a_sound_peak_nearby(self):
        report = ve.audit(self.events(), [1.1])
        self.assertEqual([round(e["time"], 1) for e in report["silent"] if e["time"] < 2.6], [2.5])
        plan = self.dir / "selection.json"
        plan.write_text(json.dumps({"layers": {"events": [dict(time=2.4, peak_time=2.55), dict(time=.9)]}}))
        self.assertEqual(ve.event_times(plan), [.9, 2.55])


if __name__ == "__main__":
    unittest.main()
