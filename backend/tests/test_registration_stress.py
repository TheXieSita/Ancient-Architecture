"""Independent fixture checks. No matcher or unbundled image is needed."""

import io
import runpy
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image


_ROOT = Path(__file__).resolve().parents[2]
_FIXTURE = runpy.run_path(str(_ROOT / "scripts/registration_stress.py"))


class RegistrationStressFixtures(unittest.TestCase):
    def test_sampling_matches_geometric_labels(self):
        # Project hard masks in Pillow, independently of the forward-coordinate
        # formula. Edges are sampled at pixel centres, so allow one pixel.
        counts = {"present": 0, "outside": 0, "wrong": 0}
        for name, cases in _FIXTURE["_CASES"].items():
            size = _FIXTURE["_PHOTOS"][name][2]
            for case in cases:
                rows = _FIXTURE["_rows"](name, case)
                self.assertEqual(len(rows), 6)
                if not case.view:
                    self.assertTrue(all(row["expected"] is None for row in rows))
                    counts["wrong"] += len(rows)
                    continue
                coeff = case.view.checked_sampling(size)
                for mark, row in zip(case.landmarks, rows):
                    with self.subTest(photo=name, case=case.kind, mark=mark):
                        mask = Image.new("L", size)
                        mask.paste(255, _FIXTURE["_BOXES"][name][mark])
                        if case.crop:
                            self.assertEqual(list(mask.crop(case.crop).getbbox()), row["source"])
                        else:
                            self.assertEqual(list(mask.getbbox()), row["source"])
                        result = mask.transform(case.view.size, Image.Transform.PERSPECTIVE,
                                                coeff, Image.Resampling.NEAREST).getbbox()
                        if row["expected"] is None:
                            self.assertIsNone(result)
                            counts["outside"] += 1
                        else:
                            self.assertIsNotNone(result)
                            for actual, expected in zip(result, row["expected"]):
                                self.assertLessEqual(abs(actual - expected), 1)
                            counts["present"] += 1
        self.assertEqual(counts, {"present": 76, "outside": 8, "wrong": 12})

    def test_bundled_subset_is_self_contained(self):
        allowed = _ROOT / "frontend/public/examples/jintang/original.jpg"
        read_bytes = Path.read_bytes

        def read_only_example(path):
            self.assertEqual(path, allowed)
            return read_bytes(path)

        ids = set()
        present = absent = 0
        with mock.patch.object(Path, "read_bytes", read_only_example):
            for pair in _FIXTURE["pairs"](examples_only=True):
                self.assertEqual(set(pair), {"id", "kind", "source", "target", "rows"})
                self.assertNotIn(pair["id"], ids)
                ids.add(pair["id"])
                for key in ("source", "target"):
                    with Image.open(io.BytesIO(pair[key])) as photo:
                        self.assertEqual(photo.format, "JPEG")
                        photo.load()
                for row in pair["rows"]:
                    self.assertTrue(all(type(x) is int for x in row["source"]))
                    if row["expected"] is None:
                        absent += 1
                    else:
                        present += 1
        self.assertEqual((len(ids), present, absent), (7, 38, 4))


if __name__ == "__main__":
    unittest.main()
